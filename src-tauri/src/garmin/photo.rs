//! An image POST cannot be replayed safely. Publish the uncertain outcome before sending,
//! replacing it with a receipt only when Garmin returns an identifiable image.
use super::{positive, verified, Destination, Receipt, Ride, Session, Store};
use crate::{activity_image, Res, StagedFile};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const PHOTO_LIMIT: usize = 10_000_000;

// The local photo path uniquely identifies this rider and recording. Hold the
// guard across both ownership checks and the POST, never the mutex itself.
static SENDING: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());

struct Sending {
    path: PathBuf,
    _lock: std::fs::File,
}

impl Sending {
    fn begin(path: PathBuf) -> Res<Option<Self>> {
        // The reservation itself is replaced on retry, so lock a stable neighbour
        // across application instances. The OS releases this lock after a crash.
        let name = path.with_extension("lock");
        if name.is_symlink() {
            return Err("Invalid photo lock".into());
        }
        let file = std::fs::File::options().create(true).truncate(false).write(true).open(name).map_err(|e| e.to_string())?;
        match file.try_lock() {
            Err(std::fs::TryLockError::WouldBlock) => return Ok(None),
            Err(e) => return Err(e.to_string()),
            Ok(()) => (),
        }
        SENDING.lock().expect("photo lock").insert(path.clone());
        Ok(Some(Self { path, _lock: file }))
    }
}

impl Drop for Sending {
    fn drop(&mut self) {
        SENDING.lock().expect("photo lock").remove(&self.path);
    }
}

impl Ride<'_> {
    fn photo_path(&self) -> Res<PathBuf> {
        Ok(self.store.checked_activities_dir(self.profile)?.join(format!("{}.photo.json", self.id)))
    }

    fn permitted(&self, doc: &Value, secret: &Value) -> Option<Destination> {
        let mode = &doc["profiles"][self.profile]["settings"]["garmin"]["mode"];
        if !(mode.is_null() || matches!(mode.as_str(), Some("auto" | "manual"))) || !secret["oauth1"]["token"].is_string() {
            return None;
        }
        // Existing logins may predate the account cache. A manual request
        // for a synced upload can fetch it before reserving a send.
        self.photo_target().filter(|target| {
            positive(&secret["profileId"]) == Some(target.account) || (secret["profileId"].is_null() && self.no_local_upload())
        })
    }

    fn photo_target(&self) -> Option<Destination> {
        // Sync may have changed the history path before a local FIT upload.
        let (source, checksums) = activity_image::recorded_fit(self.store, self.profile, self.id)?;
        if source != std::path::Path::new(&self.source) {
            return None;
        }
        if self.no_local_upload() {
            return self.synced_target();
        }
        self.local_target(Some(&checksums))
    }

    pub(super) fn local_target(&self, checksums: Option<&[[u8; 20]]>) -> Option<Destination> {
        let proof = self.evidence()?;
        if checksums.is_some_and(|fits| !fits.contains(&proof.checksum)) {
            return None;
        }
        let Receipt::Confirmed { activity, basis, .. } = proof.receipt else { return None };
        let expected = self.with_conflict(verified(self.id, proof.account, activity, basis));
        (proof.receipt.consistent(&self.upload) && self.upload["verification"] == expected)
            .then_some(Destination { account: proof.account, activity })
    }
}

#[derive(Clone, Copy)]
pub enum PhotoRequest<'a> {
    Manual,
    Automatic,
    Retry(Option<&'a str>),
}

pub struct PreparedPhoto<'a> {
    request: PhotoRequest<'a>,
    permission: Permission,
}

#[derive(PartialEq)]
struct Permission {
    revocation: Option<uuid::Uuid>,
    choice: Option<u64>,
}

