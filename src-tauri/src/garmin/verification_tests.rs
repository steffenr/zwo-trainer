use super::*;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

const RIDE_ID: &str = "57827208-10e6-412e-a95e-2c036b608ea0";
const UPLOAD: &str = "POST /upload-service/upload";
const ACCOUNT: &str = "GET /userprofile-service/socialProfile";
const RENAME: &str = "PUT /activity-service/activity/21";

impl Session<'_> {
    async fn attach_photo(&self, store: &Arc<Store>, id: &str) -> crate::Res<Value> {
        self.send_photo(store, id, PhotoRequest::Manual).await
    }

    async fn send_photo(&self, store: &Arc<Store>, id: &str, request: PhotoRequest<'_>) -> crate::Res<Value> {
        self.photo_action(store, id, Some(request.prepare(store, &self.profile)?)).await
    }

    async fn check_photo(&self, store: &Arc<Store>, id: &str) -> crate::Res<Value> {
        self.photo_action(store, id, None).await
    }
}

struct Fixture {
    dir: std::path::PathBuf,
    store: Arc<Store>,
    calls: Arc<Mutex<Vec<String>>>,
    endpoint: String,
    photo_body: Arc<Mutex<Vec<u8>>>,
}

impl Fixture {
    // Loopback only. Record every request, including unexpected retries, against synthetic replies.
    fn new(responses: Vec<(u16, Value)>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let calls = Arc::new(Mutex::new(Vec::new()));
        let requests = calls.clone();
        let photo_body = Arc::new(Mutex::new(Vec::new()));
        let photo = photo_body.clone();
        std::thread::spawn(move || {
            for (status, data) in responses {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(&stream);
                let mut request = String::new();
                if reader.read_line(&mut request).unwrap() == 0 {
                    return;
                }
                requests.lock().unwrap().push(request.split(" HTTP").next().unwrap().into());
                let mut length = 0;
                for line in reader.by_ref().lines() {
                    let line = line.unwrap().to_lowercase();
                    if line.is_empty() {
                        break;
                    }
                    if let Some(len) = line.strip_prefix("content-length: ") {
                        length = len.parse().unwrap();
                    }
                }
                let mut bytes = vec![0; length];
                reader.read_exact(&mut bytes).unwrap();
                if request.starts_with(PHOTO) {
                    *photo.lock().unwrap() = bytes;
                }
                if status == 0 {
                    continue;
                } // Simulate losing the response after the full request.
                let retry = data["retryAfter"].as_str().map_or_else(String::new, |s| format!("Retry-After: {s}\r\n"));
                let body = data.to_string();
                write!(stream, "HTTP/1.1 {status} Response\r\n{retry}Connection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len())
                    .unwrap();
            }
        });
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let store = Arc::new(Store::new(&dir));
        let mut profile = store.active_profile();
        let folder = store.activities_dir(&store.active_id());
        std::fs::create_dir_all(&folder).unwrap();
        let path = folder.join("ride.fit");
        std::fs::write(&path, b"synthetic").unwrap();
        profile["history"] = json!([{ "rideId": RIDE_ID, "fitPath": path }]);
        store.save_profile(profile).unwrap();
        Self { dir, store, calls, endpoint, photo_body }
    }

    fn session(&self) -> Session<'_> {
        Session { base: &self.endpoint, ..Session::for_photos("synthetic", self.store.active_id()) }
    }

    async fn upload(&self) -> Value {
        let path = self.store.active_profile()["history"][0]["fitPath"].as_str().unwrap().to_string();
        self.session().upload(&self.store, Some(RIDE_ID), &path, "My ride", "", Some(1_792_304_340)).await.unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        // Wake a waiting server when verification rejected a receipt without a profile lookup.
        let _ = std::net::TcpStream::connect(self.endpoint.trim_start_matches("http://"));
        std::fs::remove_dir_all(&self.dir).unwrap();
    }
}

