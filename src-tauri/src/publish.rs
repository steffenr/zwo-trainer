use std::io;
use std::path::Path;

pub(crate) fn unsupported(e: &io::Error) -> bool {
    e.kind() == io::ErrorKind::Unsupported
        // ERROR_INVALID_FUNCTION, ERROR_NOT_SUPPORTED, ERROR_CALL_NOT_IMPLEMENTED
        || cfg!(windows) && matches!(e.raw_os_error(), Some(1 | 50 | 120))
        // macOS ENOTSUP is distinct from EOPNOTSUPP.
        || cfg!(target_os = "macos") && e.raw_os_error() == Some(45)
        // Filesystems without RENAME_NOREPLACE can reject the flag with EINVAL.
        || cfg!(target_os = "linux") && e.kind() == io::ErrorKind::InvalidInput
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
            fn renameat2(
                oldfd: i32,
                from: *const c_char,
                newfd: i32,
                to: *const c_char,
                flags: u32,
            ) -> i32;
        }
        const AT_FDCWD: i32 = -100;
        const RENAME_NOREPLACE: u32 = 1;
        renameat2(
            AT_FDCWD,
            from.as_ptr(),
            AT_FDCWD,
            to.as_ptr(),
            RENAME_NOREPLACE,
        )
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
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
pub(crate) fn publish_new(_: &Path, _: &Path) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}
