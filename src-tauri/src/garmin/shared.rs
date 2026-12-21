//! Verified FIT associations and successful photos are the only photo-related history
//! data exchanged between installations. A synced association still needs live proof.
use super::{photo::image_id, positive, Basis, Destination, ImportStatus, Receipt, Store};
use crate::Res;
use serde_json::{json, Value};
use std::collections::HashMap;

/// A FIT result or another computer's settings edit may carry a stale copy of
/// consent. Compare the explicit choices separately, preferring disabled on ties.
pub(crate) fn preserve_image_choice(profile: &mut Value, other: &Value) {
    let choice = |g: &Value| {
        if g["imageNoticeSeen"] != true {
            return None;
        }
        let enabled = g["autoImage"].as_bool()?;
        Some((g["imageChoiceAt"].as_u64().unwrap_or_default(), !enabled))
    };
    let previous = &other["settings"]["garmin"];
    let current = &profile["settings"]["garmin"];
    if choice(previous) <= choice(current) || !profile["settings"].is_object() || !(current.is_null() || current.is_object()) {
        return;
    }
    let settings = &mut profile["settings"]["garmin"];
    for field in ["autoImage", "imageNoticeSeen", "imageChoiceAt"] {
        settings[field] = previous[field].clone();
    }
}

fn target(id: &str, upload: &Value) -> Option<Destination> {
    let v = &upload["verification"];
    let a = &v["association"];
    if v["status"] != "verified" || a["rideId"] != id || uuid::Uuid::try_parse(id).ok()?.to_string() != id {
        return None;
    }
    let account = positive(&a["accountId"])?;
    let activity = positive(&a["activityId"])?;
    let basis: Basis = serde_json::from_value(a["basis"].clone()).ok()?;
    let duplicate = upload["importStatus"] == "duplicate";
    let receipt = Receipt::Confirmed { activity, basis, duplicate };
    if receipt.status() == ImportStatus::Accepted && upload["renameActivityId"] != upload["activityId"] {
        return None;
    }
    receipt.consistent(upload).then_some(Destination { account, activity })
}

fn conflict_id(upload: &Value) -> Option<uuid::Uuid> {
    uuid::Uuid::try_parse(upload["verification"]["conflictId"].as_str()?).ok()
}

fn confirmed(id: &str, upload: &Value, status: &Value) -> Option<Value> {
    let Destination { account, activity } = target(id, upload)?;
    let image = status["imageId"].as_str().filter(|s| image_id(s))?;
    let at = status["at"].as_str()?;
    if status["status"] != "confirmed"
        || status["rideId"] != id
        || status["accountId"] != account
        || status["activityId"] != activity
        || at.len() != 20
        || !at.bytes().zip(b"0000-00-00T00:00:00Z").all(|(c, &pattern)| if pattern == b'0' { c.is_ascii_digit() } else { c == pattern })
        || crate::state::iso_from_unix(super::gmt_to_unix(at)?) != at
    {
        return None;
    }
    Some(json!({"status":"confirmed", "rideId":id, "accountId":account, "activityId":activity, "imageId":image,"at":at}))
}

fn upload_mut<'a>(doc: &'a mut Value, rider: &str, id: &str) -> Res<&'a mut Value> {
    let history = doc["profiles"].get_mut(rider).and_then(|p| p["history"].as_array_mut()).ok_or("Missing rider")?;
    let mut rows = history.iter_mut().filter(|r| r["rideId"] == id);
    let upload = &mut rows.next().ok_or("Missing ride")?["garmin"];
    if rows.next().is_some() {
        return Err("Ambiguous ride".into());
    }
    Ok(upload)
}

impl Store {
    /// Called only after publishing the local receipt. A photo can finish after a rider
    /// switch. Leave profile timestamps alone so this cannot overwrite newer settings.
    pub(crate) fn confirm_photo(&self, rider: &str, status: &Value) -> Res<()> {
        let id = status["rideId"].as_str().ok_or("Missing ride")?;
        self.update(|doc| {
            let upload = upload_mut(doc, rider, id)?;
            upload["photo"] = confirmed(id, upload, status).ok_or("Garmin activity changed")?;
            Ok(())
        })
    }
}

