use super::*;
use crate::{activity_image, sync};

struct Devices {
    a: Fixture,
    b: Arc<Store>,
    rider: String,
}

impl Devices {
    async fn upload_on_b(replies: Vec<(u16, Value)>) -> Self {
        let mut responses = vec![
            (201, json!({"detailedImportResult":{"owner":99,"successes":[{"internalId":21}],"failures":[]}})),
            (200, json!({"profileId":99})),
        ];
        responses.extend(replies);
        let a = Fixture::new(responses);
        let b = Arc::new(Store::new(&a.dir.join("b")));
        let rider = a.store.active_id();
        let cloud = a.dir.join("cloud");
        std::fs::create_dir_all(&cloud).unwrap();
        for device in [&a.store, &b] {
            device
                .update(|doc| {
                    doc["sync"] = json!({"dir":cloud});
                    Ok(())
                })
                .unwrap();
            device
                .set_secret(&rider, "garmin", json!({"profileId":99,"oauth1":{"token":"signed-in"},"oauth2":{"accessToken":"synthetic"}}))
                .unwrap();
        }
        paused_fit(&a);
        let folder = a.store.activities_dir(&rider);
        std::fs::copy(folder.join("ride.garmin.fit"), folder.join("ride.fit")).unwrap();
        let token = activity_image::begin(&a.store, &rider, RIDE_ID).unwrap();
        activity_image::save(&a.store, &rider, RIDE_ID, &token, summary_png()).unwrap();
        let mut profile = a.store.active_profile();
        profile["history"][0]["fitPath"] = json!(r"C:\Activities\ride.fit");
        profile["settings"]["garmin"]["mode"] = json!("manual");
        a.store.save_profile(profile).unwrap();
        assert_eq!(sync::run(&a.store).unwrap()["filesUp"], 2);
        assert_eq!(sync::run(&b).unwrap()["filesDown"], 2);
        assert!(a.calls.lock().unwrap().is_empty());
        assert_eq!(b.active_id(), rider);
        assert_eq!(std::fs::read_dir(b.activities_dir(&rider)).unwrap().count(), 2);
        let mut p = b.active_profile();
        let source = p["history"][0]["fitPath"].as_str().unwrap();
        assert_eq!(Path::new(source), b.activities_dir(&rider).join("ride.fit"));
        let upload = a.session().upload(&b, Some(RIDE_ID), source, "", "", None).await.unwrap();
        assert_eq!(upload["verification"]["status"], "verified");
        p["history"][0]["garmin"] = upload;
        b.save_profile(p).unwrap();
        assert!(photo_status(&b, &rider, &[RIDE_ID.into()]).unwrap().is_empty());
        sync::run(&b).unwrap();
        // A's unrelated edit may be newer than the upload.
        let mut stale = a.store.active_profile();
        stale["settings"]["ftp"] = json!(270);
        a.store.save_profile(stale).unwrap();
        sync::run(&a.store).unwrap();
        assert_eq!(a.store.active_profile()["history"][0]["garmin"]["verification"]["status"], "verified");
        assert_eq!(*a.calls.lock().unwrap(), [UPLOAD, ACCOUNT]);
        Self { a, b, rider }
    }
}

#[tokio::test]
async fn fit_upload_returns_to_recording_device_without_transferring_the_png() {
    let devices = Devices::upload_on_b(vec![]).await;
    assert_eq!(devices.b.active_id(), devices.rider);
    assert_eq!(devices.a.store.active_profile()["settings"]["ftp"], 270);
}

