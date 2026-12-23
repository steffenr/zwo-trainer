use super::*;

fn send(reply: (u16, Value)) -> [(u16, Value); 3] {
    [(200, json!({"profileId":99})), (200, json!({"activityId":21,"userProfileId":99})), reply]
}

#[tokio::test]
async fn rate_limit_honors_retry_after_and_stops_after_three_revalidated_attempts() {
    let replies = (0..4).flat_map(|_| send((429, json!({"retryAfter":"3"})))).collect();
    let fixture = recording(replies, summary_png()).await;
    let start = std::time::Instant::now();
    let result = fixture.session().attach_photo(&fixture.store, RIDE_ID).await.unwrap();
    assert_eq!(result["status"], "failed");
    assert!(start.elapsed() >= Duration::from_secs(8));
    assert_eq!(
        *fixture.calls.lock().unwrap(),
        [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO, ACCOUNT, DETAIL, PHOTO, ACCOUNT, DETAIL, PHOTO]
    );
    let reopened = Store::new(&fixture.dir);
    assert_eq!(photo_status(&reopened, &reopened.active_id(), &[RIDE_ID.into()]).unwrap()[RIDE_ID], result);
}

fn lookup(images: &Value) -> [(u16, Value); 2] {
    [(200, json!({"profileId":99})), (200, json!({"activityId":21,"userProfileId":99,"metadataDTO":{"activityImages":images}}))]
}

#[tokio::test]
async fn only_the_exact_known_id_on_the_verified_activity_confirms_an_ambiguous_response() {
    let mut replies = send((503, json!({"imageId":IMAGE_ID,"url":"signed"}))).to_vec();
    replies.extend(lookup(&json!([])));
    replies.extend(lookup(&json!([{"imageId":"11111111111141118111111111111112"}])));
    replies.extend(lookup(&json!([{"imageId":IMAGE_ID}])));
    let fixture = recording(replies, summary_png()).await;
    let session = fixture.session();
    assert_eq!(session.attach_photo(&fixture.store, RIDE_ID).await.unwrap()["status"], "unknown");
    let store = Arc::new(Store::new(&fixture.dir));
    for _ in 0..2 {
        let checked = session.check_photo(&store, RIDE_ID).await.unwrap();
        assert_eq!(checked["status"], "unknown");
        assert!(checked["review"].is_string());
    }
    let confirmed = session.check_photo(&store, RIDE_ID).await.unwrap();
    assert_eq!(confirmed["status"], "confirmed");
    assert_eq!(confirmed["imageId"], IMAGE_ID);
    assert!(!confirmed.to_string().contains("signed"));
    assert_eq!(session.attach_photo(&store, RIDE_ID).await.unwrap(), confirmed);
    assert_eq!(
        *fixture.calls.lock().unwrap(),
        [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO, ACCOUNT, DETAIL, ACCOUNT, DETAIL, ACCOUNT, DETAIL]
    );
}

#[tokio::test]
async fn a_lost_response_requires_a_new_inspection_for_each_explicit_retry() {
    let mut replies = send((0, Value::Null)).to_vec();
    replies.extend(lookup(&json!([])));
    replies.extend(send((408, Value::Null)));
    replies.extend(send((201, json!({"imageId":IMAGE_ID}))));
    let fixture = recording(replies, summary_png()).await;
    let session = fixture.session();
    assert_eq!(session.attach_photo(&fixture.store, RIDE_ID).await.unwrap()["status"], "unknown");
    let store = Arc::new(Store::new(&fixture.dir));
    let retry = |token| session.send_photo(&store, RIDE_ID, PhotoRequest::Retry(token));
    assert_eq!(retry(None).await.unwrap()["status"], "unknown");
    assert_eq!(retry(Some("invented")).await.unwrap()["status"], "unknown");
    let check = session.check_photo(&store, RIDE_ID).await.unwrap();
    let review = Some(check["review"].as_str().unwrap());
    assert_eq!(retry(None).await.unwrap()["status"], "unknown");
    let (a, b) = tokio::join!(retry(review), retry(review));
    assert_eq!(a.unwrap()["status"], "unknown");
    assert_eq!(b.unwrap()["status"], "sending");
    assert_eq!(retry(review).await.unwrap()["status"], "unknown");
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO, ACCOUNT, DETAIL, ACCOUNT, DETAIL, PHOTO]);
}