impl<'a> PhotoRequest<'a> {
    /// Capture the decision before even a token refresh can yield control.
    pub fn prepare(self, store: &Store, rider: &str) -> Res<PreparedPhoto<'a>> {
        let permission = store.read(|doc| self.permission(doc, rider))??;
        Ok(PreparedPhoto { request: self, permission })
    }

    fn permission(self, doc: &Value, rider: &str) -> Res<Permission> {
        let settings = &doc["profiles"][rider]["settings"]["garmin"];
        let choice = if matches!(self, Self::Automatic) {
            if settings["imageNoticeSeen"] != true || settings["autoImage"] != true {
                return Err("Automatic photos not authorized".into());
            }
            Some(settings["imageChoiceAt"].as_u64().unwrap_or_default())
        } else {
            None
        };
        let revocation = doc["photoRevocations"][rider].as_str().and_then(|id| uuid::Uuid::try_parse(id).ok());
        Ok(Permission { revocation, choice })
    }
}

enum Outcome {
    Uploaded(String),
    Unknown(Option<String>),
    Retry(u64),
    Rejected(Failure),
}

#[derive(Clone, Copy, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
enum Failure {
    Failed,
    Login,
    Denied,
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Photo {
    rider_id: String,
    ride_id: String,
    account_id: i64,
    activity_id: i64,
    image_id: Option<String>,
    failure: Option<Failure>,
    candidate: Option<String>,
    review: Option<String>,
    at: String,
}

pub(super) fn image_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit()) && id.bytes().any(|c| c != b'0')
}

impl Photo {
    fn destination(&self) -> Destination {
        Destination { account: self.account_id, activity: self.activity_id }
    }

    fn status(&self) -> Value {
        if let Some(reason) = self.failure {
            return json!({"status": reason});
        }
        let status = if self.image_id.as_deref().is_some_and(image_id) { "confirmed" } else { "unknown" };
        json!({"status":status, "rideId":self.ride_id, "accountId":self.account_id, "activityId":self.activity_id, "imageId":self.image_id,"at":self.at})
    }

    fn reconcile(&mut self, detail: &Value) -> bool {
        let Some(id) = &self.candidate else { return false };
        if !detail["metadataDTO"]["activityImages"].as_array().is_some_and(|images| images.iter().any(|img| img["imageId"] == *id)) {
            return false;
        }
        self.image_id = self.candidate.take();
        self.failure = None;
        self.review = None;
        true
    }