#[tokio::test]
async fn confirmed_photo_survives_stale_saves_and_both_history_merge_directions() {
    let fixture = recording(
        vec![
            (200, json!({"profileId":99})),
            (200, json!({"activityId":21,"userProfileId":99})),
            (201, json!({"imageId":IMAGE_ID,"url":"signed"})),
        ],
        summary_png(),
    )
    .await;
    let store = &fixture.store;
    let mut stale = store.active_profile();
    let result = fixture.session().attach_photo(store, RIDE_ID).await.unwrap();
    let confirmed = store.active_profile();
    assert_eq!(confirmed["history"][0]["garmin"]["photo"], result);
    stale["settings"]["ftp"] = json!(240);
    stale["history"][0]["services"]["intervals"]["id"] = json!(100);
    stale["history"].as_array_mut().unwrap().push(json!({"at":"2026","file":"legacy.zwo"}));
    store.save_profile(stale.clone()).unwrap();
    stale["updatedAt"] = json!("2099");
    let mut before_verification = stale.clone();
    before_verification["history"][0]["garmin"]["verification"] = json!({"status":"unresolved"});
    store.save_profile(before_verification.clone()).unwrap();
    for merged in [
        store.active_profile(),
        sync::merge(&confirmed, &stale),
        sync::merge(&stale, &confirmed),
        sync::merge(&confirmed, &before_verification),
    ] {
        assert_eq!(merged["settings"]["ftp"], 240);
        let rows = merged["history"].as_array().unwrap();
        assert_eq!(rows.len(), 2);
        let ride = rows.iter().find(|r| r["rideId"] == RIDE_ID).unwrap();
        assert_eq!(ride["services"]["intervals"]["id"], 100);
        assert_eq!(ride["garmin"]["photo"], result);
        assert!(!ride.to_string().contains("signed"));
    }
}

fn detail() -> Value {
    json!({
        "userProfileId":99, "activityId":21,
        "summaryDTO":{"startTimeGMT":"2026-10-18T06:19:01.0","duration":2.0,"elapsedDuration":32},
        "activityTypeDTO":{"typeId":25,"typeKey":"indoor_cycling"}
    })
}

#[tokio::test]
async fn only_an_explicit_request_on_a_sends_the_photo_and_b_sees_the_receipt_without_a_png() {
    let Devices { a, b, rider } =
        Devices::upload_on_b(vec![(200, json!({"profileId":99})), (200, detail()), (201, json!({"imageId":IMAGE_ID,"url":"signed"}))])
            .await;
    assert_eq!(photo_status(&a.store, &rider, &[RIDE_ID.into()]).unwrap()[RIDE_ID]["status"], "ready");
    let result = a.session().attach_photo(&a.store, RIDE_ID).await.unwrap();
    assert_eq!(result["status"], "confirmed");
    assert_eq!(result["imageId"], IMAGE_ID);
    sync::run(&a.store).unwrap();
    sync::run(&b).unwrap();
    assert_eq!(photo_status(&b, &rider, &[RIDE_ID.into()]).unwrap()[RIDE_ID], result);
    assert!(activity_image::read(&b, &rider, RIDE_ID).is_err());
    assert_eq!(a.session().attach_photo(&b, RIDE_ID).await.unwrap(), result);
    assert_eq!(*a.calls.lock().unwrap(), [UPLOAD, ACCOUNT, ACCOUNT, DETAIL, PHOTO]);
}

#[tokio::test]
async fn profile_saves_cannot_supply_a_garmin_target_or_receipt() {
    let source = recording(vec![], summary_png()).await;
    let mut profile = source.store.active_profile();
    let upload = &mut profile["history"][0]["garmin"];
    upload["photo"] = json!({
        "status":"confirmed", "rideId":RIDE_ID, "accountId":99, "activityId":21,
        "imageId":IMAGE_ID, "at":"2026-10-18T06:21:00Z"
    });
    let other = Fixture::new(vec![]);
    let mut unverified = other.store.active_profile();
    unverified["history"][0]["garmin"] = upload.clone();
    other.store.save_profile(unverified).unwrap();
    let checked = other.store.active_profile();
    assert_ne!(checked["history"][0]["garmin"]["verification"]["status"], "verified");
    assert!(checked["history"][0]["garmin"]["photo"].is_null());
    source.store.save_profile(profile).unwrap();
    let rider = source.store.active_id();
    assert_eq!(photo_status(&source.store, &rider, &[RIDE_ID.into()]).unwrap()[RIDE_ID]["status"], "ready");
}