/// The history merge picks one whole row. A settings edit on the other computer
/// can win that tie even when it predates the FIT result.
pub(crate) fn preserve_uploads(profile: &mut Value, older: &Value, save: Option<&Store>) {
    if profile["id"] != older["id"] {
        return;
    }
    let Some(rider) = older["id"].as_str() else { return };
    let rows = older["history"].as_array().into_iter().flatten();
    let mut protected = HashMap::new();
    for row in rows {
        if let Some(id) = row["rideId"].as_str().filter(|id| {
            target(id, &row["garmin"]).is_some() || conflict_id(&row["garmin"]).is_some() || row["garmin"]["importStatus"].is_string()
        }) {
            protected.insert(id, row);
        }
    }
    let Some(history) = profile["history"].as_array_mut() else { return };
    for row in history.iter_mut() {
        let Some(id) = row["rideId"].as_str().map(str::to_owned) else { continue };
        let old = protected.remove(id.as_str()).filter(|old| row["file"] == old["file"] && row["at"] == old["at"]);
        let previous = old.map_or(&Value::Null, |row| &row["garmin"]);
        let current = &row["garmin"];
        // The UI stores just the error when a FIT request failed offline.
        if current.is_null() || current.as_object().is_some_and(|fields| fields.len() == 1 && current["error"].is_string()) {
            if old.is_some() {
                row["garmin"] = previous.clone();
            }
            continue;
        }
        // Keep a confirmed photo with its own destination. Even another FIT
        // import for a different account must never reopen that ride for upload.
        if confirmed(&id, previous, &previous["photo"]).is_some() {
            row["garmin"] = previous.clone();
            continue;
        }
        if save.is_none() && confirmed(&id, current, &current["photo"]).is_some() {
            continue;
        }
        // Only a recheck of this particular conflict can settle it. Neither
        // original profile carries its ID, regardless of modification time.
        let prior_conflict = conflict_id(previous);
        let conflict = conflict_id(current);
        let old_target = target(&id, previous);
        let new_target = target(&id, current);
        if prior_conflict.is_some() {
            let unresolved = old_target.is_none() && (save.is_some() || prior_conflict != conflict || new_target.is_none());
            let before_recheck = old_target == new_target && conflict.is_none();
            if unresolved || before_recheck {
                row["garmin"] = previous.clone();
                continue;
            }
        }
        if conflict.is_some() && new_target.is_none() {
            if prior_conflict == conflict || save.is_some() {
                row["garmin"] = previous.clone();
            }
            continue;
        }
        // A stale copy of this exact FIT result may predate an activity recheck.
        if old.is_some()
            && current["verification"]["association"].is_null()
            && current["importStatus"] == previous["importStatus"]
            && current["activityId"] == previous["activityId"]
            && current["at"] == previous["at"]
            && current["at"].is_string()
        {
            row["garmin"] = previous.clone();
            continue;
        }
        // A webview profile save cannot create new provenance. Check a changed
        // destination against the local native upload record before accepting it.
        if let Some(store) = save {
            let upload = &row["garmin"];
            if upload["verification"]["status"] == "verified"
                && (previous["verification"] != upload["verification"] || new_target.is_none())
            {
                let source = row["fitPath"].as_str().unwrap_or_default().into();
                let ride = super::Ride { store, profile: rider, id: &id, source, upload: upload.clone() };
                if new_target.is_none() || ride.local_target(None).is_none() {
                    row["garmin"]["verification"] = json!({"status":"unresolved"});
                }
            }
            if let Some(upload) = row["garmin"].as_object_mut() {
                upload.remove("photo");
            }
        } else if old_target.is_some() && current["verification"]["status"] == "verified" && new_target != old_target {
            row["garmin"]["verification"] = json!({"status":"unresolved","conflictId":uuid::Uuid::new_v4().to_string()});
            if let Some(upload) = row["garmin"].as_object_mut() {
                upload.remove("photo");
            }
        }
    }
    // A profile save may have been prepared before a sync added these rides.
    // History is append-only. Sync itself has already unioned both histories.
    if save.is_some() && !protected.is_empty() {
        history.extend(protected.into_values().cloned());
        history.sort_by(|a, b| b["at"].as_str().cmp(&a["at"].as_str()));
    }
}

