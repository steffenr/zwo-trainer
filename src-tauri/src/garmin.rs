//! Garmin Connect: sign-in and automatic FIT upload
//! (one-time login per rider, a session token stored only on this Mac, uploads afterwards).
//!
//! Flow (same as the Garmin Connect mobile app / the open-source `garth` client):
//!  1. The rider signs in on Garmin's own SSO page in a small app window (password, MFA and
//!     captcha are handled by Garmin; zwoTrainer never sees the password).
//!  2. The SSO page returns a one-time service ticket (`ST-…`).
//!  3. Ticket → OAuth1 token (long-lived, ~1 year) via `oauth-service/oauth/preauthorized`.
//!  4. OAuth1 → OAuth2 bearer (short-lived) via `oauth-service/oauth/exchange/user/2.0`;
//!     re-exchanged automatically when it expires.
//!  5. Upload: `upload-service/upload` (multipart FIT).

mod photo;
pub(crate) mod shared;
pub use photo::{photo_status, PhotoRequest};

use crate::state::Store;
use base64::Engine;
use hmac::{Hmac, KeyInit, Mac};
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use std::path::Path;
use std::time::Duration;

pub const SSO_EMBED: &str = "https://sso.garmin.com/sso/embed";
const CONNECT_API: &str = "https://connectapi.garmin.com";
const CONSUMER_URL: &str = "https://thegarth.s3.amazonaws.com/oauth_consumer.json";
const USER_AGENT: &str = "com.garmin.android.apps.connectmobile";

/// Garmin's SSO sign-in page in "embed widget" mode (what the mobile app uses).
pub fn signin_url() -> String {
    let q = [
        ("id", "gauth-widget"),
        ("embedWidget", "true"),
        ("gauthHost", SSO_EMBED),
        ("service", SSO_EMBED),
        ("source", SSO_EMBED),
        ("redirectAfterAccountLoginUrl", SSO_EMBED),
        ("redirectAfterAccountCreationUrl", SSO_EMBED),
    ];
    format!("https://sso.garmin.com/sso/signin?{}", q.iter().map(|(k, v)| format!("{k}={}", enc(v))).collect::<Vec<_>>().join("&"))
}

/// Injected into the sign-in window: once Garmin shows the success page, hand the service
/// ticket to the app by navigating to a sentinel URL that the window intercepts.
pub const TICKET_SCRIPT: &str = r#"
(function () {
  function grab() {
    var html = document.documentElement ? document.documentElement.innerHTML : '';
    var m = html.match(/ticket=(ST-[A-Za-z0-9\-._~]+)/) || String(location.href).match(/ticket=(ST-[A-Za-z0-9\-._~]+)/);
    if (m) { location.href = 'https://zwotrainer.invalid/garmin-ticket?ticket=' + encodeURIComponent(m[1]); return true; }
    return false;
  }
  if (!grab()) {
    document.addEventListener('DOMContentLoaded', grab);
    var n = 0, t = setInterval(function () { if (grab() || ++n > 40) clearInterval(t); }, 500);
  }
})();
"#;

/// Extract a service ticket from a URL the sign-in window navigates to.
pub fn ticket_from_url(url: &str) -> Option<String> {
    let i = url.find("ticket=ST-")?;
    let t: String = url[i + 7..].chars().take_while(|c| c.is_ascii_alphanumeric() || "-._~%".contains(*c)).collect();
    Some(dec(&t))
}

// ---------------------------------------------------------------- OAuth1 (RFC 5849, HMAC-SHA1)

pub fn enc(s: &str) -> String {
    percent_encoding::utf8_percent_encode(s, &RFC3986).to_string()
}
fn dec(s: &str) -> String {
    percent_encoding::percent_decode_str(s).decode_utf8_lossy().into_owned()
}
const RFC3986: percent_encoding::AsciiSet = percent_encoding::NON_ALPHANUMERIC.remove(b'-').remove(b'.').remove(b'_').remove(b'~');