#[tokio::test]
async fn direct_import_retains_activity_and_ownership_when_rename_fails() {
    let fixture = Fixture::new(vec![
        (201, json!({"detailedImportResult":{"owner":99,"successes":[{"internalId":21}],"failures":[]}})),
        (200, json!({"profileId":99})),
        (500, Value::Null),
    ]);
    let result = fixture.upload().await;
    assert_eq!(result["importStatus"], "direct");
    assert_eq!(result["renamed"], false);
    assert_eq!(result["url"], "https://connect.garmin.com/modern/activity/21");
    assert_eq!(
        result["verification"],
        json!({"status":"verified","association":{
            "rideId":RIDE_ID,"accountId":99,"activityId":21,"basis":"direct"
        }})
    );
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME]);
}

#[cfg(unix)]
#[tokio::test]
async fn a_linked_rider_folder_still_uploads_the_fit() {
    let fixture = Fixture::new(vec![
        (201, json!({"detailedImportResult":{"owner":99,"successes":[{"internalId":21}],"failures":[]}})),
        (200, json!({"profileId":99})),
        (200, Value::Null),
    ]);
    let folder = fixture.store.activities_dir(&fixture.store.active_id());
    let moved = fixture.dir.join("other-drive");
    std::fs::rename(&folder, &moved).unwrap();
    std::os::unix::fs::symlink(&moved, &folder).unwrap();
    let result = fixture.upload().await;
    assert_eq!((&result["importStatus"], &result["activityId"]), (&json!("direct"), &json!(21)));
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME]);
}

#[tokio::test]
async fn duplicate_needs_prior_local_upload_for_this_ride_account_and_activity() {
    let duplicate =
        |id| json!({"detailedImportResult":{"owner":99,"successes":[],"failures":[{"internalId":id,"messages":[{"code":202}]}]}});
    let fixture = Fixture::new(vec![
        (409, duplicate(21)),
        (200, json!({"profileId":99})),
        (200, Value::Null),
        (201, json!({"detailedImportResult":{"owner":99,"successes":[{"internalId":21}],"failures":[]}})),
        (200, json!({"profileId":99})),
        (200, Value::Null),
        (200, duplicate(21)),
        (200, json!({"profileId":99})),
        (200, Value::Null),
        (409, duplicate(22)),
        (200, json!({"profileId":99})),
        (200, Value::Null),
        (409, duplicate(21)),
        (200, json!({"profileId":98})),
        (200, Value::Null),
    ]);
    let first = fixture.upload().await;
    assert_eq!(first["verification"]["status"], "unresolved");
    assert_eq!(first["activityId"], 21);
    fixture.upload().await;
    let proven = fixture.upload().await;
    assert_eq!(proven["importStatus"], "duplicate");
    assert_eq!(proven["verification"]["association"]["activityId"], 21);
    assert_eq!(proven["verification"]["association"]["basis"], "direct");
    assert_eq!(fixture.upload().await["verification"]["status"], "unresolved");
    assert_eq!(fixture.upload().await["verification"]["status"], "unresolved");
    assert_eq!(fixture.calls.lock().unwrap().len(), 15);
}

const SEARCH: &str = "GET /activitylist-service/activities/search/activities?start=0&limit=100&startDate=2026-10-17&endDate=2026-10-19";

fn paused_fit(fixture: &Fixture) {
    // Two timer seconds, a 30-second pause, start 1 s after the UI's approximate start.
    let ride: crate::fit::Ride =
        serde_json::from_value(json!({"name":"My ride","samples":[{"wall":1792304341999i64},{"wall":1792304372999i64}]})).unwrap();
    let (bytes, _) = crate::fit::encode(&ride, crate::fit::Flavor::Garmin).unwrap();
    let path = fixture.store.activities_dir(&fixture.store.active_id()).join("ride.garmin.fit");
    std::fs::write(path, bytes).unwrap();
}

fn candidate() -> Value {
    json!({"activityId":32,"ownerId":99,"startTimeGMT":"2026-10-18 06:19:01","beginTimestamp":1792304341000i64,"duration":2.0,"elapsedDuration":32,"activityType":{"typeKey":"indoor_cycling","typeId":25}})
}

