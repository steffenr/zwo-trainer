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

## When it fails: manual FIT import

zwoTrainer uses the same interface as the Garmin Connect mobile app, not Garmin's partner API, so Garmin can change it. If an upload fails:

1. Use **Manual FIT import**. zwoTrainer saves the file (to Downloads, or the folder under **Settings → Connections → Garmin**), shows it in Finder (Explorer, Files) and opens Garmin's import page.
2. Drop the file there.

Repeated failures: sign out and in again under **Settings → Connections**.

## How sign-in works underneath

The sign-in window runs Garmin's page with no access to the app: only the main window can call zwoTrainer's commands. The window follows normal web navigation (captchas and identity providers included) and blocks file and script addresses.

To turn the ticket into a token, zwoTrainer downloads a public OAuth consumer pair once per sign-in from the open-source *garth* project and keeps it with your Garmin record, so refreshes and uploads download nothing. This is the one download besides updates, a deliberate choice: copying another app's client credentials into the source was not an option.