/// Build an OAuth1 `Authorization` header. `params` = query + form-body parameters of the request.
pub fn oauth1_header(
    method: &str,
    url: &str,
    params: &[(String, String)],
    consumer: (&str, &str),
    token: Option<(&str, &str)>,
    nonce: &str,
    timestamp: i64,
) -> String {
    let mut oauth: Vec<(String, String)> = vec![
        ("oauth_consumer_key".into(), consumer.0.into()),
        ("oauth_nonce".into(), nonce.into()),
        ("oauth_signature_method".into(), "HMAC-SHA1".into()),
        ("oauth_timestamp".into(), timestamp.to_string()),
        ("oauth_version".into(), "1.0".into()),
    ];
    if let Some((t, _)) = token {
        oauth.push(("oauth_token".into(), t.into()));
    }
    let mut all: Vec<(String, String)> = oauth.iter().chain(params.iter()).map(|(k, v)| (enc(k), enc(v))).collect();
    all.sort();
    let param_str = all.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&");
    let base = format!("{}&{}&{}", method.to_uppercase(), enc(url), enc(&param_str));
    let key = format!("{}&{}", enc(consumer.1), enc(token.map_or("", |t| t.1)));
    let mut mac = Hmac::<Sha1>::new_from_slice(key.as_bytes()).expect("hmac key");
    mac.update(base.as_bytes());
    let sig = base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes());
    oauth.push(("oauth_signature".into(), sig));
    format!("OAuth {}", oauth.iter().map(|(k, v)| format!("{}=\"{}\"", enc(k), enc(v))).collect::<Vec<_>>().join(", "))
}

fn nonce() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

fn http() -> reqwest::Client {
    reqwest::Client::builder().timeout(Duration::from_secs(60)).user_agent(USER_AGENT).build().expect("http client")
}

/// The consumer pair kept in the rider's Garmin record, if any.
fn cached_consumer(rec: &Value) -> Option<(String, String)> {
    Some((rec["consumer"]["key"].as_str()?.to_string(), rec["consumer"]["secret"].as_str()?.to_string()))
}

/// The OAuth consumer pair for Garmin's token exchange. Downloaded (CONSUMER_URL) only when the
/// record has none, i.e. once per sign-in, then kept in it (`secrets.json`, never synced), so
/// a token refresh needs no download. A sign-in starts from an empty record and fetches it anew.
async fn consumer(rec: &mut Value) -> Result<(String, String), String> {
    if let Some(c) = cached_consumer(rec) {
        return Ok(c);
    }
    let v: Value = http().get(CONSUMER_URL).send().await.map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    let key = v["consumer_key"].as_str().ok_or("Garmin consumer key unavailable")?.to_string();
    let secret = v["consumer_secret"].as_str().ok_or("Garmin consumer key unavailable")?.to_string();
    rec["consumer"] = json!({ "key": key, "secret": secret });
    Ok((key, secret))
}

fn parse_form(s: &str) -> Vec<(String, String)> {
    s.split('&').filter_map(|p| p.split_once('=')).map(|(k, v)| (dec(k), dec(v))).collect()
}

/// Ticket → OAuth1 → OAuth2. Returns the secret record stored for the rider.
pub async fn login_with_ticket(ticket: &str, now: i64) -> Result<Value, String> {
    let mut rec = json!({});
    let (ck, cs) = consumer(&mut rec).await?;
    let url = format!("{CONNECT_API}/oauth-service/oauth/preauthorized");
    let q = vec![
        ("ticket".to_string(), ticket.to_string()),
        ("login-url".to_string(), SSO_EMBED.to_string()),
        ("accepts-mfa-tokens".to_string(), "true".to_string()),
    ];
    let auth = oauth1_header("GET", &url, &q, (&ck, &cs), None, &nonce(), now);
    let r = http().get(&url).query(&q).header("Authorization", auth).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() {
        return Err(format!("Garmin sign-in failed ({})", r.status()));
    }
    let body = r.text().await.map_err(|e| e.to_string())?;
    let f = parse_form(&body);
    let get = |k: &str| f.iter().find(|(a, _)| a == k).map(|(_, v)| v.clone());
    let token = get("oauth_token").ok_or("Garmin did not return a token")?;
    let secret = get("oauth_token_secret").ok_or("Garmin did not return a token")?;
    rec["oauth1"] = json!({ "token": token, "secret": secret, "mfaToken": get("mfa_token") });
    refresh_oauth2(&mut rec, now).await?;
    // who is signed in (best effort)
    if let Ok(profile) = social_profile(&rec).await {
        rec["displayName"] = json!(profile["fullName"].as_str().or(profile["displayName"].as_str()).unwrap_or("Garmin user"));
        rec["profileId"] = json!(positive(&profile["profileId"]));
    }
    Ok(rec)
}