#[tokio::test]
async fn conflicting_accounts_and_activities_cannot_select_a_destination_by_timestamp() {
    let source = recording(vec![], summary_png()).await;
    let original = source.store.active_profile();
    for field in ["accountId", "activityId"] {
        let mut conflicting = original.clone();
        let other = &mut conflicting["history"][0]["garmin"];
        other["verification"]["association"][field] = json!(777);
        if field == "activityId" {
            other["activityId"] = json!(777);
        }
        conflicting["updatedAt"] = json!("2099");
        for merged in [sync::merge(&original, &conflicting), sync::merge(&conflicting, &original)] {
            let upload = &merged["history"][0]["garmin"];
            assert_ne!(upload["verification"]["status"], "verified");
            assert!(upload["photo"].is_null());
            assert!(upload["url"].is_string());
            for repeated in [sync::merge(&conflicting, &merged), sync::merge(&merged, &original)] {
                assert_eq!(repeated["history"][0]["garmin"]["verification"]["status"], "unresolved");
            }
        }
    }
}

#[tokio::test]
async fn shared_history_contains_only_verified_photo_data_in_both_directions() {
    let source = recording(vec![], summary_png()).await;
    let store = &source.store;
    let folder = source.dir.join("sync");
    std::fs::create_dir_all(&folder).unwrap();
    let rider = store.active_id();
    let mut profile = store.active_profile();
    let inject = |row: &mut Value| {
        row["photography"] = json!(42);
        row["garmin"]["futureMetric"] = json!(13);
        row["garmin"]["url"] = json!("https://example.invalid/signed");
        row["imagePath"] = json!("local.png");
        row["image"] = json!({"status":"failed","error":"private"});
        row["garmin"]["verification"]["association"]["url"] = json!("signed");
        row["garmin"]["photo"] = json!({"status":"unknown","token":"private"});
        row["garmin"]["photoAttempt"] = json!("private");
    };
    profile["history"].as_array_mut().unwrap().push(json!({"at":"legacy","file":"a","garmin":{"activityId":22}}));
    for row in profile["history"].as_array_mut().unwrap() {
        inject(row);
    }
    store
        .update(|d| {
            d["sync"] = json!({"dir":folder});
            d["profiles"][&rider] = profile;
            Ok(())
        })
        .unwrap();
    sync::run(store).unwrap();
    let file = folder.join("zwoTrainer/profiles").join(format!("{rider}.json"));
    let mut shared: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    let check = |row: &Value| {
        assert_eq!(row["photography"], 42);
        assert_eq!(row["garmin"]["futureMetric"], 13);
        if row["rideId"] == RIDE_ID {
            assert_eq!(row["garmin"]["verification"]["association"]["activityId"], 21);
        } else {
            assert_eq!(row["garmin"]["activityId"], 22);
        }
        assert!(row["garmin"]["photo"].is_null());
        for local in ["local.png", "signed", "private"] {
            assert!(!row.to_string().contains(local), "{local}");
        }
    };
    for row in shared["profile"]["history"].as_array_mut().unwrap() {
        check(row);
        inject(row);
    }
    std::fs::write(&file, shared.to_string()).unwrap();
    let receiver = Store::new(&source.dir.join("receiver"));
    receiver
        .update(|d| {
            d["sync"] = json!({"dir":folder});
            Ok(())
        })
        .unwrap();
    sync::run(&receiver).unwrap();
    let incoming = receiver.active_profile();
    let rows = incoming["history"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    rows.iter().for_each(check);
    assert_eq!(*source.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME]);
}

#[tokio::test]
async fn stale_save_missing_a_synced_ride_preserves_the_receipt_and_does_not_repeat_the_upload() {
    let Devices { a, b, rider } =
        Devices::upload_on_b(vec![(200, json!({"profileId":99})), (200, detail()), (201, json!({"imageId":IMAGE_ID}))]).await;
    let mut stale = b.active_profile();
    stale["history"] = json!([]);
    let confirmed = a.session().attach_photo(&a.store, RIDE_ID).await.unwrap();
    sync::run(&a.store).unwrap();
    sync::run(&b).unwrap();
    b.save_profile(stale).unwrap();
    assert_eq!(photo_status(&b, &rider, &[RIDE_ID.into()]).unwrap()[RIDE_ID], confirmed);
    assert_eq!(*a.calls.lock().unwrap(), [UPLOAD, ACCOUNT, ACCOUNT, DETAIL, PHOTO]);
}

