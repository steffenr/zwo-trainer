use std::io;
use std::path::Path;

/// Write a file that must not exist yet, and flush it to disk.
pub(crate) fn write_new(path: &Path, text: &str) -> io::Result<()> {
    use std::io::Write;
    let mut file = std::fs::File::create_new(path)?;
    file.write_all(text.as_bytes())?;
    file.sync_all()
}

pub(crate) fn unsupported(e: &io::Error) -> bool {
    e.kind() == io::ErrorKind::Unsupported
        // ERROR_INVALID_FUNCTION, ERROR_NOT_SUPPORTED, ERROR_CALL_NOT_IMPLEMENTED
        || cfg!(windows) && matches!(e.raw_os_error(), Some(1 | 50 | 120))
        // macOS ENOTSUP is distinct from EOPNOTSUPP.
        || cfg!(target_os = "macos") && e.raw_os_error() == Some(45)
}

/// Filesystems without RENAME_NOREPLACE reject the flag with EINVAL. Only that error from
/// renameat2 means "unsupported"; any other InvalidInput (a NUL byte in a path) stays as it is.
#[cfg(target_os = "linux")]
fn renameat2_error(e: io::Error) -> io::Error {
    const EINVAL: i32 = 22;
    if e.raw_os_error() == Some(EINVAL) {
        io::Error::new(io::ErrorKind::Unsupported, e)
    } else {
        e
    }
}

// fs::rename can replace a file or empty directory created between a check and publication.
#[cfg(windows)]
pub(crate) fn publish_new(from: &Path, to: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileExW(from: *const u16, to: *const u16, flags: u32) -> i32;
    }
    let wide = |p: &Path| p.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    let (from, to) = (wide(from), wide(to));
    // A Windows indexer can hold a newly written file open briefly.
    for delay in [10, 30, 60, 0] {
        // SAFETY: both UTF-16 buffers are NUL-terminated and live through the call.
        if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0) } != 0 {
            return Ok(());
        }
        let error = io::Error::last_os_error();
        if delay == 0 || !matches!(error.raw_os_error(), Some(5 | 32)) {
            return Err(error);
        }
        std::thread::sleep(std::time::Duration::from_millis(delay));
    }
    unreachable!()
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub(crate) fn publish_new(from: &Path, to: &Path) -> io::Result<()> {
    use std::{
        ffi::{c_char, CString},
        os::unix::ffi::OsStrExt,
    };
    let from = CString::new(from.as_os_str().as_bytes())?;
    let to = CString::new(to.as_os_str().as_bytes())?;
    // SAFETY: both C strings live through the rename, which only reads them.
    #[cfg(target_os = "linux")]
    let rc = unsafe {
        unsafe extern "C" {
            fn renameat2(oldfd: i32, from: *const c_char, newfd: i32, to: *const c_char, flags: u32) -> i32;
        }
        const AT_FDCWD: i32 = -100;
        const RENAME_NOREPLACE: u32 = 1;
        renameat2(AT_FDCWD, from.as_ptr(), AT_FDCWD, to.as_ptr(), RENAME_NOREPLACE)
    };
    #[cfg(target_os = "macos")]
    let rc = unsafe {
        unsafe extern "C" {
            fn renamex_np(from: *const c_char, to: *const c_char, flags: u32) -> i32;
        }
        const RENAME_EXCL: u32 = 4;
        renamex_np(from.as_ptr(), to.as_ptr(), RENAME_EXCL)
    };
    if rc != 0 {
        let e = io::Error::last_os_error();
        #[cfg(target_os = "linux")]
        let e = renameat2_error(e);
        return Err(e);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn a_nul_byte_in_a_path_is_not_an_unsupported_filesystem() {
        let dir = std::env::temp_dir();
        let e = publish_new(&dir.join("a\0b"), &dir.join("c")).unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::InvalidInput);
        assert!(!unsupported(&e));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn only_einval_from_renameat2_means_unsupported() {
        assert!(unsupported(&renameat2_error(io::Error::from_raw_os_error(22))));
        assert!(!unsupported(&renameat2_error(io::Error::from_raw_os_error(2)))); // ENOENT
        assert!(!unsupported(&io::ErrorKind::InvalidInput.into()));
    }

    #[test]
    fn unsupported_kind_is_always_unsupported() {
        assert!(unsupported(&io::ErrorKind::Unsupported.into()));
        assert!(!unsupported(&io::ErrorKind::PermissionDenied.into()));
    }
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
pub(crate) fn publish_new(_: &Path, _: &Path) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}