/// OAuth1 → fresh OAuth2 bearer (mutates `rec`).
pub async fn refresh_oauth2(rec: &mut Value, now: i64) -> Result<(), String> {
    let (ck, cs) = consumer(rec).await?;
    let t = rec["oauth1"]["token"].as_str().ok_or("Garmin is not connected")?.to_string();
    let ts = rec["oauth1"]["secret"].as_str().ok_or("Garmin is not connected")?.to_string();
    let url = format!("{CONNECT_API}/oauth-service/oauth/exchange/user/2.0");
    let mut body: Vec<(String, String)> = vec![];
    if let Some(m) = rec["oauth1"]["mfaToken"].as_str() {
        body.push(("mfa_token".into(), m.into()));
    }
    let auth = oauth1_header("POST", &url, &body, (&ck, &cs), Some((&t, &ts)), &nonce(), now);
    let r = http().post(&url).header("Authorization", auth).form(&body).send().await.map_err(|e| e.to_string())?;
    if r.status().as_u16() == 401 {
        return Err("Garmin session expired — please sign in to Garmin again".into());
    }
    if !r.status().is_success() {
        return Err(format!("Garmin token exchange failed ({})", r.status()));
    }
    let o: Value = r.json().await.map_err(|e| e.to_string())?;
    let access = o["access_token"].as_str().ok_or("Garmin did not return an access token")?;
    rec["oauth2"] = json!({
        "accessToken": access,
        "expiresAt": now + o["expires_in"].as_i64().unwrap_or(3600),
    });
    Ok(())
}

/// Valid bearer token, re-exchanged when it expires within 5 minutes.
pub async fn bearer(rec: &mut Value, now: i64) -> Result<String, String> {
    if rec["oauth2"]["expiresAt"].as_i64().unwrap_or(0) - 300 <= now {
        refresh_oauth2(rec, now).await?;
    }
    rec["oauth2"]["accessToken"].as_str().map(str::to_string).ok_or_else(|| "Garmin is not connected".into())
}

async fn social_profile(rec: &Value) -> Result<Value, String> {
    let tok = rec["oauth2"]["accessToken"].as_str().ok_or("no token")?;
    let v: Value = http()
        .get(format!("{CONNECT_API}/userprofile-service/socialProfile"))
        .bearer_auth(tok)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    Ok(v)
}

/// Keep all requests for one upload on the same bearer and rider.
pub struct Session<'a> {
    base: &'a str,
    token: &'a str,
    profile: String,
    client: reqwest::Client,
}

#[derive(Clone, Copy, PartialEq)]
struct Destination {
    account: i64,
    activity: i64,
}

fn positive(v: &Value) -> Option<i64> {
    v.as_i64().filter(|id| (1..=9_007_199_254_740_991).contains(id))
}

#[derive(Clone, Copy, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum ImportStatus {
    Direct,
    Accepted,
    Duplicate,
}

struct Import {
    status: ImportStatus,
    activity: Option<i64>,
    owner: Option<i64>,
}

#[derive(Clone, Copy, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum Basis {
    Direct,
    Exact,
}

#[derive(Clone, Copy, serde::Serialize, serde::Deserialize)]
enum Receipt {
    Pending { start: i64, seconds: u32 },
    Confirmed { activity: i64, basis: Basis, duplicate: bool },
}

impl Receipt {
    fn status(self) -> ImportStatus {
        match self {
            Self::Confirmed { duplicate: true, .. } => ImportStatus::Duplicate,
            Self::Confirmed { basis: Basis::Direct, .. } => ImportStatus::Direct,
            _ => ImportStatus::Accepted,
        }
    }

