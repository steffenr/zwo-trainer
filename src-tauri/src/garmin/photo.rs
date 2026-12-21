//! An image POST cannot be replayed safely. Publish the uncertain outcome before sending,
//! replacing it with a receipt only when Garmin returns an identifiable image.
use super::{positive, verified, Receipt, Ride, Session, Store};
use crate::{activity_image, Res, StagedFile};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

const PHOTO_LIMIT: usize = 10_000_000;

// The local photo path uniquely identifies this rider and recording. Hold the
// guard across both ownership checks and the POST, never the mutex itself.
static SENDING: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());

struct Sending(PathBuf);

impl Sending {
    fn begin(path: PathBuf) -> Option<Self> {
        SENDING.lock().expect("photo lock").insert(path.clone()).then(|| Self(path))
    }
}

impl Drop for Sending {
    fn drop(&mut self) {
        SENDING.lock().expect("photo lock").remove(&self.0);
    }
}

impl Ride<'_> {
    fn photo_path(&self) -> Res<PathBuf> {
        Ok(self.store.checked_activities_dir(self.profile)?.join(format!("{}.photo.json", self.id)))
    }

    fn permitted(&self, doc: &Value, secret: &Value) -> Option<(i64, i64)> {
        let mode = &doc["profiles"][self.profile]["settings"]["garmin"]["mode"];
        if !(mode.is_null() || matches!(mode.as_str(), Some("auto" | "manual"))) || !secret["oauth1"]["token"].is_string() {
            return None;
        }
        self.photo_target().filter(|(account, _)| positive(&secret["profileId"]) == Some(*account))
    }

    fn photo_target(&self) -> Option<(i64, i64)> {
        if self.no_local_upload() {
            return self.synced_target();
        }
        self.local_target()
    }

    pub(super) fn local_target(&self) -> Option<(i64, i64)> {
        let proof = self.evidence()?;
        let Receipt::Confirmed { activity, basis, .. } = proof.receipt else { return None };
        (proof.receipt.consistent(&self.upload) && self.upload["verification"] == verified(self.id, proof.account, activity, basis))
            .then_some((proof.account, activity))
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Photo {
    rider_id: String,
    ride_id: String,
    account_id: i64,
    activity_id: i64,
    image_id: Option<String>,
    at: String,
}

pub(super) fn image_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit()) && id.bytes().any(|c| c != b'0')
}

impl Photo {
    fn status(&self) -> Value {
        let status = if self.image_id.as_deref().is_some_and(image_id) { "confirmed" } else { "unknown" };
        json!({"status":status, "rideId":self.ride_id, "accountId":self.account_id, "activityId":self.activity_id, "imageId":self.image_id,"at":self.at})
    }

    fn stage(&self, ride: &Ride<'_>) -> Res<StagedFile> {
        StagedFile::new(&ride.photo_path()?, &serde_json::to_vec(self).map_err(|e| e.to_string())?)
    }

    fn load(ride: &Ride<'_>) -> Res<Option<Self>> {
        let path = ride.photo_path()?;
        match path.symlink_metadata() {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Ok(meta) if meta.is_file() && meta.len() <= 4096 => (),
            _ => return Err("Unreadable photo record".into()),
        }
        let photo: Self = serde_json::from_slice(&std::fs::read(path).map_err(|e| e.to_string())?).map_err(|_| "Invalid photo record")?;
        if photo.rider_id != ride.profile
            || photo.ride_id != ride.id
            || photo.activity_id <= 0
            || photo.account_id <= 0
            || photo.image_id.as_deref().is_some_and(|id| !image_id(id))
        {
            return Err("Invalid photo record".into());
        }
        Ok(Some(photo))
    }
}

pub fn photo_status(store: &Store, rider: &str, ids: &[String]) -> Res<HashMap<String, Value>> {
    if ids.len() > 50 {
        return Err("Too many rides".into());
    }
    let mut recovered = Vec::new();
    let statuses = store.read_with_secret(rider, "garmin", |doc, secret| {
        let status = |id: &String| {
            let ride = Ride::from_doc(store, rider, id, doc).ok()?;
            if let Some(status) = ride.synced_status() {
                return Some((id.clone(), status));
            }
            if SENDING.lock().expect("photo lock").contains(&ride.photo_path().ok()?) {
                return Some((id.clone(), json!({"status":"sending"})));
            }
            if let Some(photo) = Photo::load(&ride).ok()? {
                let status = photo.status();
                if status["status"] == "confirmed" {
                    recovered.push(status.clone());
                }
                return Some((id.clone(), status));
            }
            ride.permitted(doc, secret)?;
            let bytes = activity_image::local_size(store, &doc["profiles"][rider], rider, id)?;
            let status = if bytes > PHOTO_LIMIT as u64 { "oversize" } else { "ready" };
            (bytes > 0).then(|| (id.clone(), json!({"status":status})))
        };
        Ok(ids.iter().filter_map(status).collect())
    })?;
    // A restart can leave only the local receipt. Repair after releasing the read lock.
    for status in recovered {
        let _ = store.confirm_photo(rider, &status);
    }
    Ok(statuses)
}

