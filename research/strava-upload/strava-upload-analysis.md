# Strava uploads in the apps on smarttrainerapps.com, and what zwoTrainer needs

Research behind [issue #100](https://github.com/steffenr/zwo-trainer/issues/100). Third edition, 28 December 2026. Now checked against Strava's own documents and tested with a prototype in zwoTrainer's code. Basis: all 171 apps in the [site's table](https://smarttrainerapps.com/) and the source code behind every GitHub link on it.

## 1. Summary

**zwoTrainer has no direct Strava upload today.** The site lists Strava for it, but rides get there only through Garmin Connect, or by dropping a FIT file on Strava's website. That was a deliberate decision, recorded in [`docs/knowledge/data.md`](https://github.com/steffenr/zwo-trainer/blob/65ba7a9/docs/knowledge/data.md#L60) and explained in [`docs-site/connections/strava.md`](https://github.com/steffenr/zwo-trainer/blob/65ba7a9/docs-site/connections/strava.md): Strava requires a paid subscription from the owner of every API app.

**The other apps solve this in three ways:**

| Model | Option in issue #100 | Who pays Strava | Server needed | Apps with inspectable code |
|---|---|---|---|---|
| A. Each rider registers their own API app | C | each rider | no | VeloPopuli, OpenCycling, Penguin Pass, Cyclotron, Vélodrome, Apex Velo Lab (desktop); OpenRadlr per self-hosted instance |
| B. One shared API app | D | project owner | usually, to hold the secret | Maximum Trainer, Incyclist, Auuki, BullWatt, GoldenCheetah (secret in the binary, no server) |
| C. No API: save the file, open Strava's upload page | A today, B as a shortcut | nobody | no | Croissant Ride |

**Recommendation for zwoTrainer:**

1. **Stay with today's routes for now.** Model C already works: riders save the FIT file from the summary or history and upload it on Strava's page. A special import button would only save a few clicks and is probably obsolete.
2. **Consider A as an opt-in**, for riders who already pay for Strava. It is the real improvement: automatic upload without Garmin, with the workout's name. The app stays free and needs no server. zwoTrainer's stack (Tauri 2, Rust) has direct precedents in VeloPopuli and OpenCycling.
3. **Don't pursue B for now.** It is the only direct upload for riders without a Strava subscription, but it needs a subscription, a small token service and Strava's review, which can be refused. Costs are listed in issue #100.
4. **Keep Garmin → Strava as the default**, and warn riders who use two routes: the same ride may arrive twice.

**Two prototypes were tried out** in a copy of zwoTrainer. The import button shows up correctly in the app's settings, and the backend for A passes its tests against a stand-in for Strava. No real Strava account was used (section 6).

**Before starting on A, decide two things:** whether to reverse the recorded "no direct Strava API flow" decision, and whether to ask Strava about rider-owned API apps and stored activity links (section 4.2).

## 2. Scope and evidence

| Site says about source | Apps | Of these, listing Strava |
|---|---|---|
| Available | 24 | 14 |
| Not available | 124 | 76 |
| Unknown | 23 | 9 |
| **Total** | **171** | **99** |

- The table's pagination only runs in the browser. All 171 rows were read from the page's own data file.
- **Source available (24):** 22 were read in code. "Ring the Bell!" is listed as open source, but the site gives no repository, and RCycle's repository holds no app source.
- **Not available or unknown (147):** GitHub links on these entries were checked too. Only **OpenCycling** turned out to have its source public. The others hold releases, issues, documentation or a protocol description.
- **The remaining closed apps** are covered only by what the site says about them. Appendix A marks this for each app.

**Corrections to the site's table:**

| App | Site | Found |
|---|---|---|
| OpenCycling | source not available | full source is on GitHub, including the Strava upload |
| RCycle | source visible, sends to Strava | the repository has no app source, so the upload can't be inspected |
| PedalCraft | source visible, sends to Strava | the repository holds the website and a web ride app; the Mac app's Strava upload is not in it |
| zwoTrainer | sends to Strava | only through Garmin Connect or by hand |

**Limits of this analysis:**

- The other apps were only read, not built or run. Nothing was uploaded to Strava.
- Strava's rules in section 4 come from its own documents, read on 28 December 2026, unless marked otherwise.
- zwoTrainer was read from the public repository, branch `develop`, commit [65ba7a9](https://github.com/steffenr/zwo-trainer/commit/65ba7a9). Unpushed local changes are not covered.

## 3. How the apps do it

### 3.1 Comparison of the direct uploaders

| App | Model | Login | Where secrets live | Format and type | Waits for result | Duplicate handling |
|---|---|---|---|---|---|---|
| VeloPopuli | A | loopback, fixed port, `state` | OS keychain (file on Linux) | FIT, `sport_type=VirtualRide` | 30 × 2 s | reported as an error |
| OpenCycling | A | loopback, fixed port, `state` | secret in a separate local proxy, tokens in the app database | TCX, `trainer=1`, `activity_type=VirtualRide` | 15 × 2 s | none |
| Penguin Pass | A | loopback, 5 preferred ports, then any | file, mode 0600 | FIT, `sport_type=VirtualRide` | 1–8 s backoff, up to 2 min | links the existing activity |
| Cyclotron | A | loopback, random port, **no `state`** | Electron safeStorage | FIT, no type sent | 20 × 2 s | links the existing activity |
| Vélodrome | A | rider pastes the redirect URL, no `state` | config file | FIT, VirtualRide | persistent queue | links, and checks before re-sending |
| Apex Velo Lab | A on desktop, optional broker on Android | loopback, `state` | `.env` and token file | FIT, `trainer=1` | client polls | own "duplicate" state |
| OpenRadlr | A per server | web redirect, session cookie | server; refresh tokens AES-256-GCM | FIT, VirtualRide | client polls | none, shown as an error |
| Maximum Trainer | B, token proxy | redirect via project page | secret in a Cloudflare Worker | FIT, `trainer`, Ride or VirtualRide | every 3 s | none |
| Incyclist | B, own auth server | loopback, PKCE to its own server | app keys fetched at runtime | VirtualRide by default | every 1 s, **no limit** | recognised as duplicate |
| Auuki | B, closed backend | web redirect, `state` | server (not public) | FIT | server side, not visible | not visible |
| BullWatt | B, hosted PHP | web redirect, no `state` seen | JSON file per user on the server | TCX, Ride + VirtualRide + `trainer=1` | no | none |
| GoldenCheetah | B, secret in official builds | embedded web view | app settings | gzipped TCX, `trainer=1` without GPS | no, first response only | none |

### 3.2 Model A: the rider's own API app

**[VeloPopuli](https://github.com/pepperstm/velopopuli)** (GPL-3, Tauri/Rust) is the closest match to zwoTrainer's stack. See [`src-tauri/src/connectors/strava.rs`](https://github.com/pepperstm/velopopuli/blob/edf9319/src-tauri/src/connectors/strava.rs).
- Listens on `127.0.0.1:53682` for up to 5 minutes, checks `state` and that `activity:write` was granted.
- Refreshes the token 2 minutes early, uploads, then polls for up to a minute.
- Asks for wider read access than an upload needs (`read_all`, `activity:read_all`).
- Its documentation still calls creating an API app free, which is out of date.

**[OpenCycling](https://github.com/TheElysium/opencycling)** (GPL-3, Tauri/Rust). See [`src-tauri/src/strava`](https://github.com/TheElysium/opencycling/tree/9173405/src-tauri/src/strava).
- Keeps the client secret in a [separate proxy](https://github.com/TheElysium/opencycling-strava-proxy) that the rider starts on their own machine. This adds a setup step and little protection, because the secret stays on the same computer.
- Sends TCX and uses the older `activity_type` field.

**[Penguin Pass](https://github.com/shotah/penguin_pass)** (MIT, Rust) is the best code to reuse, by licence and quality. See [`crates/pp-strava/src`](https://github.com/shotah/penguin_pass/tree/1badc09/crates/pp-strava/src) and [`docs/strava.md`](https://github.com/shotah/penguin_pass/blob/1badc09/docs/strava.md).
- Saves the renewed refresh token before uploading. Strava invalidates the old one at once.
- On 401 it refreshes and retries once. Rate limits get their own message.
- Tests run against a mock server. The documentation reports a real FIT file uploaded successfully.

**[Cyclotron](https://github.com/wizzlerr/cyclotron)** (AGPL-3, Electron). See [`apps/desktop/src/main/strava.ts`](https://github.com/wizzlerr/cyclotron/blob/03ca515/apps/desktop/src/main/strava.ts).
- Requests only `activity:write`, the smallest useful permission.
- The missing `state` check is a login weakness not to copy. Disconnecting only deletes the local tokens.

**[Vélodrome](https://github.com/filiberreke/Velodrome)** (GPL-3, Godot) has the most careful upload queue. See [`game/strava_client.gd`](https://github.com/filiberreke/Velodrome/blob/55b9187/game/strava_client.gd).
- Each upload has a stored state: submitting, uncertain, processing, uploaded or failed.
- After an unclear network failure it looks for the activity by `external_id` before sending again. That needs `activity:read_all`.

**[Apex Velo Lab](https://github.com/dacronje-quant/Apex-Velo-Lab)** (MIT, Node). See [`server.js`](https://github.com/dacronje-quant/Apex-Velo-Lab/blob/0dce461/server.js) and [`broker/src/index.ts`](https://github.com/dacronje-quant/Apex-Velo-Lab/blob/0dce461/broker/src/index.ts).
- The desktop version reads the rider's keys from `.env`. Android can use a small, rate-limited, stateless token broker, a good reference if you ever choose model B.

**[OpenRadlr](https://github.com/Lethonium/OpenRadlr)** (AGPL-3, Rust server). See [`server/crates/server/src/strava.rs`](https://github.com/Lethonium/OpenRadlr/blob/819f53b/server/crates/server/src/strava.rs).
- Whoever runs the server registers the API app. Its documentation warns about the single-athlete limit.

### 3.3 Model B: one shared API app

**[Maximum Trainer](https://github.com/MaximumTrainer/MaximumTrainer_Redux)** (GPL-3, Qt) is the cleanest version of this model. See [`workers/strava-token-proxy`](https://github.com/MaximumTrainer/MaximumTrainer_Redux/tree/7c8c16a/workers/strava-token-proxy) and [`src/persistence/db/strava_service.cpp`](https://github.com/MaximumTrainer/MaximumTrainer_Redux/blob/7c8c16a/src/persistence/db/strava_service.cpp).
- A Cloudflare Worker adds the secret for login and refresh only. Ride files go straight from the app to Strava.
- Already uses `/oauth/revoke`, which replaces `/oauth/deauthorize` in 2027.

**[Incyclist](https://github.com/incyclist)** (MIT). See [`src/apps/base/api/strava/api.ts`](https://github.com/incyclist/services/blob/7ff29e8/src/apps/base/api/strava/api.ts).
- Login goes through Incyclist's own server, but the app then fetches the client secret at runtime to refresh tokens. A determined user could read it.
- The polling loop has no upper limit.

**[Auuki](https://github.com/dvmarinoff/Auuki)** (AGPL-3, web app). See [`src/models/strava.js`](https://github.com/dvmarinoff/Auuki/blob/c50c3b6/src/models/strava.js).
- Hands the FIT file to its own backend, whose code is not public.

**[BullWatt](https://github.com/canssens/bullwatt)** (AGPL-3, PHP). See [`service/strava_upload.php`](https://github.com/canssens/bullwatt/blob/dfc6c14/service/strava_upload.php).
- Builds a TCX on the server and sends it without checking whether Strava processed it.

**[GoldenCheetah](https://github.com/GoldenCheetah/GoldenCheetah)** (GPL-2, Qt). See [`src/Cloud/Strava.cpp`](https://github.com/GoldenCheetah/GoldenCheetah/blob/a0240cb/src/Cloud/Strava.cpp).
- The secret is compiled into official builds. A new project should not copy this.
- Sends the access token as a form field, which Strava stops accepting on 1 June 2027.

### 3.4 Open source without a direct upload

| App | What it does |
|---|---|
| [Croissant Ride](https://github.com/Arthurpfz/croissant-ride) | downloads the FIT, opens Strava's upload page and copies a caption ([`src/post.ts`](https://github.com/Arthurpfz/croissant-ride/blob/e466efb/src/post.ts)) |
| [PedalCraft](https://github.com/diegobruegger-prog/pedalcraft-site) | web ride app: TCX download and a link to Strava's upload page |
| [VoxVelo](https://github.com/michidk/VoxVelo) | FIT export |
| [HorizonCycling](https://github.com/n2gate2000-git/HorizonCycling) | GPX export to a folder |
| [FreeTurbo](https://github.com/laserkestrel/FreeTurbo-Descenders) | FIT file, uploaded by hand |
| [OpenRide](https://github.com/digitalducktape/OpenRide) | TCX/CSV through the Android share sheet |
| [REZVIVO](https://github.com/thpg/rezvivo) | uploads to intervals.icu only |
| [deckdefrance](https://github.com/sukolupo/deckdefrance), [FlyBike](https://github.com/seanrjohnson/flybike), [BikeMan](https://github.com/william17050/FS25_BikeMan) | no ride upload |
| [RCycle](https://github.com/thethereza/rcycle-package) | no app source in the repository |

### 3.5 What the closed apps show

Besides OpenCycling, 75 apps without public source and 9 of unknown status list Strava, but their code can't be checked. Several site descriptions show Strava's athlete limit in practice:

- **ROLLAPS**: a limited test, open to nine riders' accounts at a time.
- **Interval Assault**: Strava connections are limited during the beta.
- **Vieta**: rate limited by Strava.
- **Pannolato**: its public repository says Strava limits the app to one athlete, so riders upload the FIT by hand.

### 3.6 One useful app that is not on the site

[ORQWA, formerly Torqa](https://github.com/Torqa-Indoor-Cycling/Torqa) (GPL-3, Rust core) weighed the same options in October 2026 and chose model A. Its [decision record](https://github.com/Torqa-Indoor-Cycling/Torqa/blob/e1a8563/docs/adr/0013-activity-uploads.md) and [uploader](https://github.com/Torqa-Indoor-Cycling/Torqa/blob/e1a8563/core/orqwa-upload/src/strava.rs) are the best design reference found:

- `activity:write` only, a random loopback port, `state`, `trainer=1` for workouts without a route.
- Uploads run one at a time per account, so two token refreshes can't collide.
- It recognises Strava's "application inactive" answer and tells the rider a subscription is missing, instead of asking them to connect again.

## 4. Strava's rules in 2026

### 4.1 What Strava's documents say

| Rule | Source | Effect on zwoTrainer |
|---|---|---|
| Creating an API app requires a Strava subscription. No extra API fee | [Getting started](https://developers.strava.com/docs/getting-started/), [FAQ](https://communityhub.strava.com/developers-knowledge-base-14/strava-api-faq-12906) | in model A each rider needs one, in model B only you |
| A new app serves only its owner. The owner can raise it to 10 athletes without review; up to 9,999 needs a review with no guarantee | [Rate limits](https://developers.strava.com/docs/rate-limits/), [FAQ](https://communityhub.strava.com/developers-knowledge-base-14/strava-api-faq-12906) | enough for A; B can start with 10 testers |
| The client secret is needed for every token request and must not be shared | [Authentication](https://developers.strava.com/docs/authentication/) | it can't ship in an open-source app |
| `localhost` and `127.0.0.1` are allowed for the login callback | [Authentication](https://developers.strava.com/docs/authentication/) | the browser login works without a server |
| A new access token is only issued in the last hour of the old one. A new refresh token invalidates the old one at once | [Authentication](https://developers.strava.com/docs/authentication/) | save it before using it; refreshing after a 401 often returns the same token |
| Files without GPS are marked as stationary automatically. The sport comes from the FIT file unless `sport_type` is sent; `activity_type` is deprecated | [Uploads](https://developers.strava.com/docs/uploads/) | zwoTrainer's FIT already says indoor cycling, so `trainer=1` is only a safeguard |
| Poll at most once a second; processing takes under 2 seconds on average | [Uploads](https://developers.strava.com/docs/uploads/) | a short wait is enough |
| From 1 June 2027: tokens only in the header, `/oauth/revoke` replaces `/oauth/deauthorize` | [Announcement](https://communityhub.strava.com/insider-journal-9/an-update-to-our-developer-program-13428) | build it this way from the start |
| The API moves to a new address, also by June 2027 | [Announcement](https://communityhub.strava.com/insider-journal-9/an-update-to-our-developer-program-13428), [changelog](https://developers.strava.com/docs/changelog/) | keep the address in one place; see the note below |
| API data must not reach AI applications or MCP servers | [API Policy](https://www.strava.com/legal/api_policy) 5.3, 5.16 | zwoTrainer has an MCP server, so Strava results must stay out of it. They do today |
| API data may be cached for 7 days at most, and must be deleted within 30 days after a rider disconnects | [API Policy](https://www.strava.com/legal/api_policy) 6.2, 7.4 | may cover the activity link saved with a ride (section 4.2) |
| A link to an activity must read "View on Strava". Strava's logo must not be altered | [Brand guidelines](https://developers.strava.com/guidelines/) | button text and icon |

- **New API address:** the announcement and the changelog give two different names, and the changelog names 4 January 2027 as the start. According to [one report](https://appsforstrava.com/blog/strava-developer-program-changes-2026), Strava replaced this by email on 21 December with a third name and no date. Use `https://www.strava.com/api/v3` until this is clear.
- **Missing subscription:** one project [reports](https://github.com/Torqa-Indoor-Cycling/Torqa/pull/216) that login still works while uploads fail with 403 `Application / Status / Inactive`. Strava's documents don't describe this.

**Which of the apps are ready for June 2027?**

| App | Needs a change |
|---|---|
| GoldenCheetah | sends the token as a form field on upload |
| VeloPopuli, Apex Velo Lab, BullWatt | disconnect through the old `/oauth/deauthorize` |
| Maximum Trainer, ORQWA | already use `/oauth/revoke` |

### 4.2 What Strava's documents leave open

**Are rider-owned API apps allowed for a desktop app like zwoTrainer?** Probably, but no document says so.

- *For it:* the [FAQ](https://communityhub.strava.com/developers-knowledge-base-14/strava-api-faq-12906) forbids entering credentials on a "third party, intermediary site that makes API requests on your behalf, and routes data elsewhere". zwoTrainer would keep them on the rider's computer and talk to Strava directly. The announcement says direct integrations are not affected.
- *Against it:* the [API Agreement](https://www.strava.com/legal/api) treats each API app as one developer's own application (1.1) and forbids giving its token to a third party (1.2). Strava decides on its own what complies.
- *Consequence for riders:* each one formally becomes a Strava API developer and accepts that agreement, including its liability terms. The setup guide should say so.

**May the link to the uploaded activity be stored permanently?** zwoTrainer keeps upload results with the ride. Read strictly, the 7-day limit covers the activity ID too. The cautious version stores only "uploaded on …" long term, and removes links on disconnect.

Strava invites such questions at developers@strava.com. A draft:

> zwoTrainer is a free, open-source desktop app for indoor cycling. We would like riders to upload their own rides through an API application they register themselves. The client ID, secret and tokens stay on the rider's computer, the app talks directly to your API, requests only activity:write and reads no other data. (1) Is this permitted under the API Agreement and API Policy 5.16? (2) May the app keep the ID of an activity it uploaded, so the rider can open it later?

### 4.3 Double activities with Garmin

Strava does not document how it recognises duplicates between different sources, and [riders report both outcomes](https://communityhub.strava.com/developers-api-7/how-does-strava-filter-duplicate-activities-uploaded-from-the-same-account-11994): some see two activities, one had the second upload refused as a duplicate. zwoTrainer also sends Garmin a different variant of the file than it would send Strava. Plan for both outcomes: warn before connecting, and treat "duplicate" as success.

## 5. zwoTrainer today

**Already in place:**

| Building block | Where |
|---|---|
| List of upload services, with API-key and manual kinds | [`src-tauri/src/services.rs`](https://github.com/steffenr/zwo-trainer/blob/65ba7a9/src-tauri/src/services.rs) |
| Commands to connect, disconnect, upload, and import by hand | [`src-tauri/src/lib.rs`](https://github.com/steffenr/zwo-trainer/blob/65ba7a9/src-tauri/src/lib.rs) |
| Secrets per rider in an owner-only file, never synced | [`src-tauri/src/state.rs`](https://github.com/steffenr/zwo-trainer/blob/65ba7a9/src-tauri/src/state.rs) |
| Neutral FIT file marked as indoor cycling, separate from the Garmin variant | [`src-tauri/src/fit.rs`](https://github.com/steffenr/zwo-trainer/blob/65ba7a9/src-tauri/src/fit.rs) |
| Upload modes off / manual / automatic, result saved with the ride | [`ui/js/connections.js`](https://github.com/steffenr/zwo-trainer/blob/65ba7a9/ui/js/connections.js) |
| Generic service rows in ride summary and history, including the question for rides under 15 minutes | [`ui/js/ride/summary.js`](https://github.com/steffenr/zwo-trainer/blob/65ba7a9/ui/js/ride/summary.js), [`ui/js/views/history.js`](https://github.com/steffenr/zwo-trainer/blob/65ba7a9/ui/js/views/history.js) |
| AI access returns a fixed list of ride fields, without upload results, as Strava's policy requires | [`src-tauri/src/mcp/tools.rs`](https://github.com/steffenr/zwo-trainer/blob/65ba7a9/src-tauri/src/mcp/tools.rs#L693) |

**Missing for a direct upload:**

- A browser login with a local callback.
- Tokens that change: `upload()` only reads the stored secret and can't save a renewed one.
- Waiting for Strava to process the file, and recognising duplicates.
- Protection against two parallel uploads of the same ride. Garmin has it, `uploadToService` does not.
- Correct 403 handling: `err_text` turns every 401 and 403 into "please connect again", which is wrong for a missing subscription.

## 6. Implementation plan

### Phase 1: a shortcut for the manual upload (probably obsolete)

Riders can already save the FIT file and upload it themselves, so this step is no longer recommended. It is kept here for reference and because the phase 2 prototype builds on it.

After a ride, the rider clicks *Import…*. zwoTrainer saves the FIT, shows it in the file manager and opens Strava's upload page. The existing `service_manual` command does this without changes. It uses no Strava API, so none of the rules above apply.

The finished change is in `strava-phase1-manual-import.patch`:

| File | Change |
|---|---|
| `src-tauri/src/services.rs` | one new entry in the service list, plus the test that counted two services |
| `ui/js/connections.js` | a letter icon for Strava |
| `ui/js/i18n/{en,de,fr}.js` | the hint, including "leave this off if Garmin already passes your rides on" |
| `scripts/shots/rider.mjs` | the sample data for screenshots |

**Checked:** all 323 Rust tests, all 195 script tests and the translation, CSS, HTML and knowledge checks pass. In the real interface, Strava appears under *Settings → Connections*, switched off by default.

**Still to do:**
- Update `docs-site/connections/strava.md`, `guide/settings.md`, `features.md`, `help/faq.md` and the in-app `stravaHint`, which name Garmin as the main route.
- Try it once with a real Strava account.
- The history menu lists manual services regardless of the setting, so *Import to Strava* will appear there for everyone. Decide whether you want that.

### Phase 2: direct upload with the rider's own API app (medium, backend tested)

**What the rider does:** creates an API app at strava.com/settings/api with callback domain `localhost`, enters Client ID and Client Secret in zwoTrainer, clicks *Connect*, and approves in the browser.

**The backend exists as a prototype** in `strava-phase2-backend-prototype.patch`, which currently has to be applied after the phase 1 patch. It adds about 300 lines in a new `strava.rs` plus tests, the connection to the existing commands, and **no new dependency**.

| Situation | Prototype behaviour | Tested |
|---|---|---|
| Login | free port on `127.0.0.1`, ignores callbacks with a wrong `state`, 5-minute limit | yes |
| Rider declines or unticks the upload permission | clear message | yes |
| Token renewal | saved before the upload starts; uploads take turns | saving yes, taking turns no |
| Normal upload | sends the file once, waits up to about a minute | yes |
| Strava needs longer | returns the upload ID to check later instead of sending again | yes |
| Duplicate | counts as uploaded and links the existing activity, with plain and HTML answers | yes |
| 401 | renews and retries once, but only if Strava issues a different token | yes |
| 403 without subscription | says a subscription is missing | yes |
| 429 | asks to try again in 15 minutes | yes |
| Disconnect | deletes the local login first, then revokes it at Strava | revoking yes, order no |
| Status for the interface | contains no secrets | yes |

**Checked:** all 333 Rust tests pass, 10 of them new, as do the project's strict lint and format checks.

**Still to do:**

| Part | Work |
|---|---|
| `ui/js/views/settings.js` | fields for ID and secret, a cancel button for the login, setup help and the Garmin warning |
| `ui/js/connections.js` | handle the "still processing" result; share one running upload per ride, as `uploadToGarmin` does; default to *Manual* instead of *Automatic* |
| `ui/js/i18n/{en,de,fr}.js` | all new texts; the backend's errors are English only, like the existing ones |
| Links | "View on Strava", and the storage rule from section 4.2 |
| `src-tauri/src/mcp/tools.rs` | a test that keeps Strava results out of AI access |
| `docs/knowledge/data.md` | record the new decision in place of "exclude a direct Strava API flow" |
| Website, `README.md`, privacy pages in all languages | setup guide, subscription requirement, what is stored and sent |
| Live test | one upload with a subscribed account: displayed sport, name, duplicate with Garmin active, callback with domain `localhost` |

### Phase 3: only on demand

- A persistent queue like Vélodrome's, for uploads that must survive a restart.
- A shared app with a token service, modelled on Maximum Trainer. You can try it with up to 10 riders before Strava's review.

## 7. Decisions and risks

| Topic | Recommendation |
|---|---|
| **Double activities** | If Garmin already forwards to Strava, a direct upload may create a second activity (section 4.3). Warn at connection time and start in *Manual*. |
| **`trainer=1` or VirtualRide** | Send no `sport_type` and let Strava read indoor cycling from the FIT file. `VirtualRide` suits apps with a route. Check the displayed type in the live test. |
| **Client secret on disk** | The existing owner-only secrets file matches how Garmin tokens are kept. A keychain would be stronger, but adds a dependency on three platforms. |
| **Permissions** | Only `activity:write`. The account name then may not be available, so show "Connected". |
| **Licence** | zwoTrainer is MIT. Code can be adapted from Penguin Pass and Apex Velo Lab (both MIT) with their notice. Use the GPL and AGPL projects, including VeloPopuli, OpenCycling and ORQWA, for ideas only. |
| **Strava changes its rules again** | Keep the FIT download and the Garmin route permanently, so riders always have a free path. |

**What a direct upload gains over Garmin:** the workout name and description arrive on Strava, which the Garmin route can't do, and riders need no Garmin account. The FIT download already covers riders without Garmin, but not automatically.

## Appendix A: all 171 apps

**Basis:** *Code* = source read. *Repo, no source* = a GitHub link exists, but holds no app source. *Site* = only the site's own entry. For *Site* rows, the last column repeats what the site lists and is not verified.

| # | App | Source (site) | Basis | Strava |
|---|---|---|---|---|
| 1 | AnyMap | No | Site | Listed |
| 2 | Apex Velo Lab | Yes | Code | Direct, own API app (Android: optional broker) |
| 3 | Apogee | No | Site | Listed |
| 4 | Auuki | Yes | Code | Direct, shared app + closed backend |
| 5 | BB's Feast (Cadence Arcade) | No | Site | Not listed |
| 6 | BigRingVR | No | Site | Listed |
| 7 | BikeMan (Farming Simulator 25 mod) | Yes | Code | None |
| 8 | Biketerra | No | Site | Listed |
| 9 | Bkool | No | Site | Not listed |
| 10 | BreakAway: Indoor Training | No | Site | Listed |
| 11 | BrowserTurbo | No | Site | Listed |
| 12 | BullWatt | Yes | Code | Direct, shared app on server |
| 13 | Cadence (cadencetrain.com) | No | Site | Not listed |
| 14 | Cadence Rides | No | Site | File export only |
| 15 | Chainy | No | Site | File export only |
| 16 | Chomik | No | Site | Not listed; sends to intervals.icu |
| 17 | Col de Berg | No | Site | Listed |
| 18 | CR4NKUP | Unknown | Site | Listed |
| 19 | Cranklands | No | Site | Listed |
| 20 | Crest | No | Site | Listed |
| 21 | Croissant Ride | Yes | Code | FIT download + opens Strava upload page |
| 22 | Cuore | Unknown | Site | Not listed |
| 23 | Cycle Unit | No | Site | Listed |
| 24 | CycleSim | No | Site | Listed |
| 25 | Cycling Arcade Race Simulator | No | Site | Not listed |
| 26 | Cycling Trainer App (ridefree) | Unknown | Site | Not listed |
| 27 | Cyclone | No | Site | File export only |
| 28 | Cyclorama | No | Site | Not listed |
| 29 | Cycloscape | No | Site | Listed |
| 30 | Cyclotron | Yes | Code | Direct, own API app |
| 31 | Cyrace | No | Site | Listed |
| 32 | deckdefrance | Yes | Code | None |
| 33 | Derny | Unknown | Site | Listed |
| 34 | DirtWatts | No | Site | File export only |
| 35 | drumuri.bike | Unknown | Site | Not listed |
| 36 | Dust & Spokes | No | Site | Not listed; sends to Garmin Connect |
| 37 | Elite My E-Training | No | Site | Listed |
| 38 | ENDURE | No | Site | Listed |
| 39 | Ergmatic | No | Site | Listed |
| 40 | Everycol | No | Site | Listed |
| 41 | FlyBike | Yes | Code | None |
| 42 | FreeTurbo (Descenders mod) | Yes | Code | None, FIT export |
| 43 | Freewheel - Trainer Control | No | Repo, no source | Not listed |
| 44 | FTPTrainer | Unknown | Site | Not listed |
| 45 | FulGaz | No | Site | Listed |
| 46 | GlobeDash | Unknown | Site | Not listed |
| 47 | GoldenCheetah | Yes | Code | Direct, shared app, secret in build |
| 48 | Gradient | No | Site | File export only |
| 49 | Grimpa | No | Site | Listed |
| 50 | Gruvetto | No | Site | Listed |
| 51 | grynd.wtf | No | Site | File export only |
| 52 | GT Bike V | Unknown | Repo, no source | File export only |
| 53 | HIIT Addict | No | Site | Not listed |
| 54 | HOMEVELOX | No | Site | Listed |
| 55 | HorizonCycling | Yes | Code | None, GPX export |
| 56 | hupser | Unknown | Site | Listed |
| 57 | icTrainer | No | Site | Listed |
| 58 | Incyclist | Yes | Code | Direct, shared app |
| 59 | Indoor Bike Training | No | Site | Listed |
| 60 | Indoor Laps | No | Site | Listed |
| 61 | Indoor Space Program | No | Site | File export only |
| 62 | Indore | No | Site | Listed |
| 63 | Interval Assault | No | Site | Listed |
| 64 | IntervalRadio | Unknown | Site | Listed |
| 65 | KADNCE | No | Site | Not listed |
| 66 | Kardiacs | No | Site | File export only |
| 67 | Kinetic Fit | No | Site | Not listed |
| 68 | Kinomap | No | Site | Listed |
| 69 | Koerske | No | Site | Listed |
| 70 | KOMRIDER | No | Site | Listed |
| 71 | KRANQ | Unknown | Site | Listed |
| 72 | LeCoach | No | Site | Listed |
| 73 | Les Jeux du Cycle | No | Site | File export only |
| 74 | Liga Ride | No | Site | File export only |
| 75 | LiteRide | Unknown | Site | File export only |
| 76 | LocalRide | No | Site | File export only |
| 77 | Maximum Trainer | Yes | Code | Direct, shared app + token proxy |
| 78 | MINI WATT | No | Site | Listed |
| 79 | MyTrainPal Ride | No | Site | Listed |
| 80 | MyWhoosh | No | Site | Listed |
| 81 | Onelap | No | Site | Not listed |
| 82 | Open Road | No | Site | Listed |
| 83 | OpenCycle | No | Site | File export only |
| 84 | OpenCycling | No | Code | Direct, own API app |
| 85 | OpenRadlr | Yes | Code | Direct, own API app per server |
| 86 | OpenRide | Yes | Code | None, TCX/CSV share |
| 87 | Oudena | No | Site | Listed |
| 88 | PainCave.fit | Unknown | Site | Listed |
| 89 | Pannolato | No | Repo, no source | No source in repo; FIT by hand |
| 90 | Panoroad | No | Site | File export only |
| 91 | parat.io workouts | No | Site | Listed |
| 92 | Pedal Mania | No | Site | Listed |
| 93 | PedalCraft | Yes | Code | Web app: file by hand; Mac app not inspectable |
| 94 | PedalOn | Unknown | Site | Not listed |
| 95 | Pedalparty | Unknown | Site | Listed |
| 96 | PedalRealm | No | Site | Not listed |
| 97 | Penguin Pass | Yes | Code | Direct, own API app |
| 98 | PerfPRO Studio | No | Site | Listed |
| 99 | PlayLetics | Unknown | Site | Listed |
| 100 | Polarized.cc | No | Site | Listed |
| 101 | Poorleton | Unknown | Site | Not listed |
| 102 | Race With Pros | No | Repo, no source | File export only |
| 103 | rampida | No | Site | Listed |
| 104 | Ravalen | No | Site | Listed |
| 105 | RCycle | Yes | Repo, no source | Not inspectable, no source in repo |
| 106 | RealVelo | No | Site | Listed |
| 107 | REZVIVO | Yes | Code | None, intervals.icu only |
| 108 | Ride Cave | No | Site | Listed |
| 109 | RideGPX | No | Site | File export only |
| 110 | RideIndex | No | Site | File export only |
| 111 | Rideloom | No | Site | Listed |
| 112 | RideRisers | No | Site | Not listed |
| 113 | RidRundo | No | Site | File export only |
| 114 | Ring the Bell! (Sonne la cloche !) | Yes | Site | None listed; no repo given |
| 115 | ROLLAPS | No | Site | Listed |
| 116 | Rouvy | No | Site | Listed |
| 117 | RYDR | No | Site | Listed |
| 118 | SaddleOut | Unknown | Site | Not listed |
| 119 | SmarterTraining | No | Site | Listed |
| 120 | Sorairo Cycle | No | Site | Not listed |
| 121 | Spindro | No | Site | Listed |
| 122 | Spokelings | No | Site | File export only |
| 123 | Strappo | No | Site | Listed |
| 124 | Stride | No | Site | Not listed |
| 125 | Structured Ride | No | Site | Listed |
| 126 | Sueur | No | Repo, no source | Listed |
| 127 | suffer.online | No | Site | Listed |
| 128 | Sunset Rider | No | Site | Not listed |
| 129 | Swatty | No | Site | File export only |
| 130 | SweetWatt | Unknown | Site | File export only |
| 131 | Tacx Training app | No | Site | Listed |
| 132 | The Sufferfest | No | Site | Not listed |
| 133 | Tiny Tour | No | Site | Listed |
| 134 | Tour du Pain | No | Site | Listed |
| 135 | TourKit: Rides | No | Site | Listed |
| 136 | TrainerArcade | Unknown | Site | Not listed |
| 137 | TrainerControl | Unknown | Site | Listed |
| 138 | TrainerDay | No | Site | Listed |
| 139 | TrainerKit | No | Repo, no source | Listed |
| 140 | TrainerRoad | No | Site | Listed |
| 141 | TrainingPeaks Virtual | No | Site | Not listed; sends to Garmin Connect, TrainingPeaks |
| 142 | TwinRide | No | Site | Listed |
| 143 | TwoDudesOneBike | No | Site | Listed |
| 144 | VeloPopuli | Yes | Code | Direct, own API app |
| 145 | VeloReality | No | Site | Not listed |
| 146 | Velotoss | No | Site | Not listed |
| 147 | VeloWorkout | No | Site | Listed |
| 148 | Vieta | No | Site | Listed |
| 149 | VirtualRide | No | Repo, no source | Listed |
| 150 | VirtualRide (Android, Shizuoka) | No | Site | Not listed |
| 151 | VoxVelo | Yes | Code | None, FIT export |
| 152 | Vélodrome | Yes | Code | Direct, own API app |
| 153 | VéloPeak | No | Site | Not listed |
| 154 | Wahoo RGT (RGT Cycling) | No | Site | Not listed |
| 155 | Wahoo SYSTM | No | Site | Listed |
| 156 | Warp (ridewarp.cc) | No | Site | File export only |
| 157 | Watopia flight simulator | Unknown | Site | Not listed |
| 158 | WattAscent | No | Site | Listed |
| 159 | WattBird | No | Site | Not listed |
| 160 | WattLog.pro | No | Site | Listed |
| 161 | WattWorlds | Unknown | Site | File export only |
| 162 | Weasel Wes's Cycling Simulator | No | Site | Listed |
| 163 | WhiizU | No | Site | Listed |
| 164 | Working Out | No | Site | Listed |
| 165 | Xert | No | Site | Listed |
| 166 | Your Trainer | No | Repo, no source | Listed |
| 167 | Z7 Club | No | Site | Listed |
| 168 | ZonePace | No | Repo, no source | File export only |
| 169 | Zwift | No | Site | Listed |
| 170 | zwoTrainer | Yes | Code | Indirect via Garmin, or FIT by hand |
| 171 | Échappée | No | Site | File export only |

## Appendix B: repositories and commits read

All repositories are on github.com.

| Repository | Commit | Date |
|---|---|---|
| Arthurpfz/croissant-ride | e466efb | 2026-11-29 |
| bfree-trainer/bfree | 4af815e | 2026-12-17 |
| canssens/bullwatt | dfc6c14 | 2026-12-22 |
| dacronje-quant/Apex-Velo-Lab | 0dce461 | 2026-12-26 |
| dekadem/virtualride-app | 12473a3 | 2026-09-01 |
| diegobruegger-prog/pedalcraft-site | 7b1ed9a | 2026-11-29 |
| digitalducktape/OpenRide | 52fb75f | 2026-12-28 |
| dundring/trainer | c13cc4a | 2026-12-27 |
| dvmarinoff/Auuki | c50c3b6 | 2026-11-07 |
| edankert/yourtrainer-community | 13dd7aa | 2026-05-17 |
| filiberreke/Velodrome | 55b9187 | 2026-12-22 |
| filippoboiani/pannolato-releases | d691584 | 2026-12-22 |
| GoldenCheetah/GoldenCheetah | a0240cb | 2026-12-27 |
| gtbikev/docs | b171f56 | 2023-01-25 |
| GylleTanken/RaceWithPros-Releases | 2996222 | 2026-03-05 |
| incyclist/desktop | 3496975 | 2026-12-18 |
| incyclist/devices | 737c9cd | 2026-12-28 |
| incyclist/mobile | 11f6c3e | 2026-12-26 |
| incyclist/services | 7ff29e8 | 2026-12-28 |
| incyclist/web-ui | f2a3ca0 | 2026-12-26 |
| jsmolka/workin | adcd772 | 2026-12-06 |
| laserkestrel/FreeTurbo-Descenders | 1d5a415 | 2026-10-16 |
| Lethonium/OpenRadlr | 819f53b | 2026-12-28 |
| MaximumTrainer/MaximumTrainer_Redux | 7c8c16a | 2026-12-22 |
| michidk/VoxVelo | fb6b8b9 | 2026-12-24 |
| mighelone/smart-trainer | 8332c8a | 2026-12-17 |
| n2gate2000-git/HorizonCycling | 3d7a6fb | 2026-12-27 |
| OpenBikeControl/openbikecontrol-protocol | 807ffe2 | 2026-12-21 |
| TheElysium/opencycling-strava-proxy | 135cff5 | 2026-06-15 |
| osdevlo/Endravo | a744571 | 2026-12-27 |
| pepperstm/velopopuli | edf9319 | 2026-12-27 |
| seanrjohnson/flybike | 5288752 | 2026-07-04 |
| shotah/penguin_pass | 1badc09 | 2026-12-26 |
| steffenr/zwo-trainer | 65ba7a9 | 2026-12-26 |
| sukolupo/deckdefrance | 81813ed | 2026-11-12 |
| TheElysium/opencycling | 9173405 | 2026-12-14 |
| thethereza/rcycle-package | bbd404c | 2026-04-29 |
| thpg/rezvivo | 253b103 | 2026-12-28 |
| Torqa-Indoor-Cycling/Torqa | e1a8563 | 2026-12-15 |
| william17050/FS25_BikeMan | d2ad4cb | 2026-11-04 |
| wizzlerr/cyclotron | 03ca515 | 2026-12-18 |
| zonepace/issues | 17eb590 | 2025-10-28 |