#[tokio::test]
async fn sync_rejects_a_profile_file_claiming_another_riders_verified_upload() {
    let source = recording(vec![], summary_png()).await;
    let store = &source.store;
    let folder = source.dir.join("sync");
    let profiles = folder.join("zwoTrainer/profiles");
    std::fs::create_dir_all(&profiles).unwrap();
    let mut profile = store.active_profile();
    profile["id"] = json!("p_777");
    let path = profiles.join(format!("{}.json", store.active_id()));
    std::fs::write(&path, json!({"profile":profile}).to_string()).unwrap();
    store
        .update(|d| {
            d["sync"] = json!({"dir":folder});
            Ok(())
        })
        .unwrap();
    assert_eq!(sync::run(store).unwrap()["skipped"], 1);
    assert_eq!(*source.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME]);
}

#[tokio::test]
async fn restarted_status_recovers_an_interrupted_profile_write_from_the_local_confirmation() {
    let source = recording(
        vec![(200, json!({"profileId":99})), (200, json!({"activityId":21,"userProfileId":99})), (201, json!({"imageId":IMAGE_ID}))],
        summary_png(),
    )
    .await;
    let before = source.store.active_profile();
    let rider = source.store.active_id();
    let result = source.session().attach_photo(&source.store, RIDE_ID).await.unwrap();
    // Simulate exit after publishing the local receipt but before the profile rename.
    source
        .store
        .update(|d| {
            d["profiles"][&rider] = before;
            Ok(())
        })
        .unwrap();
    let reopened = Store::new(&source.dir);
    assert_eq!(photo_status(&reopened, &rider, &[RIDE_ID.into()]).unwrap()[RIDE_ID], result);
    assert_eq!(reopened.active_profile()["history"][0]["garmin"]["photo"], result);
    assert_eq!(*source.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME, ACCOUNT, DETAIL, PHOTO]);
}

#[tokio::test]
async fn a_synced_destination_requires_the_original_utc_second_timer_duration_and_cycling_sport() {
    for (field, wrong) in [
        ("/summaryDTO/startTimeGMT", json!("2026-10-18T06:19:00.0")),
        ("/summaryDTO/startTimeGMT", json!("2026-10-18T06:19:01.1")),
        ("/summaryDTO/duration", json!(32.0)), // includes the pause
        ("/activityTypeDTO/typeId", json!(1)),
        ("/activityTypeDTO/typeKey", json!("running")),
        ("/userProfileId", json!(77)),
    ] {
        let mut response = detail();
        *response.pointer_mut(field).unwrap() = wrong;
        let Devices { a, .. } =
            Devices::upload_on_b(vec![(200, json!({"profileId":99})), (200, response), (201, json!({"imageId":IMAGE_ID}))]).await;
        assert!(a.session().attach_photo(&a.store, RIDE_ID).await.is_err(), "{field}");
        assert_eq!(*a.calls.lock().unwrap(), [UPLOAD, ACCOUNT, ACCOUNT, DETAIL], "{field}");
    }
}

