use super::*;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

const RIDE_ID: &str = "57827208-10e6-412e-a95e-2c036b608ea0";
const UPLOAD: &str = "POST /upload-service/upload";
const ACCOUNT: &str = "GET /userprofile-service/socialProfile";
const RENAME: &str = "PUT /activity-service/activity/21";

struct Fixture {
    dir: std::path::PathBuf,
    store: crate::state::Store,
    calls: Arc<Mutex<Vec<String>>>,
    endpoint: String,
}

impl Fixture {
    // Loopback only. Record every request, including unexpected retries, against synthetic replies.
    fn new(responses: Vec<(u16, Value)>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let calls = Arc::new(Mutex::new(Vec::new()));
        let requests = calls.clone();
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
                reader.read_exact(&mut vec![0; length]).unwrap();
                let body = data.to_string();
                write!(stream, "HTTP/1.1 {status} Response\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let store = crate::state::Store::new(&dir);
        let mut profile = store.active_profile();
        let folder = store.activities_dir(&store.active_id());
        std::fs::create_dir_all(&folder).unwrap();
        let path = folder.join("ride.fit");
        std::fs::write(&path, b"synthetic").unwrap();
        profile["history"] = json!([{ "rideId": RIDE_ID, "fitPath": path }]);
        store.save_profile(profile).unwrap();
        Self { dir, store, calls, endpoint }
    }

    fn session(&self) -> Session<'_> {
        Session { base: &self.endpoint, ..Session::new("synthetic", self.store.active_id()) }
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