#[tokio::test]
async fn delayed_id_uses_first_fit_sample_and_record_count_without_repeating_upload_or_loose_rename() {
    let nearby = json!({"activityId":21,"startTimeGMT":"2026-10-18 06:19:00"});
    let fixture = Fixture::new(vec![
        (202, json!({"detailedImportResult":{"owner":99,"successes":[],"failures":[]}})),
        (200, json!({"profileId":99})),
        (200, json!([nearby])),
        (200, Value::Null),
        (200, json!({"profileId":99})),
        (200, json!([nearby, candidate()])),
    ]);
    paused_fit(&fixture);
    let result = fixture.upload().await;
    assert_eq!(result["importStatus"], "accepted");
    assert_eq!(result["renameActivityId"], 21);
    assert_eq!(result["verification"]["status"], "pending");
    assert_eq!(result["url"], "https://connect.garmin.com/modern/activity/21");
    let checked = fixture.session().check_activity(&fixture.store, RIDE_ID).await.unwrap();
    assert_eq!(checked, json!({"status":"verified","association":{"rideId":RIDE_ID,"accountId":99,"activityId":32,"basis":"exact"}}));
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, SEARCH, RENAME, ACCOUNT, SEARCH]);
}

#[tokio::test]
async fn ambiguous_or_mismatched_results_never_resolve_delayed_import() {
    let bad = |key: &str, val: Value| {
        let mut item = candidate();
        item[key] = val;
        item
    };
    let responses = [
        json!([candidate(), bad("activityId", json!(33))]),
        json!([bad("ownerId", json!(98))]),
        json!([bad("duration", json!(32))]),
        json!([bad("duration", json!(2.001))]),
        json!([bad("beginTimestamp", json!(1792304341001i64))]),
        json!([bad("startTimeGMT", json!("2026-10-18 06:19:00"))]),
        json!([bad("activityType", json!({"typeKey":"running"}))]),
        json!([bad("activityType", json!({"typeKey":"cycling","typeId":1}))]),
    ];
    let mut replies = vec![
        (202, json!({"detailedImportResult":{"owner":99,"successes":[],"failures":[]}})),
        (200, json!({"profileId":99})),
        (200, responses[0].clone()),
        (200, Value::Null),
    ];
    for response in &responses[1..] {
        replies.extend([(200, json!({"profileId":99})), (200, response.clone())]);
    }
    let fixture = Fixture::new(replies);
    paused_fit(&fixture);
    assert_eq!(fixture.upload().await["verification"]["status"], "unresolved");
    for response in &responses[1..] {
        let checked = fixture.session().check_activity(&fixture.store, RIDE_ID).await.unwrap();
        assert_ne!(checked["status"], "verified", "{response}");
    }
    assert_eq!(fixture.calls.lock().unwrap().len(), 4 + (responses.len() - 1) * 2);
}

#[tokio::test]
async fn recheck_needs_original_upload_and_matching_account_and_cannot_reuse_proof_for_a_different_duplicate() {
    let fixture = Fixture::new(vec![
        (200, json!({"detailedImportResult":{"owner":99,"successes":[{"internalId":21}],"failures":[]}})),
        (200, json!({"displayName":"same","id":99})),
        (200, Value::Null),
        (200, json!({"displayName":"same","profileId":100})),
        (200, json!({"profileId":99})),
    ]);
    let mut profile = fixture.store.active_profile();
    profile["history"][0]["garmin"] = json!({"url":"https://connect.garmin.com/modern/activity/21","activityId":21});
    fixture.store.save_profile(profile.clone()).unwrap();
    let session = fixture.session();
    assert_eq!(session.check_activity(&fixture.store, RIDE_ID).await.unwrap()["status"], "unresolved");
    assert!(session.check_activity(&fixture.store, "../ride").await.is_err());
    assert!(fixture.calls.lock().unwrap().is_empty());
    let upload = fixture.upload().await;
    assert_eq!(upload["verification"]["status"], "unresolved");
    assert_eq!(upload["activityId"], 21);
    profile["history"][0]["garmin"] = upload;
    fixture.store.save_profile(profile.clone()).unwrap();
    assert_eq!(session.check_activity(&fixture.store, RIDE_ID).await.unwrap()["status"], "unresolved");
    let reopened = Store::new(&fixture.dir);
    assert_eq!(session.check_activity(&reopened, RIDE_ID).await.unwrap()["status"], "verified");
    profile["history"][0]["garmin"] = json!({"importStatus":"duplicate","activityId":22});
    fixture.store.save_profile(profile).unwrap();
    assert_eq!(session.check_activity(&fixture.store, RIDE_ID).await.unwrap()["status"], "unresolved");
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, ACCOUNT]);
}

