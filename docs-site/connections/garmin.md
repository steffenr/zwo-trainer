# Garmin Connect

zwoTrainer uploads every ride to Garmin Connect, named after the workout, and Garmin passes it on to Strava and other linked apps. Set it up under **Settings → Connections**.

## Sign in

**Sign in to Garmin** opens Garmin's own sign-in page in a small window, MFA included. zwoTrainer reads only the resulting session ticket and stores the session token for that rider. It never sees, injects or stores your password.

The token lives in `secrets.json` on this computer (owner-only, never synced). Sign in once per computer.

## Upload modes

| Mode | What happens |
|---|---|
| **Off** | nothing is uploaded |
| **Manual** | an **Upload** button after each ride and a **Garmin** button in the [history](/guide/history) |
| **Automatic** | every ride of 15 minutes or longer uploads when it ends; shorter ones ask first |

## What Garmin gets

- **The Garmin-flavoured FIT file**, which identifies as an Edge 500. Garmin then computes Training Effect and VO2max and counts the ride for challenges. See [Recording and FIT files](/how-it-works/recording#two-flavours).
- **A name:** after the upload zwoTrainer renames the activity to the workout's name (e.g. *5x6 Sweet Spot 1B*), with plan and week/day in the description. Otherwise Garmin would call it *Indoor Cycling*.

## Check a Garmin activity

After a signed-in FIT upload, **Uploaded ✓** means Garmin accepted the file or reported a duplicate. The link can open the activities list while Garmin processes the ride. The summary and [ride history](/guide/history) show a separate status for new rides.

- **Garmin activity verified** means zwoTrainer matched the ride to one activity on the account used for the upload.
- **Waiting for Garmin activity** means Garmin has yet to return a matching activity.
- **Garmin activity unverified** means the account or activity could not be confirmed. A similar start time can help with naming, but cannot confirm the ride. A duplicate needs a record of the original upload from zwoTrainer.

Sign in to the same Garmin account on the computer that uploaded the FIT and choose **Check activity again**. This only checks the association. It leaves the upload and its link intact and sends no files. You can also verify a new upload of an older recording from History. Browser imports and uploads made before this feature have no verification record. If Garmin reports a conflicting account during the upload, switching accounts later cannot verify it.

## When it fails: manual FIT import

zwoTrainer uses the same interface as the Garmin Connect mobile app, not Garmin's partner API, so Garmin can change it. If an upload fails:

1. Use **Manual FIT import**. zwoTrainer saves the file (to Downloads, or the folder under **Settings → Connections → Garmin**), shows it in Finder (Explorer, Files) and opens Garmin's import page.
2. Drop the file there.

Repeated failures: sign out and in again under **Settings → Connections**.

## How sign-in works underneath

The sign-in window runs Garmin's page with no access to the app: only the main window can call zwoTrainer's commands. The window follows normal web navigation (captchas and identity providers included) and blocks file and script addresses.

To turn the ticket into a token, zwoTrainer downloads a public OAuth consumer pair once per sign-in from the open-source *garth* project and keeps it with your Garmin record, so refreshes and uploads download nothing. This is the one download besides updates, a deliberate choice: copying another app's client credentials into the source was not an option.