#[tokio::test]
async fn a_different_fit_after_sync_cannot_receive_the_original_image_even_after_a_local_upload() {
    let source = Fixture::new(vec![
        (201, json!({"detailedImportResult":{"owner":99,"successes":[{"internalId":21}],"failures":[]}})),
        (200, json!({"profileId":99})),
        (200, Value::Null),
        (200, json!({"profileId":99})),
        (200, detail()),
        (201, json!({"imageId":IMAGE_ID})),
    ]);
    let store = &source.store;
    let rider = store.active_id();
    store.set_secret(&rider, "garmin", json!({"oauth1":{"token":"signed-in"},"oauth2":{"accessToken":"synthetic"}})).unwrap();
    let folder = store.activities_dir(&rider);
    paused_fit(&source);
    let token = activity_image::begin(store, &rider, RIDE_ID).unwrap();
    activity_image::save(store, &rider, RIDE_ID, &token, summary_png()).unwrap();
    let other: crate::fit::Ride = serde_json::from_value(json!({"name":"Other ride","samples":[{"wall":1792394341999i64}]})).unwrap();
    let (bytes, _) = crate::fit::encode(&other, crate::fit::Flavor::Garmin).unwrap();
    std::fs::write(folder.join("other.fit"), bytes).unwrap();

    let mut profile = store.active_profile();
    profile["history"][0]["fitPath"] = json!(r"C:\Activities\other.fit");
    profile["updatedAt"] = json!("2099");
    let cloud = source.dir.join("cloud");
    let profiles = cloud.join("zwoTrainer/profiles");
    std::fs::create_dir_all(&profiles).unwrap();
    std::fs::write(profiles.join(format!("{rider}.json")), json!({"profile":profile}).to_string()).unwrap();
    store
        .update(|d| {
            d["sync"] = json!({"dir":cloud});
            Ok(())
        })
        .unwrap();
    sync::run(store).unwrap();
    let mut p = store.active_profile();
    assert_eq!(p["history"][0]["fitPath"], json!(folder.join("other.fit")));
    p["history"][0]["garmin"] = source.upload().await;
    store.save_profile(p).unwrap();
    assert!(source.session().attach_photo(store, RIDE_ID).await.is_err());
    assert!(photo_status(store, &rider, &[RIDE_ID.into()]).unwrap().is_empty());
    assert_eq!(*source.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME]);
}

#[tokio::test]
async fn an_existing_login_without_a_cached_account_can_verify_on_manual_attachment_only() {
    for account in [99, 100] {
        let Devices { a, rider, .. } =
            Devices::upload_on_b(vec![(200, json!({"profileId":account})), (200, detail()), (201, json!({"imageId":IMAGE_ID}))]).await;
        let store = &a.store;
        store.set_secret(&rider, "garmin", json!({"oauth1":{"token":"signed-in"},"oauth2":{"accessToken":"synthetic"}})).unwrap();
        assert_eq!(photo_status(store, &rider, &[RIDE_ID.into()]).unwrap()[RIDE_ID]["status"], "ready");
        assert!(a.session().send_photo(store, RIDE_ID, PhotoRequest::Automatic).await.is_err());
        assert_eq!(*a.calls.lock().unwrap(), [UPLOAD, ACCOUNT]);
        let result = a.session().attach_photo(store, RIDE_ID).await;
        if account == 99 {
            assert_eq!(result.unwrap()["imageId"], IMAGE_ID);
            assert_eq!(*a.calls.lock().unwrap(), [UPLOAD, ACCOUNT, ACCOUNT, DETAIL, PHOTO]);
        } else {
            assert!(result.is_err());
            assert!(photo_status(store, &rider, &[RIDE_ID.into()]).unwrap().is_empty());
            assert_eq!(*a.calls.lock().unwrap(), [UPLOAD, ACCOUNT, ACCOUNT]);
        }
    }
}

#[tokio::test]
async fn stale_fit_errors_cannot_replace_verified_uploads_or_confirmed_photos() {
    let Devices { a, b, rider } =
        Devices::upload_on_b(vec![(200, json!({"profileId":99})), (200, detail()), (201, json!({"imageId":IMAGE_ID}))]).await;
    let mut stale = b.active_profile();
    stale["history"][0]["garmin"] = json!({"error":"Could not connect"});
    stale["updatedAt"] = json!("2099");
    let good = a.store.active_profile();
    for merged in [sync::merge(&stale, &good), sync::merge(&good, &stale)] {
        assert_eq!(merged["history"][0]["garmin"], good["history"][0]["garmin"]);
    }
    let confirmed = a.session().attach_photo(&a.store, RIDE_ID).await.unwrap();
    sync::run(&a.store).unwrap();
    sync::run(&b).unwrap();
    b.save_profile(stale).unwrap();
    assert_eq!(photo_status(&b, &rider, &[RIDE_ID.into()]).unwrap()[RIDE_ID], confirmed);
    assert_eq!(a.session().attach_photo(&b, RIDE_ID).await.unwrap(), confirmed);
    assert_eq!(*a.calls.lock().unwrap(), [UPLOAD, ACCOUNT, ACCOUNT, DETAIL, PHOTO]);
}