    fn consistent(self, upload: &Value) -> bool {
        if upload.is_null() {
            return true; // Local receipt survived a restart before the UI saved the result.
        }
        let status = self.status();
        if serde_json::from_value::<ImportStatus>(upload["importStatus"].clone()).ok() != Some(status) {
            return false;
        }
        // An accepted import can have an unrelated approximate rename target.
        match self {
            Self::Confirmed { activity, .. } if status != ImportStatus::Accepted => {
                positive(&upload["activityId"]) == Some(activity) && upload["renameActivityId"].is_null()
            }
            _ => true,
        }
    }
}

fn verified(ride: &str, account: i64, activity: i64, basis: Basis) -> Value {
    json!({"status":"verified","association":{"rideId": ride,"accountId":account,"activityId":activity,"basis":basis}})
}

/// A history row (including a synced one) is not evidence that zwoTrainer uploaded a FIT.
/// Keep the original result beside the FIT, out of profile saves and FIT-only sync.
#[derive(serde::Serialize, serde::Deserialize)]
struct Evidence {
    profile: String,
    ride: String,
    source: String,
    account: i64,
    checksum: [u8; 20],
    receipt: Receipt,
}

struct Ride<'a> {
    store: &'a Store,
    profile: &'a str,
    id: &'a str,
    source: String,
    upload: Value,
}

impl<'a> Ride<'a> {
    fn resolve(store: &'a Store, profile: &'a str, id: &'a str) -> Result<Self, String> {
        store.read(|doc| Self::from_doc(store, profile, id, doc))?
    }

    fn from_doc(store: &'a Store, profile: &'a str, id: &'a str, doc: &Value) -> Result<Self, String> {
        if doc["activeProfile"] != profile {
            return Err("Unknown ride".into());
        }
        Self::from_record(store, profile, id, doc)
    }

    // Only after a job has been authorized for the then-active rider.
    fn from_record(store: &'a Store, profile: &'a str, id: &'a str, doc: &Value) -> Result<Self, String> {
        if !uuid::Uuid::try_parse(id).is_ok_and(|uuid| uuid.to_string() == id) || !crate::state::is_profile_id(profile) {
            return Err("Invalid ride".into());
        }
        let history = doc["profiles"][profile]["history"].as_array().ok_or("Unknown ride")?;
        let mut rows = history.iter().filter(|h| h["rideId"] == id);
        let row = rows.next().ok_or("Unknown ride")?;
        let source = row["fitPath"].as_str().ok_or("Unknown ride")?.to_owned();
        if rows.next().is_some() {
            return Err("Ambiguous ride".into());
        }
        let upload = row["garmin"].clone();
        Ok(Self { store, profile, id, source, upload })
    }

    fn path(&self) -> std::path::PathBuf {
        self.store.activities_dir(self.profile).join(format!("{}.garmin.json", self.id))
    }

    fn evidence(&self) -> Option<Evidence> {
        let path = self.path();
        if path.parent()?.is_symlink() {
            return None;
        }
        let meta = path.symlink_metadata().ok()?;
        if !meta.is_file() || meta.len() > 16384 {
            return None;
        }
        let proof: Evidence = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
        if proof.profile != self.profile
            || proof.ride != self.id
            || proof.source != Path::new(&self.source).file_name()?.to_str()?
            || proof.account <= 0
        {
            return None;
        }
        match proof.receipt {
            Receipt::Confirmed { activity, .. } if activity > 0 => Some(proof),
            Receipt::Pending { start, seconds } if (0..=u32::MAX as i64 + 631_065_600).contains(&start) && seconds > 0 => Some(proof),
            _ => None,
        }
    }