impl super::Ride<'_> {
    /// FIT completion may outlive the UI profile object. Preserve the result in
    /// its own row without replacing newer proof or recreating a deleted rider.
    pub(super) fn save_upload(&self, result: &Value) -> Res<()> {
        self.store.update(|doc| {
            let current = Self::from_record(self.store, self.profile, self.id, doc)?;
            if current.source != self.source
                || current.upload != self.upload
                || current.synced_status().is_some()
                || conflict_id(&current.upload).is_some()
            {
                return Err("Garmin activity changed".into());
            }
            *upload_mut(doc, self.profile, self.id)? = result.clone();
            Ok(())
        })
    }

    pub(super) fn with_conflict(&self, mut verification: Value) -> Value {
        if let Some(conflict) = conflict_id(&self.upload) {
            verification["conflictId"] = json!(conflict.to_string());
        }
        verification
    }

    /// The profile can echo a public conflict ID. Only a native recheck can
    /// resolve that conflict locally, and only while the same upload is current.
    pub(super) fn resolve_conflict(&self, verification: Value) -> Res<Value> {
        let verification = self.with_conflict(verification);
        if verification["status"] == "verified" && verification["conflictId"].is_string() {
            self.store.update(|doc| {
                let upload = upload_mut(doc, self.profile, self.id)?;
                if *upload != self.upload {
                    return Err("Garmin activity changed".into());
                }
                upload["verification"] = verification.clone();
                Ok(())
            })?;
        }
        Ok(verification)
    }

    /// Never fall back to a shared result after a local upload was rejected or damaged.
    pub(super) fn no_local_upload(&self) -> bool {
        self.path().symlink_metadata().is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
    }

    pub(super) fn synced_target(&self) -> Option<Destination> {
        target(self.id, &self.upload)
    }

    pub(super) fn synced_status(&self) -> Option<Value> {
        confirmed(self.id, &self.upload, &self.upload["photo"])
    }

    /// The caller checks the live account, owner and activity ID for every upload.
    /// Without local FIT import evidence, also bind the remote ride to the recording.
    pub(super) async fn matches_detail(&self, store: &std::sync::Arc<Store>, detail: &Value) -> bool {
        if !self.no_local_upload() {
            return self.evidence().is_some();
        }
        let (store, rider, id, source) = (store.clone(), self.profile.to_owned(), self.id.to_owned(), self.source.clone());
        let Ok(Some((start, seconds))) =
            tokio::task::spawn_blocking(move || crate::activity_image::recorded_time(&store, &rider, &id, std::path::Path::new(&source)))
                .await
        else {
            return false;
        };
        let activity = &detail["activityTypeDTO"];
        let summary = &detail["summaryDTO"];
        let Some(gmt) = summary["startTimeGMT"].as_str() else { return false };
        let gmt = gmt.strip_suffix('Z').unwrap_or(gmt);
        let whole = match gmt.split_once('.') {
            Some((time, fraction)) if !fraction.is_empty() && fraction.bytes().all(|c| c == b'0') => time,
            Some(_) => return false,
            None => gmt,
        };
        whole == &crate::state::iso_from_unix(start)[..19]
            && summary["duration"].as_f64() == Some(f64::from(seconds))
            && matches!(
                (activity["typeKey"].as_str(), activity["typeId"].as_i64()),
                (Some("indoor_cycling"), Some(25)) | (Some("cycling"), Some(2))
            )
    }
}

// These fields belong to the local image namespace. Preserve unrelated additions
// from other versions, including names such as "photography".
fn local_image_field(name: &str) -> bool {
    ["image", "photo", "png", "summaryImage"].iter().any(|key| {
        name.strip_prefix(key).is_some_and(|tail| tail.is_empty() || tail.starts_with(['_', '-']) || tail.starts_with(char::is_uppercase))
    })
}

/// Apply the same projection to outgoing and incoming history. Local image paths
/// must disappear before *Path relocation, even from another app version.
pub(crate) fn sanitize(profile: &mut Value) {
    for row in profile["history"].as_array_mut().into_iter().flatten() {
        let Some(fields) = row.as_object_mut() else { continue };
        fields.retain(|name, _| !local_image_field(name));
        let id = row["rideId"].as_str().unwrap_or_default().to_owned();
        let Some(upload) = row.get_mut("garmin").filter(|v| v.is_object()) else { continue };
        let conflict = conflict_id(upload);
        let photo = confirmed(&id, upload, &upload["photo"]);
        let verification = target(&id, upload).map(|Destination { account, activity }| {
            let basis = &upload["verification"]["association"]["basis"];
            json!({"status":"verified","association":{"rideId":id,"accountId":account,"activityId":activity,"basis":basis}})
        });
        let activity = positive(&upload["activityId"]);
        let public_url = activity.map_or_else(
            || "https://connect.garmin.com/modern/activities".into(),
            |id| format!("https://connect.garmin.com/modern/activity/{id}"),
        );
        if let Some(fields) = upload.as_object_mut() {
            fields.retain(|name, value| !local_image_field(name) && (name != "url" || *value == public_url));
        }
        if upload.get("verification").is_some() {
            upload["verification"] = verification.unwrap_or_else(|| {
                let pending = upload["verification"]["status"] == "pending";
                json!({"status":if pending { "pending" } else { "unresolved" }})
            });
        }
        if let Some(conflict) = conflict {
            upload["verification"]["conflictId"] = json!(conflict.to_string());
        }
        if let Some(photo) = photo {
            upload["photo"] = photo;
        }
    }
}