#[tokio::test]
async fn stale_pending_imports_cannot_undo_an_exact_activity_recheck() {
    let source = Fixture::new(vec![
        (202, json!({"detailedImportResult":{"owner":99,"successes":[],"failures":[]}})),
        (200, json!({"profileId":99})),
        (200, json!([{"activityId":21,"startTimeGMT":"2026-10-18 06:19:00"}])),
        (200, Value::Null),
        (200, json!({"profileId":99})),
        (200, json!([candidate()])),
    ]);
    paused_fit(&source);
    let mut stale = source.store.active_profile();
    stale["history"][0]["garmin"] = source.upload().await;
    stale["history"][0]["garmin"]["at"] = json!("2026-12-01T10:00:00.000Z");
    assert_eq!(stale["history"][0]["garmin"]["verification"]["status"], "pending");
    source.store.save_profile(stale.clone()).unwrap();
    let mut good = source.store.active_profile();
    good["history"][0]["garmin"]["verification"] = source.session().check_activity(&source.store, RIDE_ID).await.unwrap();
    source.store.save_profile(good.clone()).unwrap();
    stale["updatedAt"] = json!("2099");
    source.store.save_profile(stale.clone()).unwrap();
    for merged in [source.store.active_profile(), sync::merge(&stale, &good), sync::merge(&good, &stale)] {
        let result = &merged["history"][0]["garmin"];
        assert_eq!(result["verification"]["association"]["activityId"], 32);
        assert_eq!(result["renameActivityId"], 21);
    }
}

#[tokio::test]
async fn a_fresh_account_mismatch_cannot_reopen_a_confirmed_upload_or_restore_an_old_target() {
    for confirmed in [false, true] {
        let mut replies = Vec::new();
        if confirmed {
            replies.extend([(200, json!({"profileId":99})), (200, detail()), (201, json!({"imageId":IMAGE_ID}))]);
        }
        replies.extend([
            (201, json!({"detailedImportResult":{"owner":99,"successes":[{"internalId":21}],"failures":[]}})),
            (200, json!({"profileId":100})),
        ]);
        let Devices { a, b, rider } = Devices::upload_on_b(replies).await;
        if confirmed {
            a.session().attach_photo(&a.store, RIDE_ID).await.unwrap();
            sync::run(&a.store).unwrap();
            sync::run(&b).unwrap();
        }
        let mut p = b.active_profile();
        let source = p["history"][0]["fitPath"].as_str().unwrap();
        let mut upload = a.session().upload(&b, Some(RIDE_ID), source, "", "", None).await.unwrap();
        upload["at"] = json!("2026-12-01T10:01:00.000Z");
        assert_eq!(upload["verification"]["status"], "unresolved");
        p["history"][0]["garmin"] = upload;
        b.save_profile(p).unwrap();
        if confirmed {
            assert_eq!(photo_status(&b, &rider, &[RIDE_ID.into()]).unwrap()[RIDE_ID]["imageId"], IMAGE_ID);
            assert_eq!(a.session().attach_photo(&b, RIDE_ID).await.unwrap()["imageId"], IMAGE_ID);
        } else {
            assert_eq!(b.active_profile()["history"][0]["garmin"]["verification"]["status"], "unresolved");
            assert!(a.session().attach_photo(&b, RIDE_ID).await.is_err());
        }
        assert_eq!(a.calls.lock().unwrap().iter().filter(|call| *call == PHOTO).count(), usize::from(confirmed));
    }
}

