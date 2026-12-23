# Garmin Connect

zwoTrainer can upload rides to Garmin Connect and name them after the workout. Garmin can pass rides on to Strava and other linked apps. Set it up under **Settings → Connections**.

## Sign in

**Sign in to Garmin** opens Garmin's own sign-in page in a small window, MFA included. zwoTrainer reads only the resulting session ticket and stores the session token for that rider. It never sees, injects or stores your password.

The token lives in `secrets.json` on this computer (owner-only, never synced). Sign in once per computer.

## Upload modes

| Mode | What happens |
|---|---|
| **Off** | no automatic uploads or photos. You can still send a FIT file from history. |
| **Manual** | an **Upload** button after each ride and a **Garmin** button in the [history](/guide/history) |
| **Automatic** | every ride of 15 minutes or longer uploads when it ends; shorter ones ask first |

## What Garmin gets

- **The Garmin-flavoured FIT file**, which identifies as an Edge 500. Garmin then computes Training Effect and VO2max and counts the ride for challenges. See [Recording and FIT files](/how-it-works/recording#two-flavours).
- **A name:** after the upload zwoTrainer renames the activity to the workout's name (e.g. *5x6 Sweet Spot 1B*), with plan and week/day in the description. Otherwise Garmin would call it *Indoor Cycling*.

## Check a Garmin activity

After a signed-in FIT upload, **Uploaded ✓** means Garmin accepted the file or reported a duplicate. The link can open the activities list while Garmin processes the ride. The summary shows the verification status for new rides. [Ride history](/guide/history) shows a separate status only while verification is pending or unresolved.

- **Garmin activity verified** means zwoTrainer matched the ride to one activity on the account used for the upload.
- **Waiting for Garmin activity** means Garmin has yet to return a matching activity.
- **Garmin activity unverified** means the account or activity could not be confirmed. A similar start time can help with naming, but cannot confirm the ride. A duplicate needs a record of the original upload from zwoTrainer.

Sign in to the same Garmin account on the computer that uploaded the FIT and choose **Check activity again**. This leaves the FIT upload and its link intact. If you already approved a photo for that upload in this session, verification or a successful image save retry can complete that request. Switching Garmin Off, disabling automatic photos or signing out cancels the pending request. You can also verify a new upload of an older recording from History. Browser imports and uploads made before this feature have no verification record. If Garmin reports a conflicting account during the upload, switching accounts later cannot verify it.

## Attach a workout photo

**Attach workout image automatically** is checked by default in this fork. Before the first automatic photo, choose whether to share the workout title, date, power profile and ride statistics. New connections show the choice during setup. If you already use Garmin, look for it in the ride summary or when uploading from [history](/guide/history).

- **Keep enabled** lets the original PNG follow a Garmin FIT upload when the image is available and the activity is verified. In **Manual** mode this includes uploads you start yourself. In **Automatic** mode it also applies when a ride uploads on its own.
- **Disable** leaves photos up to you. Choose **Attach photo to Garmin** in the ride summary, history or image preview to share an individual image.
- If you leave the choice unanswered, zwoTrainer skips this automatic photo. You’ll be asked again. A failed save also leaves the decision open. An authorized FIT upload can continue either way.

Change the checkbox under **Settings → Connections → Garmin Connect**. The choice follows your rider through profile sync and sign-in. Changing it or syncing never sends photos from past uploads.

Photos require **Manual** or **Automatic** mode and the same signed-in Garmin account that uploaded the FIT. Browser imports cannot verify the destination. Images over 10 MB stay on this computer.

In the ride summary and image preview, **Garmin photo attached** links to the activity. You can choose **Done** or start the next workout while the photo uploads. Check progress in [ride history](/guide/history) on this computer. A photo error leaves the FIT upload and other services unchanged. Garmin can change its [unofficial photo interface](https://github.com/cyberjunky/python-garminconnect/pull/482).

### Recover a photo upload

If Garmin rejects a photo, follow any sign-in or permission instructions and choose **Retry photo**. This sends only the image. For a temporary connection failure before sending or a rate limit, zwoTrainer can try up to three times in total.

If the response was lost or the app closed during an upload, the photo may already be there. zwoTrainer stops automatically retrying. Use the summary or ride history to check the result.

1. Follow **Photo unconfirmed. Check Garmin** and inspect the photos on the activity.
2. Choose **Check photos** in zwoTrainer. This reads the photo list without sending anything. Only an exact match to a known image ID can confirm the upload. An empty list or a new unidentified photo is inconclusive.
3. If you see your photo or are unsure, leave the upload alone. Only if you have checked that the photo is absent, select **I checked Garmin and the photo is missing** and choose **Retry photo**.

Garmin can take time to show a photo. If you retry while it is already there, **you may create a duplicate**.

## When it fails: manual FIT import

zwoTrainer uses the same interface as the Garmin Connect mobile app, not Garmin's partner API, so Garmin can change it. If an upload fails:

1. Use **Manual FIT import**. zwoTrainer saves the file (to Downloads, or the folder under **Settings → Connections → Garmin**), shows it in Finder (Explorer, Files) and opens Garmin's import page.
2. Drop the file there.

Repeated failures: sign out and in again under **Settings → Connections**.

## How sign-in works underneath

The sign-in window runs Garmin's page with no access to the app: only the main window can call zwoTrainer's commands. The window follows normal web navigation (captchas and identity providers included) and blocks file and script addresses.

To turn the ticket into a token, zwoTrainer downloads a public OAuth consumer pair once per sign-in from the open-source *garth* project and keeps it with your Garmin record, so refreshes and uploads download nothing. This is the one download besides updates, a deliberate choice: copying another app's client credentials into the source was not an option.