    /// An unavailable profile can be retried. A contradictory owner or ambiguous response
    /// invalidates any older receipt, even if the latest activity ID happens to match.
    fn record(&self, import: &Import, signed_in: Option<i64>, timing: Option<(i64, u32)>, checksum: [u8; 20]) -> Option<Evidence> {
        let proof = import.owner.filter(|&account| signed_in.is_none_or(|id| id == account)).and_then(|account| {
            let receipt = match import.status {
                ImportStatus::Direct => Receipt::Confirmed { activity: import.activity?, basis: Basis::Direct, duplicate: false },
                ImportStatus::Accepted => {
                    let (start, seconds) = timing?;
                    Receipt::Pending { start, seconds }
                }
                ImportStatus::Duplicate => {
                    let prior = self.evidence()?;
                    let Receipt::Confirmed { activity, basis, .. } = prior.receipt else { return None };
                    if prior.account != account || prior.checksum != checksum || Some(activity) != import.activity {
                        return None;
                    }
                    Receipt::Confirmed { activity, basis, duplicate: true }
                }
            };
            Some(Evidence {
                profile: self.profile.into(),
                ride: self.id.into(),
                source: Path::new(&self.source).file_name()?.to_str()?.into(),
                account,
                checksum,
                receipt,
            })
        });
        if self.save(proof.as_ref()) {
            proof
        } else {
            None
        }
    }

    fn save(&self, evidence: Option<&Evidence>) -> bool {
        let path = self.path();
        let Ok(bytes) = serde_json::to_vec(&evidence) else {
            return false;
        };
        // Serialize writes with profile deletion. Never create an activities folder on late completion.
        self.store
            .read(|doc| {
                !doc["profiles"][self.profile].is_null()
                    && self.store.checked_activities_dir(self.profile).is_ok()
                    && crate::write_bytes(&path, &bytes).is_ok()
            })
            .unwrap_or(false)
    }
}

impl Evidence {
    fn verify(&mut self, ride: &Ride<'_>, activities: Option<&[Value]>) -> Value {
        let unresolved = json!({"status":"unresolved"});
        let (start, seconds) = match self.receipt {
            Receipt::Confirmed { activity, basis, .. } => return verified(ride.id, self.account, activity, basis),
            Receipt::Pending { start, seconds } => (start, seconds),
        };
        let Some(rows) = activities else { return unresolved };
        // A truncated page cannot establish uniqueness.
        if rows.len() >= 100 {
            return unresolved;
        }
        let utc = crate::state::iso_from_unix(start);
        let gmt = utc[..19].replace('T', " ");
        let mut matches = rows.iter().filter(|row| {
            row["startTimeGMT"] == gmt
                && row["ownerId"] == self.account
                && row["duration"].as_f64() == Some(f64::from(seconds))
                && matches!(
                    (row["activityType"]["typeKey"].as_str(), row["activityType"]["typeId"].as_i64()),
                    (Some("indoor_cycling"), Some(25)) | (Some("cycling"), Some(2))
                )
        });
        let Some(row) = matches.next() else {
            return json!({"status":"pending"});
        };
        let Some(id) = positive(&row["activityId"]) else {
            return unresolved;
        };
        if matches.next().is_some() || row.get("beginTimestamp").is_some_and(|t| t != start * 1000) {
            return unresolved;
        }
        self.receipt = Receipt::Confirmed { activity: id, basis: Basis::Exact, duplicate: false };
        if !ride.save(Some(self)) {
            return unresolved;
        }
        verified(ride.id, self.account, id, Basis::Exact)
    }
}

impl<'a> Session<'a> {
    pub fn new(token: &'a str, profile: String) -> Self {
        Self { base: CONNECT_API, token, profile, client: http() }
    }

    /// Keep the strict no-replay policy on photo requests and their ownership lookups.
    pub fn for_photos(token: &'a str, profile: String) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(60))
            .user_agent(USER_AGENT)
            .retry(reqwest::retry::never())
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("http client");
        Self { base: CONNECT_API, token, profile, client }
    }