#[tokio::test]
async fn repeated_sync_and_stale_saves_keep_conflicts_blocked_until_the_uploader_rechecks() {
    let Devices { a, b, rider } = Devices::upload_on_b(vec![
        (200, json!({"profileId":99})),
        (200, json!({"profileId":99})),
        (200, detail()),
        (201, json!({"imageId":IMAGE_ID})),
    ])
    .await;
    let stale = b.active_profile();
    let before_conflict = a.store.active_profile();
    let path = a.dir.join("cloud/zwoTrainer/profiles").join(format!("{rider}.json"));
    let mut shared: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    shared["profile"]["history"][0]["garmin"]["verification"]["association"]["accountId"] = json!(777);
    std::fs::write(&path, shared.to_string()).unwrap();
    sync::run(&b).unwrap();
    sync::run(&a.store).unwrap();
    b.save_profile(stale.clone()).unwrap();
    // Editing the current conflict in a webview cannot stand in for the native recheck.
    let mut forged = b.active_profile();
    let verification = &mut forged["history"][0]["garmin"]["verification"];
    verification["status"] = json!("verified");
    verification["association"] = stale["history"][0]["garmin"]["verification"]["association"].clone();
    b.save_profile(forged).unwrap();
    sync::run(&b).unwrap();
    for store in [&a.store, &b] {
        assert_eq!(store.active_profile()["history"][0]["garmin"]["verification"]["status"], "unresolved");
        assert!(a.session().attach_photo(store, RIDE_ID).await.is_err());
    }
    assert_eq!(*a.calls.lock().unwrap(), [UPLOAD, ACCOUNT]);
    let mut checked = b.active_profile();
    checked["history"][0]["garmin"]["verification"] = a.session().check_activity(&b, RIDE_ID).await.unwrap();
    b.save_profile(checked).unwrap();
    sync::run(&b).unwrap();
    sync::run(&a.store).unwrap();
    a.store.save_profile(before_conflict).unwrap();
    assert_eq!(a.session().attach_photo(&a.store, RIDE_ID).await.unwrap()["imageId"], IMAGE_ID);
    assert_eq!(*a.calls.lock().unwrap(), [UPLOAD, ACCOUNT, ACCOUNT, ACCOUNT, DETAIL, PHOTO]);
}

#[tokio::test]
async fn replacing_the_recorded_fit_in_place_cannot_redirect_a_photo() {
    let source = Fixture::new(vec![
        (201, json!({"detailedImportResult":{"owner":99,"successes":[{"internalId":21}],"failures":[]}})),
        (200, json!({"profileId":99})),
        (200, Value::Null),
        (200, json!({"profileId":99})),
        (200, detail()),
        (201, json!({"imageId":IMAGE_ID})),
    ]);
    let store = &source.store;
    let rider = store.active_id();
    store.set_secret(&rider, "garmin", json!({"oauth1":{"token":"signed-in"},"oauth2":{"accessToken":"synthetic"}})).unwrap();
    paused_fit(&source);
    let token = activity_image::begin(store, &rider, RIDE_ID).unwrap();
    activity_image::save(store, &rider, RIDE_ID, &token, summary_png()).unwrap();
    let path = store.activities_dir(&rider).join("ride.garmin.fit");
    let other: crate::fit::Ride = serde_json::from_value(json!({"name":"Other ride","samples":[{"wall":1792394341999i64}]})).unwrap();
    std::fs::write(&path, crate::fit::encode(&other, crate::fit::Flavor::Garmin).unwrap().0).unwrap();
    let mut profile = store.active_profile();
    profile["history"][0]["garmin"] = source.upload().await;
    store.save_profile(profile).unwrap();
    paused_fit(&source); // Restoring the original after upload cannot validate the posted bytes.
    assert!(source.session().attach_photo(store, RIDE_ID).await.is_err());
    assert_eq!(*source.calls.lock().unwrap(), [UPLOAD, ACCOUNT, RENAME]);
}

#[tokio::test]
async fn replacing_the_recorded_fit_cannot_validate_a_synced_target_with_matching_times() {
    let Devices { a, rider, .. } =
        Devices::upload_on_b(vec![(200, json!({"profileId":99})), (200, detail()), (201, json!({"imageId":IMAGE_ID}))]).await;
    let other: crate::fit::Ride =
        serde_json::from_value(json!({"name":"Other ride","samples":[{"wall":1792304341999i64},{"wall":1792304372999i64}]})).unwrap();
    let path = a.store.activities_dir(&rider).join("ride.garmin.fit");
    std::fs::write(path, crate::fit::encode(&other, crate::fit::Flavor::Garmin).unwrap().0).unwrap();
    assert!(a.session().attach_photo(&a.store, RIDE_ID).await.is_err());
    assert_eq!(*a.calls.lock().unwrap(), [UPLOAD, ACCOUNT, ACCOUNT, DETAIL]);
}