#[tokio::test]
async fn recheck_after_restart_requires_consistent_upload_and_duplicate_ownership() {
    let direct = json!({"detailedImportResult":{"owner":99,"successes":[{"internalId":21}],"failures":[]}});
    let duplicate = |owner: Value| json!({"detailedImportResult":{"owner":owner,"successes":[],"failures":[{"internalId":21}]}});
    // A prior direct receipt for the very same activity must not rescue a contradictory upload.
    for (status, import, signed_in, expected) in [
        (201, direct.clone(), json!(98), "unresolved"),
        (409, duplicate(json!(98)), json!(98), "unresolved"),
        (409, duplicate(json!(99)), json!(98), "unresolved"),
        (409, duplicate(Value::Null), Value::Null, "unresolved"),
        (409, duplicate(json!(99)), Value::Null, "verified"),
    ] {
        let fixture = Fixture::new(vec![
            (201, direct.clone()),
            (200, json!({"profileId":99})),
            (200, Value::Null),
            (status, import),
            (200, json!({"profileId":signed_in})),
            (200, Value::Null),
            (200, json!({"profileId":99})),
        ]);
        assert_eq!(fixture.upload().await["verification"]["status"], "verified");
        let mut profile = fixture.store.active_profile();
        profile["history"][0]["garmin"] = fixture.upload().await;
        assert_eq!(profile["history"][0]["garmin"]["verification"]["status"], "unresolved");
        fixture.store.save_profile(profile).unwrap();
        let reopened = Store::new(&fixture.dir);
        assert_eq!(fixture.session().check_activity(&reopened, RIDE_ID).await.unwrap()["status"], expected);
        let mut calls = vec![UPLOAD, ACCOUNT, RENAME, UPLOAD, ACCOUNT, RENAME];
        if expected == "verified" {
            calls.push(ACCOUNT);
        }
        assert_eq!(*fixture.calls.lock().unwrap(), calls);
    }
}

const PHOTO: &str = "POST /activity-service/activity/21/image";
const DETAIL: &str = "GET /activity-service/activity/21";
const IMAGE_ID: &str = "11111111111141118111111111111111";

fn summary_png() -> &'static [u8] {
    static PNG: std::sync::OnceLock<Vec<u8>> = std::sync::OnceLock::new();
    PNG.get_or_init(|| {
        let mut bytes = Vec::new();
        let mut writer = png::Encoder::new(&mut bytes, 2160, 2160).write_header().unwrap();
        writer.write_image_data(&vec![128; 2160 * 2160]).unwrap();
        writer.finish().unwrap();
        bytes
    })
}

fn successful_fit() -> Vec<(u16, Value)> {
    vec![(201, json!({"detailedImportResult":{"owner":99,"successes":[{"internalId":21}],"failures":[]}})), (200, json!({"profileId":99}))]
}

async fn recording(extra: Vec<(u16, Value)>, png: &[u8]) -> Fixture {
    let mut replies = successful_fit();
    replies.push((200, Value::Null));
    replies.extend(extra);
    let fixture = Fixture::new(replies);
    let store = &fixture.store;
    let id = store.active_id();
    store.set_secret(&id, "garmin", json!({"oauth1":{"token":"signed-in"},"oauth2":{"accessToken":"synthetic"}})).unwrap();
    let mut profile = store.active_profile();
    profile["settings"]["garmin"]["mode"] = json!("manual");
    profile["history"][0]["services"] = json!({"intervals":{"id":123}});
    profile["history"][0]["garmin"] = fixture.upload().await;
    store.save_profile(profile).unwrap();
    let token = crate::activity_image::begin(store, &id, RIDE_ID).unwrap();
    crate::activity_image::save(store, &id, RIDE_ID, &token, png).unwrap();
    fixture
}

