//! Verified FIT associations and successful photos are the only photo-related history
//! data exchanged between installations. A synced association still needs live proof.
use super::{photo::image_id, positive, Basis, ImportStatus, Receipt, Store};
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

fn target(id: &str, upload: &Value) -> Option<(i64, i64)> {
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
    receipt.consistent(upload).then_some((account, activity))
}

fn confirmed(id: &str, upload: &Value, status: &Value) -> Option<Value> {
    let (account, activity) = target(id, upload)?;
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

impl Store {
    /// Called only after publishing the local receipt. A photo can finish after a rider
    /// switch. Leave profile timestamps alone so this cannot overwrite newer settings.
    pub(crate) fn confirm_photo(&self, rider: &str, status: &Value) -> Res<()> {
        let id = status["rideId"].as_str().ok_or("Missing ride")?;
        self.update(|doc| {
            let history = doc["profiles"].get_mut(rider).and_then(|p| p["history"].as_array_mut()).ok_or("Missing rider")?;
            let mut rows = history.iter_mut().filter(|r| r["rideId"] == id);
            let upload = &mut rows.next().ok_or("Missing ride")?["garmin"];
            if rows.next().is_some() {
                return Err("Ambiguous ride".into());
            }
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
    let mut verified = HashMap::new();
    for row in rows {
        if let Some(id) = row["rideId"].as_str().filter(|id| target(id, &row["garmin"]).is_some()) {
            verified.insert(id, row);
        }
    }
    let Some(history) = profile["history"].as_array_mut() else { return };
    for row in history.iter_mut() {
        let Some(id) = row["rideId"].as_str().map(str::to_owned) else { continue };
        let old = verified.remove(id.as_str()).filter(|old| row["file"] == old["file"] && row["at"] == old["at"]);
        let previous = old.map_or(&Value::Null, |row| &row["garmin"]);
        if row["garmin"].is_null() {
            if old.is_some() {
                row["garmin"] = previous.clone();
            }
            continue;
        }
        // A stale copy of this exact FIT result may predate an activity recheck.
        let current = &row["garmin"];
        if current["verification"]["association"].is_null()
            && current["importStatus"] == previous["importStatus"]
            && current["activityId"] == previous["activityId"]
            && current["at"] == previous["at"]
            && confirmed(&id, previous, &previous["photo"]).is_some()
        {
            row["garmin"] = previous.clone();
            continue;
        }
        // A webview profile save cannot create new provenance. Check a changed
        // destination against the local native upload record before accepting it.
        if let Some(store) = save {
            let upload = &row["garmin"];
            if upload["verification"]["status"] == "verified"
                && (previous["verification"] != upload["verification"] || target(&id, upload).is_none())
            {
                let source = row["fitPath"].as_str().unwrap_or_default().into();
                let ride = super::Ride { store, profile: rider, id: &id, source, upload: upload.clone() };
                if target(&id, upload).is_none() || ride.local_target().is_none() {
                    row["garmin"]["verification"] = json!({"status":"unresolved"});
                }
            }
            if let Some(upload) = row["garmin"].as_object_mut() {
                upload.remove("photo");
            }
        } else if old.is_some()
            && row["garmin"]["verification"]["status"] == "verified"
            && target(&id, &row["garmin"]) != target(&id, previous)
        {
            row["garmin"]["verification"] = json!({"status":"unresolved"});
            if let Some(upload) = row["garmin"].as_object_mut() {
                upload.remove("photo");
            }
            continue;
        }
        if let Some(photo) = confirmed(&id, &row["garmin"], &previous["photo"]) {
            row["garmin"]["photo"] = photo;
        }
    }
    // A profile save may have been prepared before a sync added these rides.
    // History is append-only. Sync itself has already unioned both histories.
    if save.is_some() && !verified.is_empty() {
        history.extend(verified.into_values().cloned());
        history.sort_by(|a, b| b["at"].as_str().cmp(&a["at"].as_str()));
    }
}

impl super::Ride<'_> {
    /// Never fall back to a shared result after a local upload was rejected or damaged.
    pub(super) fn no_local_upload(&self) -> bool {
        self.path().symlink_metadata().is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
    }

    pub(super) fn synced_target(&self) -> Option<(i64, i64)> {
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

/// Apply the same projection to outgoing and incoming history. Local image paths
/// must disappear before *Path relocation, even from another app version.
pub(crate) fn sanitize(profile: &mut Value) {
    for row in profile["history"].as_array_mut().into_iter().flatten() {
        let Some(fields) = row.as_object_mut() else { continue };
        fields.retain(|name, _| !["image", "photo", "png", "summaryImage"].iter().any(|key| name.starts_with(key)));
        let Some(id) = row["rideId"].as_str().map(str::to_owned) else { continue };
        let Some(upload) = row.get_mut("garmin").filter(|v| v.is_object()) else { continue };
        let photo = confirmed(&id, upload, &upload["photo"]);
        let verification = target(&id, upload).map(|(account, activity)| {
            let basis = &upload["verification"]["association"]["basis"];
            json!({"status":"verified","association":{"rideId":id,"accountId":account,"activityId":activity,"basis":basis}})
        });
        if let Some(fields) = upload.as_object_mut() {
            fields.retain(|name, _| {
                matches!(
                    name.as_str(),
                    "activityId" | "renameActivityId" | "url" | "at" | "error" | "renamed" | "importStatus" | "verification"
                )
            });
        }
        if upload.get("verification").is_some() {
            upload["verification"] = verification.unwrap_or_else(|| {
                let pending = upload["verification"]["status"] == "pending";
                json!({"status":if pending { "pending" } else { "unresolved" }})
            });
        }
        if let Some(photo) = photo {
            upload["photo"] = photo;
        }
    }
}