    async fn account(&self, store: &Store) -> Option<i64> {
        let response = self
            .client
            .get(format!("{}/userprofile-service/socialProfile", self.base))
            .bearer_auth(self.token)
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .ok()?;
        if !response.status().is_success() {
            return None;
        }
        let profile: Value = response.json().await.ok()?;
        let id = positive(&profile["profileId"])?;
        // Existing sessions predate account caching. Associate the identity with this login
        // so opening history needs no network. A send still checks the live account.
        let current = store.secret(&self.profile, "garmin");
        if current["oauth2"]["accessToken"] == self.token && current["profileId"] != id {
            let _ = store.update_secrets(|data| {
                let rec = &mut data["profiles"][&self.profile]["garmin"];
                if *rec != current {
                    return Err("Garmin sign-in changed".into());
                }
                rec["profileId"] = json!(id);
                Ok(())
            });
        }
        Some(id)
    }

    pub async fn upload(
        &self,
        store: &Store,
        ride_id: Option<&str>,
        source: &str,
        name: &str,
        description: &str,
        start: Option<i64>,
    ) -> Result<Value, String> {
        let dir = store.activities_dir(&self.profile);
        // The folder itself may be a link (see save_fit). The files in it may not.
        if Path::new(source).is_symlink() {
            return Err("Invalid ride file".into());
        }
        let src = crate::in_activities(&dir, Path::new(source))?;
        let twin = src.with_extension("garmin.fit");
        if twin.is_symlink() {
            return Err("Invalid Garmin file".into());
        }
        let file = if twin.exists() { crate::in_activities(&dir, &twin)? } else { src };
        let path = file.as_path();
        let ride = ride_id.map(|id| Ride::resolve(store, &self.profile, id)).transpose()?;
        if ride.as_ref().is_some_and(|r| r.source != source) || store.active_id() != self.profile {
            return Err("Unknown ride".into());
        }
        let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
        let timing = crate::fit::recorded_time(&bytes);
        let checksum = Sha1::digest(&bytes).into();
        let import = self.post_fit(path, bytes).await?;
        let account = if ride.is_some() { self.account(store).await } else { None };
        let mut activity = import.activity;
        let mut proof = ride.as_ref().and_then(|ride| ride.record(&import, account, timing, checksum));
        let mut rows = None;
        if activity.is_none() && (start.is_some() && !name.is_empty() || proof.is_some()) {
            for attempt in 0..6 {
                if attempt > 0 {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                }
                rows = self.search(timing).await;
                if let Some(list) = &rows {
                    activity = list
                        .iter()
                        .find(|row| {
                            row["startTimeGMT"]
                                .as_str()
                                .and_then(gmt_to_unix)
                                .is_some_and(|time| start.is_some_and(|s| s.abs_diff(time) <= 180))
                        })
                        .and_then(|row| positive(&row["activityId"]));
                    if activity.is_some() || name.is_empty() || start.is_none() {
                        break;
                    }
                }
            }
        }
        let verification = match (ride.as_ref(), proof.as_mut()) {
            (Some(ride), Some(proof)) if Some(proof.account) == account => proof.verify(ride, rows.as_deref()),
            (Some(_), _) => json!({"status":"unresolved"}),
            _ => Value::Null,
        };
        let rename_id = if import.activity.is_none() { activity } else { None };
        let renamed =
            if let Some(id) = activity.filter(|_| !name.is_empty()) { self.rename(id, name, description).await.is_ok() } else { false };
        let url = activity.map_or_else(
            || "https://connect.garmin.com/modern/activities".into(),
            |i| format!("https://connect.garmin.com/modern/activity/{i}"),
        );
        let result = json!({
            "at": crate::state::now_iso(), "activityId": activity, "url": url, "renamed": renamed, "renameActivityId": rename_id,
            "importStatus": import.status, "verification": verification,
        });
        if let Some(ride) = ride {
            // A failed profile write must not imply that Garmin rejected the FIT.
            // The caller can still display and save the original response.
            let _ = ride.save_upload(&result);
        }
        Ok(result)
    }