async fn after_first_post(fixture: &Fixture) {
    tokio::time::timeout(Duration::from_secs(8), async {
        while fixture.photo_body.lock().unwrap().is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn switching_riders_keeps_authorized_retries_on_the_original_profile() {
    let mut replies = send((429, Value::Null)).to_vec();
    replies.extend(send((201, json!({"imageId":IMAGE_ID}))));
    let fixture = recording(replies, summary_png()).await;
    let store = &fixture.store;
    let before = store.active_id();
    let session = fixture.session();
    let (result, other) = tokio::join!(session.attach_photo(store, RIDE_ID), async {
        after_first_post(&fixture).await;
        store.create_profile("Other").unwrap();
        store.active_profile()
    });
    assert_eq!(result.unwrap()["status"], "confirmed");
    assert_eq!(store.active_profile(), other);
    store.switch_profile(&before).unwrap();
    assert_eq!(photo_status(store, &before, &[RIDE_ID.into()]).unwrap()[RIDE_ID]["status"], "confirmed");
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO, ACCOUNT, DETAIL, PHOTO]);
}

#[tokio::test]
async fn revoking_automatic_permission_stops_even_a_previously_authorized_job() {
    let mut replies = send((429, Value::Null)).to_vec();
    replies.extend(send((201, json!({"imageId":IMAGE_ID}))));
    let fixture = recording(replies, summary_png()).await;
    let store = &fixture.store;
    let session = fixture.session();
    let automatic = || session.send_photo(store, RIDE_ID, PhotoRequest::Automatic);
    // The first FIT uses the checked default, including on profiles predating the checkbox.
    PhotoRequest::Automatic.prepare(store, &store.active_id()).unwrap();
    store.set_setting("garmin", json!({"mode":"manual"})).unwrap();
    let (result, ()) = tokio::join!(automatic(), async {
        after_first_post(&fixture).await;
        store.set_setting("garmin", json!({"mode":"manual","autoImage":false,"imageNoticeSeen":true})).unwrap();
    });
    assert_eq!(result.unwrap()["status"], "failed");
    assert!(automatic().await.is_err());
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO]);
    // The preference applies to automation. An explicit photo-only retry is independent.
    let manual = session.send_photo(store, RIDE_ID, PhotoRequest::Retry(None)).await.unwrap();
    assert_eq!(manual["status"], "confirmed");
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO, ACCOUNT, DETAIL, PHOTO]);
}

#[tokio::test]
async fn choosing_automatic_photos_again_does_not_restart_an_earlier_attempt() {
    let mut replies = send((429, Value::Null)).to_vec();
    replies.extend(send((201, json!({"imageId":IMAGE_ID}))));
    let fixture = recording(replies, summary_png()).await;
    let store = &fixture.store;
    let session = fixture.session();
    let choose = |enabled, at| {
        store.set_setting("garmin", json!({"mode":"auto","autoImage":enabled,"imageNoticeSeen":true,"imageChoiceAt":at})).unwrap();
    };
    choose(true, 100);
    let (result, ()) = tokio::join!(session.send_photo(store, RIDE_ID, PhotoRequest::Automatic), async {
        after_first_post(&fixture).await;
        choose(false, 101);
        choose(true, 102);
    });
    assert_eq!(result.unwrap()["status"], "failed");
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO]);
}

#[tokio::test]
async fn switching_off_and_back_to_automatic_does_not_restart_an_earlier_attempt() {
    let mut replies = send((429, Value::Null)).to_vec();
    replies.extend(send((201, json!({"imageId":IMAGE_ID}))));
    let fixture = recording(replies, summary_png()).await;
    let store = &fixture.store;
    let session = fixture.session();
    let choose = |mode| {
        store.set_setting("garmin", json!({"mode":mode,"autoImage":true,"imageNoticeSeen":true,"imageChoiceAt":100})).unwrap();
    };
    choose("auto");
    let (result, ()) = tokio::join!(session.send_photo(store, RIDE_ID, PhotoRequest::Automatic), async {
        after_first_post(&fixture).await;
        choose("off");
        choose("auto");
    });
    assert_eq!(result.unwrap()["status"], "failed");
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO]);
}