impl Session<'_> {
    async fn owns_activity(&self, store: &Arc<Store>, ride: &Ride<'_>, account: i64, activity: i64) -> bool {
        if self.account(store).await != Some(account) {
            return false;
        }
        let Ok(response) = self
            .client
            .get(format!("{}/activity-service/activity/{activity}", self.base))
            .bearer_auth(self.token)
            .timeout(std::time::Duration::from_secs(8))
            .send()
            .await
        else {
            return false;
        };
        if !response.status().is_success() {
            return false;
        }
        let Ok(detail) = response.json::<Value>().await else { return false };
        positive(&detail["activityId"]) == Some(activity)
            && positive(&detail["userProfileId"]) == Some(account)
            && ride.matches_detail(store, &detail).await
    }

    pub async fn attach_photo(&self, store: &Arc<Store>, id: &str) -> Res<Value> {
        let ride = Ride::resolve(store, &self.profile, id)?;
        let Some(_sending) = Sending::begin(ride.photo_path()?) else {
            return Ok(json!({"status":"sending"}));
        };
        if let Some(status) = ride.synced_status() {
            return Ok(status);
        }
        if let Some(photo) = Photo::load(&ride)? {
            return Ok(photo.status());
        }
        let authorize = |doc: &Value, secret: &Value| -> Res<_> {
            if secret["oauth2"]["accessToken"] != self.token {
                return Err("Garmin sign-in changed".into());
            }
            let current = Ride::from_doc(store, &self.profile, id, doc)?;
            if current.synced_status().is_some() {
                return Err("Photo already attached".into());
            }
            current.permitted(doc, secret).ok_or_else(|| "Unverified Garmin activity".into())
        };
        let (account, activity) = store.read_with_secret(&self.profile, "garmin", authorize)?;
        let bytes = {
            let (store, profile, id) = (store.clone(), self.profile.clone(), id.to_owned());
            tokio::task::spawn_blocking(move || activity_image::read(&store, &profile, &id))
                .await
                .map_err(|_| "Image read interrupted")??
        };
        if bytes.len() > PHOTO_LIMIT {
            return Ok(json!({"status":"oversize"}));
        }
        if !self.owns_activity(store, &ride, account, activity).await {
            return Err("Unverified Garmin activity".into());
        }
        let mut photo = Photo {
            rider_id: self.profile.clone(),
            ride_id: id.into(),
            account_id: account,
            activity_id: activity,
            image_id: None,
            at: crate::state::now_iso(),
        };
        let staged = photo.stage(&ride)?;
        // Create the reservation without overwriting a competing application's record.
        store.read_with_secret(&self.profile, "garmin", |doc, secret| {
            if authorize(doc, secret)? != (account, activity)
                || activity_image::local_size(store, &doc["profiles"][&self.profile], &self.profile, id) != Some(bytes.len() as u64)
            {
                return Err("Garmin activity changed".into());
            }
            std::fs::hard_link(&staged.tmp, ride.photo_path()?).map_err(|_| "Cannot reserve photo upload".into())
        })?;
        drop(staged);
        if let Some(image) = self.post_photo(activity, bytes).await {
            photo.image_id = Some(image);
            photo.at = crate::state::now_iso();
            let saved = photo.stage(&ride)?;
            store.read(|doc| -> Res<()> {
                if doc["profiles"][&self.profile].is_null() || Photo::load(&ride)?.is_none() {
                    return Err("Ride removed".into());
                }
                saved.publish()
            })??;
            let _ = store.confirm_photo(&self.profile, &photo.status());
        }
        Ok(photo.status())
    }

    async fn post_photo(&self, activity: i64, bytes: Vec<u8>) -> Option<String> {
        let file = reqwest::multipart::Part::bytes(bytes).file_name("workout.png").mime_str("image/png").expect("valid image type");
        let response = self
            .client
            .post(format!("{}/activity-service/activity/{activity}/image", self.base))
            .bearer_auth(self.token)
            .multipart(reqwest::multipart::Form::new().part("file", file))
            .send()
            .await
            .ok()?;
        if !response.status().is_success() {
            return None;
        }
        let result = response.json::<Value>().await.ok()?;
        if result.get("activityId").is_some_and(|id| positive(id) != Some(activity)) {
            return None;
        }
        result["imageId"].as_str().filter(|id| image_id(id)).map(str::to_owned)
    }
}