    async fn post_fit(&self, path: &Path, bytes: Vec<u8>) -> Result<Import, String> {
        let filename = path.file_name().and_then(|s| s.to_str()).unwrap_or("ride.fit").replace(".garmin.fit", ".fit");
        let form = reqwest::multipart::Form::new().part(
            "file",
            reqwest::multipart::Part::bytes(bytes)
                .file_name(filename)
                .mime_str("application/octet-stream")
                .expect("a fixed MIME type is valid"),
        );
        let r = self
            .client
            .post(format!("{}/upload-service/upload", self.base))
            .bearer_auth(self.token)
            .header("NK", "NT")
            .multipart(form)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let status = r.status().as_u16();
        let v: Value = r.json().await.unwrap_or(Value::Null);
        let res = &v["detailedImportResult"];

        let id = positive(&res["successes"][0]["internalId"]);
        let failure = res["failures"][0]["messages"][0]["content"].as_str().unwrap_or_default();
        let (kind, activity, successes, failures) = match status {
            409 => (ImportStatus::Duplicate, positive(&res["failures"][0]["internalId"]), 0, 1),
            200..=202 if id.is_some() => (ImportStatus::Direct, id, 1, 0),
            200..=202 if failure.to_lowercase().contains("duplicate") || res["failures"][0]["messages"][0]["code"] == 202 => {
                (ImportStatus::Duplicate, positive(&res["failures"][0]["internalId"]), 0, 1)
            }
            200..=202 if !failure.is_empty() => return Err(format!("Garmin: {failure}")),
            200..=202 => (ImportStatus::Accepted, None, 0, 0),
            401 | 403 => return Err("Garmin session expired — please sign in to Garmin again".into()),
            s => return Err(format!("Garmin upload failed ({s}) {failure}")),
        };
        // Preserve the FIT result and link even when there is no unique owner evidence.
        let owner = positive(&res["owner"]).filter(|_| {
            res["successes"].as_array().is_some_and(|s| s.len() == successes)
                && res["failures"].as_array().is_some_and(|f| f.len() == failures)
        });
        Ok(Import { status: kind, activity, owner })
    }

    /// Give an uploaded activity the workout's name (and a short description). Garmin derives
    /// the title from the location/sport ("Indoor Cycling") because FIT has no title field, so
    /// zwoTrainer sets it afterwards — the same call the Garmin Connect app makes when you rename.
    async fn rename(&self, id: i64, name: &str, description: &str) -> Result<(), String> {
        let mut body = json!({ "activityId": id, "activityName": name });
        if !description.is_empty() {
            body["description"] = json!(description);
        }
        let r = self
            .client
            .put(format!("{}/activity-service/activity/{id}", self.base))
            .bearer_auth(self.token)
            .header("NK", "NT")
            .json(&body)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        match r.status().as_u16() {
            200..=299 => Ok(()),
            s => Err(format!("Garmin rename failed ({s})")),
        }
    }

    /// Recover a local upload even after a restart. No FIT, rename, or photo can be sent here.
    pub async fn check_activity(&self, store: &Store, ride_id: &str) -> Result<Value, String> {
        let ride = Ride::resolve(store, &self.profile, ride_id)?;
        let Some(mut evidence) = ride.evidence() else {
            return Ok(json!({"status":"unresolved"}));
        };
        if !evidence.receipt.consistent(&ride.upload) || self.account(store).await != Some(evidence.account) {
            return Ok(json!({"status":"unresolved"}));
        }
        let rows = match evidence.receipt {
            Receipt::Pending { start, seconds } => self.search(Some((start, seconds))).await,
            Receipt::Confirmed { .. } => None,
        };
        ride.resolve_conflict(evidence.verify(&ride, rows.as_deref()))
    }

    /// The date filters use local days. Include both neighbours of the FIT's UTC date.
    async fn search(&self, timing: Option<(i64, u32)>) -> Option<Vec<Value>> {
        let query = if let Some((start, _)) = timing {
            let date = |t| crate::state::iso_from_unix(t)[..10].to_string();
            format!("start=0&limit=100&startDate={}&endDate={}", date(start - 86400), date(start + 86400))
        } else {
            "start=0&limit=10".to_string()
        };
        self.client
            .get(format!("{}/activitylist-service/activities/search/activities?{query}", self.base))
            .bearer_auth(self.token)
            .header("NK", "NT")
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .ok()?
            .error_for_status()
            .ok()?
            .json()
            .await
            .ok()
    }
}