#[tokio::test]
async fn interrupted_receipt_write_is_unknown_and_blocks_replay_on_restart() {
    let fixture = recording(send((201, json!({"imageId":IMAGE_ID}))).to_vec(), summary_png()).await;
    let folder = fixture.store.activities_dir(&fixture.store.active_id());
    crate::AFTER_FILE_SYNC.set(Some(Box::new(move || {
        // Allow reservation, then interrupt the final atomic rename.
        crate::AFTER_FILE_SYNC.set(Some(Box::new(move || {
            for path in std::fs::read_dir(folder).unwrap().map(|e| e.unwrap().path()) {
                if path.extension().is_some_and(|ext| ext == "tmp") {
                    std::fs::remove_file(path).unwrap();
                }
            }
        })));
    })));
    let session = fixture.session();
    assert_eq!(session.attach_photo(&fixture.store, RIDE_ID).await.unwrap()["status"], "unknown");
    let store = Arc::new(Store::new(&fixture.dir));
    assert_eq!(photo_status(&store, &store.active_id(), &[RIDE_ID.into()]).unwrap()[RIDE_ID]["status"], "unknown");
    assert_eq!(session.attach_photo(&store, RIDE_ID).await.unwrap()["status"], "unknown");
    assert_eq!(session.send_photo(&store, RIDE_ID, PhotoRequest::Retry(None)).await.unwrap()["status"], "unknown");
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO]);
}

#[tokio::test]
async fn a_late_matching_photo_prevents_a_retry_even_after_the_rider_confirmed_absence() {
    let mut replies = send((503, json!({"imageId":IMAGE_ID}))).to_vec();
    replies.extend(lookup(&json!([])));
    replies.extend(lookup(&json!([{"imageId":IMAGE_ID}])));
    replies.push((201, json!({"imageId":"11111111111141118111111111111112"})));
    let fixture = recording(replies, summary_png()).await;
    let session = fixture.session();
    let store = &fixture.store;
    assert_eq!(session.attach_photo(store, RIDE_ID).await.unwrap()["status"], "unknown");
    let review = session.check_photo(store, RIDE_ID).await.unwrap();
    let result = session.send_photo(store, RIDE_ID, PhotoRequest::Retry(review["review"].as_str())).await.unwrap();
    assert_eq!(result["imageId"], IMAGE_ID);
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO, ACCOUNT, DETAIL, ACCOUNT, DETAIL]);
}

#[tokio::test]
async fn retries_stop_if_login_changes_or_the_profile_is_deleted() {
    let run = |change| async move {
        let mut replies = send((429, Value::Null)).to_vec();
        replies.extend(send((201, json!({"imageId":IMAGE_ID}))));
        let fixture = recording(replies, summary_png()).await;
        let store = &fixture.store;
        let id = store.active_id();
        let session = fixture.session();
        let (result, ()) = tokio::join!(session.attach_photo(store, RIDE_ID), async {
            after_first_post(&fixture).await;
            match change {
                "delete" => {
                    store.create_profile("Other").unwrap();
                    store.delete_profile(&id).unwrap();
                }
                "off" => store.set_setting("garmin", json!({"mode":"off"})).unwrap(),
                "sign-out" => store.set_secret(&id, "garmin", json!({})).unwrap(),
                _ => store
                    .set_secret(&id, "garmin", json!({"oauth1":{"token":"signed-in"},"oauth2":{"accessToken":"other"},"profileId":100}))
                    .unwrap(),
            }
        });
        if change == "delete" {
            assert!(result.is_err());
            assert!(!store.activities_dir(&id).exists());
            assert!(store.switch_profile(&id).is_err());
        } else {
            assert_eq!(result.unwrap()["status"], "failed");
        }
        assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO]);
    };
    tokio::join!(run("delete"), run("off"), run("sign-out"), run("other"));
}