    fn publish(&self, ride: &Ride<'_>) -> Res<Value> {
        let saved = self.stage(ride)?;
        ride.store.read(|doc| -> Res<()> {
            if doc["profiles"][ride.profile].is_null() || Self::load(ride)?.is_none() {
                return Err("Ride removed".into());
            }
            saved.publish()
        })??;
        let status = self.status();
        if self.image_id.is_some() {
            let _ = ride.store.confirm_photo(ride.profile, &status);
        }
        Ok(status)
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
            || photo.candidate.as_deref().is_some_and(|id| !image_id(id))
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
                let mut status = photo.status();
                if status["status"] == "confirmed" {
                    recovered.push(status.clone());
                } else if ride.permitted(doc, secret) != Some(photo.destination()) {
                    status["blocked"] = json!(true);
                } else if activity_image::local_size(store, &doc["profiles"][rider], rider, id).is_none() {
                    status["unavailable"] = json!(true);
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
    async fn activity_detail(&self, store: &Arc<Store>, ride: &Ride<'_>, Destination { account, activity }: Destination) -> Option<Value> {
        if self.account(store).await != Some(account) {
            return None;
        }
        let response = self
            .client
            .get(format!("{}/activity-service/activity/{activity}", self.base))
            .bearer_auth(self.token)
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .ok()?;
        if !response.status().is_success() {
            return None;
        }
        let detail = response.json::<Value>().await.ok()?;
        (positive(&detail["activityId"]) == Some(activity)
            && positive(&detail["userProfileId"]) == Some(account)
            && ride.matches_detail(store, &detail).await)
            .then_some(detail)
    }

    async fn inspect_photo(&self, store: &Arc<Store>, ride: &Ride<'_>, mut photo: Photo) -> Res<Value> {
        let id = ride.id;
        if photo.image_id.is_some() || photo.failure.is_some() {
            return Ok(photo.status());
        }
        let target = photo.destination();
        store.read_with_secret(&self.profile, "garmin", |doc, secret| {
            if secret["oauth2"]["accessToken"] != self.token || ride.permitted(doc, secret) != Some(target) {
                return Err("Unverified Garmin activity".into());
            }
            Ok(())
        })?;
        let detail = self.activity_detail(store, ride, target).await.ok_or("Cannot check Garmin photos")?;
        if photo.reconcile(&detail) {
            return photo.publish(ride);
        }
        // Keep readback available if the local image disappeared, but never offer a resend.
        if store.read(|doc| activity_image::local_size(store, &doc["profiles"][&self.profile], &self.profile, id))?.is_none() {
            let mut status = photo.status();
            status["unavailable"] = json!(true);
            return Ok(status);
        }
        // Give this check a single-use token. A stale dialog cannot confirm absence
        // for an unrelated attempt, even if a second response was lost too.
        photo.review = Some(uuid::Uuid::new_v4().to_string());
        let mut status = photo.publish(ride)?;
        status["review"] = json!(photo.review);
        Ok(status)
    }

    /// Reconcile confirmed results under the same lock for checks, sends and retries.
    pub async fn photo_action(&self, store: &Arc<Store>, id: &str, action: Option<PreparedPhoto<'_>>) -> Res<Value> {
        let ride = Ride::resolve(store, &self.profile, id)?;
        let Some(_sending) = Sending::begin(ride.photo_path()?)? else {
            return Ok(json!({"status":"sending"}));
        };
        if let Some(status) = ride.synced_status() {
            return Ok(status);
        }
        let mut previous = Photo::load(&ride)?;
        let Some(prepared) = action else {
            return self.inspect_photo(store, &ride, previous.ok_or("Unknown attempt")?).await;
        };
        let request = prepared.request;
        if let Some(photo) = &previous {
            let retry = match request {
                PhotoRequest::Retry(Some(token)) => photo.review.as_deref() == Some(token),
                PhotoRequest::Retry(None) => photo.failure.is_some(),
                _ => false,
            };
            if !retry || photo.image_id.is_some() {
                return Ok(photo.status());
            }
        } else if matches!(request, PhotoRequest::Retry(_)) {
            return Err("Unknown attempt".into());
        }
        let authorize = |doc: &Value, secret: &Value| -> Res<_> {
            if secret["oauth2"]["accessToken"] != self.token {
                return Err("Garmin sign-in changed".into());
            }
            let current = Ride::from_record(store, &self.profile, id, doc)?;
            if current.synced_status().is_some() {
                return Err("Photo already attached".into());
            }
            if request.permission(doc, &self.profile)? != prepared.permission
                || (matches!(request, PhotoRequest::Automatic) && current.no_local_upload())
            {
                return Err("Photo permission changed".into());
            }
            current.permitted(doc, secret).ok_or_else(|| "Unverified Garmin activity".into())
        };
        let target = store.read_with_secret(&self.profile, "garmin", authorize)?;
        let Destination { account, activity } = target;
        if previous.as_ref().is_some_and(|p| p.destination() != target) {
            return Err("Garmin activity changed".into());
        }
        let bytes = {
            let (store, profile, id) = (store.clone(), self.profile.clone(), id.to_owned());
            tokio::task::spawn_blocking(move || activity_image::read(&store, &profile, &id)).await.map_err(|_| "Image read interrupted")?
        };
        let Ok(bytes) = bytes else {
            // Batched lengths cannot detect a same-size damaged PNG. Preserve
            // an earlier outcome while suppressing another send.
            let mut status = previous.as_ref().map_or_else(|| json!({"status":"unavailable"}), Photo::status);
            status["unavailable"] = json!(true);
            return Ok(status);
        };
        if bytes.len() > PHOTO_LIMIT {
            return Ok(json!({"status":"oversize"}));
        }
        let detail = self.activity_detail(store, &ride, target).await.ok_or("Unverified Garmin activity")?;
        if let Some(photo) = &mut previous {
            if photo.reconcile(&detail) {
                return photo.publish(&ride);
            }
        }
        let mut photo = Photo {
            rider_id: self.profile.clone(),
            ride_id: id.into(),
            account_id: account,
            activity_id: activity,
            image_id: None,
            failure: None,
            // The first response can become visible during a retry or after restart.
            candidate: previous.as_mut().and_then(|p| p.candidate.take()),
            review: None,
            at: crate::state::now_iso(),
        };
        let staged = photo.stage(&ride)?;
        let authorized = |doc: &Value, secret: &Value| -> Res<bool> {
            Ok(authorize(doc, secret)? == target
                && positive(&secret["profileId"]) == Some(account)
                && activity_image::local_size(store, &doc["profiles"][&self.profile], &self.profile, id) == Some(bytes.len() as u64))
        };
        // Create the reservation without overwriting a competing application's record.
        store.read_with_secret(&self.profile, "garmin", |doc, secret| {
            if !authorized(doc, secret)? {
                return Err("Garmin activity changed".into());
            }
            if previous.is_some() {
                staged.publish()
            } else {
                std::fs::hard_link(&staged.tmp, ride.photo_path()?).map_err(|_| "Cannot reserve photo upload".into())
            }
        })?;
        // Keep the reservation through the entire job. A crash during a delay is
        // conservative too. Restart never resumes a POST.
        for delay in [2, 5, 0] {
            match self.post_photo(activity, bytes.clone()).await {
                Outcome::Uploaded(image) => photo.image_id = Some(image),
                Outcome::Unknown(None) => return Ok(photo.status()),
                Outcome::Unknown(candidate) => photo.candidate = candidate,
                Outcome::Rejected(reason) => photo.failure = Some(reason),
                Outcome::Retry(wait) if delay > 0 => {
                    tokio::time::sleep(Duration::from_secs(delay.max(wait))).await;
                    let permitted = || store.read_with_secret(&self.profile, "garmin", authorized) == Ok(true);
                    if permitted() {
                        if let Some(detail) = self.activity_detail(store, &ride, target).await {
                            if photo.reconcile(&detail) {
                                break;
                            }
                            if permitted() {
                                continue;
                            }
                        }
                    }
                    photo.failure = Some(Failure::Failed);
                }
                Outcome::Retry(_) => photo.failure = Some(Failure::Failed),
            }
            break;
        }
        photo.at = crate::state::now_iso();
        // The POST may have succeeded even if publication failed. Report the
        // durable reservation to the UI, exactly as reopening history would.
        photo.publish(&ride).or_else(|error| Photo::load(&ride)?.map(|p| p.status()).ok_or(error))
    }

    async fn post_photo(&self, activity: i64, bytes: Vec<u8>) -> Outcome {
        let file = reqwest::multipart::Part::bytes(bytes).file_name("workout.png").mime_str("image/png").expect("valid image type");
        let response = self
            .client
            .post(format!("{}/activity-service/activity/{activity}/image", self.base))
            .bearer_auth(self.token)
            .multipart(reqwest::multipart::Form::new().part("file", file))
            .send()
            .await;
        let response = match response {
            Ok(response) => response,
            Err(error) if error.is_connect() => return Outcome::Retry(0),
            Err(_) => return Outcome::Unknown(None),
        };
        match response.status().as_u16() {
            429 => {
                // Don't guess at non-numeric Retry-After values or keep long-lived jobs.
                let wait =
                    response.headers().get(reqwest::header::RETRY_AFTER).map_or(Some(0), |value| value.to_str().ok()?.parse::<u64>().ok());
                return wait.filter(|s| *s <= 300).map_or(Outcome::Rejected(Failure::Failed), Outcome::Retry);
            }
            401 => return Outcome::Rejected(Failure::Login),
            403 => return Outcome::Rejected(Failure::Denied),
            408 => return Outcome::Unknown(None),
            400..=499 => return Outcome::Rejected(Failure::Failed),
            200..=299 | 500..=599 => (),
            _ => return Outcome::Unknown(None),
        }
        let success = response.status().is_success();
        let Ok(result) = response.json::<Value>().await else { return Outcome::Unknown(None) };
        if result.get("activityId").is_some_and(|id| positive(id) != Some(activity)) {
            return Outcome::Unknown(None);
        }
        let candidate = result["imageId"].as_str().filter(|id| image_id(id)).map(str::to_owned);
        match candidate {
            Some(id) if success => Outcome::Uploaded(id),
            _ => Outcome::Unknown(candidate),
        }
    }
}