#[tokio::test]
async fn manual_photo_posts_original_png_and_reopens_with_only_the_receipt() {
    let fixture = recording(
        vec![
            (200, json!({"profileId":99})),
            (200, json!({"activityId":21,"userProfileId":99})),
            (201, json!({"imageId":IMAGE_ID,"url":"signed","smallUrl":"signed"})),
        ],
        summary_png(),
    )
    .await;
    let session = fixture.session();
    let result = session.attach_photo(&fixture.store, RIDE_ID).await.unwrap();
    assert_eq!(result["status"], "confirmed");
    assert_eq!(result["imageId"], IMAGE_ID);
    assert_eq!(result["activityId"], 21);
    assert_eq!(result["accountId"], 99);
    assert_eq!(result["rideId"], RIDE_ID);
    assert!(result["at"].as_str().unwrap().ends_with('Z'));
    assert!(!result.to_string().contains("signed"));
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO]);
    let body = fixture.photo_body.lock().unwrap();
    let start = body.windows(4).position(|s| s == b"\r\n\r\n").unwrap() + 4;
    let head = String::from_utf8_lossy(&body[..start]).to_lowercase();
    assert!(head.contains("content-disposition: form-data; name=\"file\"; filename=\"workout.png\""));
    assert!(head.contains("content-type: image/png"));
    assert_eq!(&body[start..start + summary_png().len()], summary_png());
    let reopened = Store::new(&fixture.dir);
    let statuses = photo_status(&reopened, &reopened.active_id(), &[RIDE_ID.into()]).unwrap();
    assert_eq!(statuses[RIDE_ID], result);
}

#[tokio::test]
async fn manual_photo_requires_available_image_matching_session_and_garmin_mode() {
    let fixture = recording(vec![], summary_png()).await;
    let store = &fixture.store;
    let session = fixture.session();
    let id = store.active_id();
    let ready = || photo_status(store, &id, &[RIDE_ID.into()]).unwrap().get(RIDE_ID).is_some_and(|p| p["status"] == "ready");
    assert!(ready());
    for mode in ["auto", "off", "other", "manual"] {
        let mut profile = store.active_profile();
        profile["settings"]["garmin"]["mode"] = json!(mode);
        store.save_profile(profile).unwrap();
        if matches!(mode, "auto" | "manual") {
            assert!(ready());
        } else {
            assert!(!ready());
            assert!(session.attach_photo(store, RIDE_ID).await.is_err());
        }
    }
    let before = store.secret(&id, "garmin");
    for account in [json!({"oauth1":{"token":"other"},"oauth2":{"accessToken":"other"},"profileId":100}), json!({})] {
        store.set_secret(&id, "garmin", account).unwrap();
        assert!(!ready());
        assert!(session.attach_photo(store, RIDE_ID).await.is_err());
    }
    store.set_secret(&id, "garmin", before).unwrap();
    let original = store.active_profile();
    let mut profile = original.clone();
    profile["history"][0]["garmin"]["verification"]["association"]["activityId"] = json!(50);
    store.save_profile(profile).unwrap();
    assert!(!ready());
    assert!(session.attach_photo(store, RIDE_ID).await.is_err());
    store.save_profile(original).unwrap();
    assert!(session.attach_photo(store, "../invalid").await.is_err());
    let path = store.activities_dir(&id).join("ride.png");
    std::fs::write(&path, vec![0; summary_png().len()]).unwrap();
    assert_eq!(session.attach_photo(store, RIDE_ID).await.unwrap()["status"], "unavailable");
    std::fs::remove_file(path).unwrap();
    assert!(!ready());
    assert_eq!(session.attach_photo(store, RIDE_ID).await.unwrap()["status"], "unavailable");
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME]);
}

#[tokio::test]
async fn manual_photo_keeps_oversize_png_local_without_network() {
    let mut bytes = Vec::new();
    let mut encoder = png::Encoder::new(&mut bytes, 2160, 2160);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_compression(png::Compression::NoCompression);
    let mut writer = encoder.write_header().unwrap();
    writer.write_image_data(&vec![128; 2160 * 2160 * 3]).unwrap();
    writer.finish().unwrap();
    assert!(bytes.len() > 10_000_000);
    let fixture = recording(vec![], &bytes).await;
    let store = &fixture.store;
    let statuses = photo_status(store, &store.active_id(), &[RIDE_ID.into()]).unwrap();
    assert_eq!(statuses[RIDE_ID]["status"], "oversize");
    assert_eq!(fixture.session().attach_photo(store, RIDE_ID).await.unwrap()["status"], "oversize");
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME]);
    assert_eq!(crate::activity_image::read(store, &store.active_id(), RIDE_ID).unwrap(), bytes);
}