#[tokio::test]
async fn restart_after_interruption_never_replays_reserved_post() {
    let fixture = recording(send((429, Value::Null)).to_vec(), summary_png()).await;
    let session = fixture.session();
    tokio::select! {
        _ = after_first_post(&fixture) => (),
        _ = session.attach_photo(&fixture.store, RIDE_ID) => panic!("job must still be running"),
    }
    let store = Arc::new(Store::new(&fixture.dir));
    assert_eq!(session.attach_photo(&store, RIDE_ID).await.unwrap()["status"], "unknown");
    assert_eq!(session.send_photo(&store, RIDE_ID, PhotoRequest::Retry(None)).await.unwrap()["status"], "unknown");
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO]);
}

#[tokio::test]
async fn unresolved_jobs_require_the_original_connection_to_check_or_retry() {
    for (code, state) in [(401, "login"), (403, "denied"), (0, "unknown")] {
        let fixture = recording(send((code, Value::Null)).to_vec(), summary_png()).await;
        let store = &fixture.store;
        let rider = store.active_id();
        let initial = fixture.session().attach_photo(store, RIDE_ID).await.unwrap();
        assert_eq!(initial["status"], state);
        store.set_secret(&rider, "garmin", json!({})).unwrap();
        let status = &photo_status(store, &rider, &[RIDE_ID.into()]).unwrap()[RIDE_ID];
        assert_eq!(status["status"], state);
        assert_eq!(status["blocked"], true);
        assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO]);
    }
}

#[tokio::test]
async fn missing_original_keeps_unknown_outcome_inspectable_without_offering_a_retry() {
    let mut replies = send((0, Value::Null)).to_vec();
    replies.extend(lookup(&json!([])));
    let fixture = recording(replies, summary_png()).await;
    let store = &fixture.store;
    let rider = store.active_id();
    let session = fixture.session();
    assert_eq!(session.attach_photo(store, RIDE_ID).await.unwrap()["status"], "unknown");
    std::fs::remove_file(store.activities_dir(&rider).join("ride.png")).unwrap();
    let status = &photo_status(store, &rider, &[RIDE_ID.into()]).unwrap()[RIDE_ID];
    assert_eq!(status["status"], "unknown");
    assert_eq!(status["unavailable"], true);
    assert_eq!(session.check_photo(store, RIDE_ID).await.unwrap(), *status);
    assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO, ACCOUNT, DETAIL]);
}

#[tokio::test]
async fn a_late_matching_photo_during_rate_limit_backoff_stops_the_next_send() {
    let mut replies = send((503, json!({"imageId":IMAGE_ID}))).to_vec();
    replies.extend(lookup(&json!([])));
    replies.extend(send((429, Value::Null)));
    replies.extend(lookup(&json!([{"imageId":IMAGE_ID}])));
    replies.push((201, json!({"imageId":"11111111111141118111111111111112"})));
    let fixture = recording(replies, summary_png()).await;
    let session = fixture.session();
    let store = &fixture.store;
    assert_eq!(session.attach_photo(store, RIDE_ID).await.unwrap()["status"], "unknown");
    let review = session.check_photo(store, RIDE_ID).await.unwrap();
    let result = session.send_photo(store, RIDE_ID, PhotoRequest::Retry(review["review"].as_str())).await.unwrap();
    assert_eq!(result["imageId"], IMAGE_ID);
    assert_eq!(fixture.calls.lock().unwrap().iter().filter(|call| *call == PHOTO).count(), 2);
    assert_eq!(store.active_profile()["history"][0]["garmin"]["photo"], result);
}

#[tokio::test]
async fn switching_off_during_token_refresh_revokes_the_first_post() {
    for request in [PhotoRequest::Manual, PhotoRequest::Automatic] {
        let fixture = recording(send((201, json!({"imageId":IMAGE_ID}))).to_vec(), summary_png()).await;
        let store = &fixture.store;
        let mode = |value| store.set_setting("garmin", json!({"mode":value,"autoImage":true,"imageNoticeSeen":true})).unwrap();
        mode("auto");
        let pending = request.prepare(store, &store.active_id()).unwrap();
        // Changes between accepting the IPC request and receiving a fresh bearer.
        mode("off");
        mode("auto");
        assert!(fixture.session().photo_action(store, RIDE_ID, Some(pending)).await.is_err());
        assert_eq!(*fixture.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME]);
    }
}
