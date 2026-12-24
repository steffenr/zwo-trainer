# Follow a plan

A plan is a folder of workouts you ride in order. zwoTrainer remembers which you've done and skipped and always offers the next one. There is no calendar: the weekdays in a plan are a guide, not a deadline.

## Quick answers

| Question | Answer |
|---|---|
| Why can I only start one workout? | Plans are ridden **in order**: only the next workout starts from the plan. Anything can still be ridden as a free ride from **Workouts**. |
| I rode a plan workout from Workouts. Does it count? | No. Free rides go to your history but never change plan progress. |
| I switched plans. Is my progress gone? | No. Each plan keeps its own progress; switch back any time. |
| My folder shows as a collection | It spans fewer than two weeks. Use the folder's **⋯ → Use as plan**. |
| Hard rides are back to back, or a whole week is on day 1 | Plan page **⋯ → [Rebalance plan…](#rebalance-a-plan)** |
| How do I start over? | Plan page **⋯ → Reset progress…** |

## Starting a plan

Open a plan from **Plans** and press **Start plan**. It becomes the active plan, and the home screen shows **Up next** with the workout's profile, duration and TSS. Only one plan is active at a time; starting another keeps the old plan's progress.

What counts as a plan, and how the order comes from the file names: [The workouts folder](/getting-started/library#plan-or-collection).

## Riding through it

| Action | Effect |
|---|---|
| Finish a workout | It is marked **done**, and the summary offers **Start next now**. |
| **Skip** | Marks the next workout skipped and moves on. **Undo skip** brings it back. |
| End early | Choose **Save as done**, **Count as skipped** or **Discard**. |
| Ride a scheduled FTP test | Accepting the result changes your FTP; later workouts use it automatically. See [Scheduled tests](#scheduled-ftp-tests). |

Targets are relative to FTP, so every workout uses your current FTP when you ride it. A plan bought for someone at 200 W fits you at 280 W.

## The plan page

<Shot name="plan" alt="Plan page of Base Builder 6wk with weeks, progress and description" />

- **Description:** the folder's Markdown file, if it has one.
- **Weeks:** each workout with week and day, profile, duration, intensity tag and TSS. Done and skipped ones are marked.
- **⋯ menu:** *Rebalance plan…*, *Reset progress…*, *Show in Finder* (Explorer, Files), *Show as collection*, *Move plan folder to Trash…*. A plan you created on this computer, in this library, also offers *Create similar plan*. Its card on **Home** carries the **Self-created** badge. A plan an AI assistant saved through [MCP](../connections/mcp.md) carries **AI-generated** instead, on every computer that shares the library. The plan filter on Home can show only either kind.

## Rebalance a plan

Some downloaded plans put a whole week on day 1, or hard rides on neighbouring days. **⋯ → Rebalance plan…** finds better days and shows every changed week before anything is saved.

- **Workouts on the same day** are spread over the week. A weekday or an order in the titles (*1.*, *2.* …) is followed. Otherwise hard rides get easier days or rest between them and the longest ride goes last.
- **Hard rides back to back**, or right after the week's longest ride, trade places with easier ones. Your riding days stay the same. Weeks with an order or weekdays in their titles are left as they are.
- **Workouts stay in their week**, and none is added, changed or removed.
- **Ridden, skipped, favorited and queued workouts keep their day**, for every rider on this computer. A finished plan can't be rebalanced.

A week where nothing better is possible stays as it is, for example two hard rides and a long one on three riding days in a row. Rebalancing renames the workout files, since the day is part of the file name. If you use the plan on another computer, copy the folder there again.

## Scheduled FTP tests

A plan can contain FTP tests, either ones you added in the [plan builder](/guide/plan-builder) or test workouts from a downloaded plan.

- **Saving a complete test** with a valid result offers to apply the new FTP. Only accepting it changes FTP.
- **Saving an incomplete test** advances the plan without changing FTP.
- **Discard** keeps the test pending; **Count as skipped** moves on.

How results are calculated and why a test can end without one: [How FTP is measured](/how-it-works/ftp-evaluation).

## Progress across computers

Done and skipped marks are part of the rider and travel with [profile sync](/how-it-works/sync). They merge per workout: if you rode Week 3 Day 2 on the laptop and Week 3 Day 3 on the desktop, both stay done.