#[tokio::test]
async fn manual_photo_double_click_checks_once_and_sends_once_even_after_restart() {
    let fixture = recording(
        vec![(200, json!({"profileId":99})), (200, json!({"activityId":21,"userProfileId":99})), (201, json!({"imageId":IMAGE_ID}))],
        summary_png(),
    )
    .await;
    let session = fixture.session();
    let (a, b) = tokio::join!(session.attach_photo(&fixture.store, RIDE_ID), session.attach_photo(&fixture.store, RIDE_ID));
    let statuses = [a.unwrap()["status"].clone(), b.unwrap()["status"].clone()];
    assert!(statuses.contains(&json!("confirmed")));
    assert!(statuses.contains(&json!("sending")));
    let reopened = Arc::new(Store::new(&fixture.dir));
    assert_eq!(session.attach_photo(&reopened, RIDE_ID).await.unwrap()["status"], "confirmed");
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO]);
}

#[tokio::test]
async fn manual_photo_revalidates_the_account_activity_and_owner() {
    for (account, detail) in [
        (98, Value::Null),
        (99, json!({"activityId":21,"userProfileId":98})),
        (99, json!({"activityId":20,"userProfileId":99})),
        (99, json!({"activityId":21,"ownerId":99})),
    ] {
        let fixture = recording(vec![(200, json!({"profileId":account})), (200, detail)], summary_png()).await;
        let before = fixture.store.active_profile();
        assert!(fixture.session().attach_photo(&fixture.store, RIDE_ID).await.is_err());
        assert_eq!(fixture.store.active_profile(), before);
        let mut expected = vec![UPLOAD, ACCOUNT, RENAME, ACCOUNT];
        if account == 99 {
            expected.push(DETAIL);
        }
        assert_eq!(*fixture.calls.lock().unwrap(), expected);
    }
}

#[tokio::test]
async fn manual_photo_unknown_outcome_blocks_replay_and_leaves_other_uploads_intact() {
    for reply in [
        (0, Value::Null),
        (200, json!({"url":"signed"})),
        (201, json!({"imageId":"bad"})),
        (201, json!({"imageId":IMAGE_ID,"activityId":22})),
        (503, json!({"imageId":IMAGE_ID})),
    ] {
        let fixture =
            recording(vec![(200, json!({"profileId":99})), (200, json!({"activityId":21,"userProfileId":99})), reply], summary_png()).await;
        let before = fixture.store.active_profile();
        let session = fixture.session();
        let first = session.attach_photo(&fixture.store, RIDE_ID).await.unwrap();
        assert_eq!(first["status"], "unknown");
        assert_eq!(first["activityId"], 21);
        let restarted = Arc::new(Store::new(&fixture.dir));
        assert_eq!(session.attach_photo(&restarted, RIDE_ID).await.unwrap(), first);
        assert_eq!(restarted.active_profile(), before);
        assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO]);
    }
}

#[tokio::test]
async fn manual_photo_rejects_redirected_identity_even_with_matching_fields() {
    let fixture = recording(
        vec![(302, json!({"profileId":99})), (200, json!({"activityId":21,"userProfileId":99})), (200, json!({"imageId":IMAGE_ID}))],
        summary_png(),
    )
    .await;
    assert!(fixture.session().attach_photo(&fixture.store, RIDE_ID).await.is_err());
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT]);
}

#[path = "recovery_tests.rs"]
mod recovery_tests;

#[path = "sync_tests.rs"]
mod sync_tests;

#[tokio::test]
async fn late_fit_result_is_saved_only_for_the_recording_rider() {
    let source = Fixture::new(vec![
        (201, json!({"detailedImportResult":{"owner":99,"successes":[{"internalId":21}],"failures":[]}})),
        (200, json!({"profileId":99})),
        (200, Value::Null),
    ]);
    let store = &source.store;
    let original = store.active_id();
    let (result, _) = tokio::join!(biased; source.upload(), async { store.create_profile("Other").unwrap() });
    assert!(store.active_profile()["history"].as_array().unwrap().is_empty());
    store.switch_profile(&original).unwrap();
    let reopened = Store::new(&source.dir).active_profile();
    assert_eq!(reopened["history"][0]["garmin"]["activityId"], 21);
    assert_eq!(reopened["history"][0]["garmin"]["verification"], result["verification"]);
    assert_eq!(*source.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME]);
}