/// "2026-10-18 06:19:00" (UTC) → unix seconds.
pub fn gmt_to_unix(s: &str) -> Option<i64> {
    let (d, t) = s.trim().split_once([' ', 'T'])?;
    let mut dp = d.split('-').map(str::parse::<i64>);
    let (y, m, day) = (dp.next()?.ok()?, dp.next()?.ok()?, dp.next()?.ok()?);
    let mut tp = t.trim_end_matches('Z').split(':').map(|x| x.split('.').next().unwrap_or("0").parse::<i64>());
    let (hh, mm, ss) = (tp.next()?.ok()?, tp.next()?.ok()?, tp.next().and_then(std::result::Result::ok).unwrap_or(0));
    // days from civil (Howard Hinnant)
    let (y2, m2) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * m2 + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some((era * 146_097 + doe - 719_468) * 86_400 + hh * 3600 + mm * 60 + ss)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// RFC 5849 / Twitter developer docs reference example for HMAC-SHA1 signing.
    /// The sample keys live in tests/fixtures/oauth1_reference.json, not in the source, and the
    /// signed header is never printed (it carries the consumer key and token).
    #[test]
    fn oauth1_signature_matches_reference() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/oauth1_reference.json");
        let v: Value = serde_json::from_str(&std::fs::read_to_string(path).expect("fixture")).expect("fixture json");
        let s = |k: &str| v[k].as_str().expect(k).to_string();
        let params: Vec<(String, String)> = v["params"]
            .as_array()
            .expect("params")
            .iter()
            .map(|p| (p[0].as_str().unwrap().to_string(), p[1].as_str().unwrap().to_string()))
            .collect();
        let (ck, cs, t, ts) = (s("consumer_key"), s("consumer_secret"), s("token"), s("token_secret"));
        let h = oauth1_header(
            &s("method"),
            &s("url"),
            &params,
            (&ck, &cs),
            Some((&t, &ts)),
            &s("nonce"),
            v["timestamp"].as_i64().expect("timestamp"),
        );
        let expected = format!("oauth_signature=\"{}\"", s("expected_signature"));
        assert!(h.contains(&expected), "OAuth1 signature does not match the reference vector");
    }

    #[test]
    fn gmt_parsing() {
        assert_eq!(gmt_to_unix("1970-01-01 00:00:00"), Some(0));
        assert_eq!(gmt_to_unix("2026-10-18 06:19:00"), Some(1_792_304_340));
        assert_eq!(gmt_to_unix("2026-10-18T06:19:00.0Z"), Some(1_792_304_340));
        assert_eq!(gmt_to_unix("garbage"), None);
    }

    #[test]
    fn ticket_extraction() {
        assert_eq!(ticket_from_url("https://zwotrainer.invalid/garmin-ticket?ticket=ST-0123-abc-cas").as_deref(), Some("ST-0123-abc-cas"));
        assert_eq!(ticket_from_url("https://sso.garmin.com/sso/embed?ticket=ST-9%2D1&x=1").as_deref(), Some("ST-9-1"));
        assert!(ticket_from_url("https://sso.garmin.com/sso/signin").is_none());
    }

    #[test]
    fn signin_url_shape() {
        let u = signin_url();
        assert!(u.starts_with("https://sso.garmin.com/sso/signin?id=gauth-widget&embedWidget=true"));
        assert!(u.contains("service=https%3A%2F%2Fsso.garmin.com%2Fsso%2Fembed"));
    }

    #[test]
    fn consumer_is_kept_with_the_session() {
        assert_eq!(cached_consumer(&json!({ "oauth1": { "token": "t" } })), None, "older records fetch it once");
        let rec = json!({ "consumer": { "key": "k", "secret": "s" }, "oauth1": { "token": "t" } });
        assert_eq!(cached_consumer(&rec), Some(("k".into(), "s".into())));
        assert_eq!(cached_consumer(&json!({ "consumer": { "key": "k" } })), None, "incomplete pair");
    }
}

#[cfg(test)]
mod verification_tests;
