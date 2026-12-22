---
layout: home
title: "zwoTrainer: ride Zwift .zwo workouts in ERG mode"
titleTemplate: false
description: Ride Zwift .zwo workouts on a Bluetooth smart trainer in ERG mode, with plans, FTP tests, virtual shifting and FIT recording. Free, no account.
---

<div class="zt-home">

<section class="zt-hero">
  <span class="eyebrow"><Zones /> Free and open source</span>
  <h1>Ride your <span class="hl">.zwo</span> workouts. Here’s how.</h1>
  <p class="lead">zwoTrainer rides Zwift workouts on a Bluetooth smart trainer in ERG mode, turns folders into training plans, builds plans and workouts offline and records every ride as a FIT file. The documentation below explains how to use it and how it works underneath.</p>
  <div class="cta">
    <a class="zt-btn primary" href="./download"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v12M7 11l5 5 5-5M5 20h14"/></svg> Download</a>
    <a class="zt-btn" href="./getting-started/install">Install and first ride</a>
    <a class="zt-btn" href="./features">All features <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a>
  </div>
  <Shot name="ride" alt="The ride screen in the middle of a sweet-spot interval: live power gauge, current and next segment, workout chart" />
</section>

<div class="zt-strip">
  <div><b>Free, no account</b><span>MIT licensed, no subscription</span></div>
  <div><b>macOS · Windows · Linux</b><span>one app, signed updates</span></div>
  <div><b>Your files, your data</b><span>local JSON and FIT, no telemetry</span></div>
  <div><b>English · Deutsch · Français</b><span>the app follows your system</span></div>
</div>

<section class="zt-section">
  <span class="eyebrow">Start here</span>
  <h2>Four steps to the first interval</h2>
  <p class="lead">Install the app, point it at a folder of <code>.zwo</code> files, enter your FTP and connect the trainer. No trainer at hand? Every device dialog has a simulator.</p>
  <div class="zt-paths">
    <a class="zt-tile" href="./getting-started/install"><span class="num" style="background:var(--z2)">01</span><div><h3>Install</h3><p>Downloads for every platform, the one-time security prompt and how updates arrive.</p></div></a>
    <a class="zt-tile" href="./getting-started/library"><span class="num" style="background:var(--z3)">02</span><div><h3>The workouts folder</h3><p>How folders become plans or collections, and where to get workouts.</p></div></a>
    <a class="zt-tile" href="./connections/devices"><span class="num" style="background:var(--z4)">03</span><div><h3>Connect your devices</h3><p>Smart trainer, power meter, heart-rate strap and Zwift or OpenBikeControl controllers.</p></div></a>
    <a class="zt-tile" href="./getting-started/first-ride"><span class="num" style="background:var(--z5)">04</span><div><h3>Your first ride</h3><p>Pick a workout, pedal to start and finish with a FIT file and an upload.</p></div></a>
  </div>
</section>

<section class="zt-section">
  <span class="eyebrow">Using zwoTrainer</span>
  <h2>Everything the app does</h2>
  <p class="lead">One page per screen, in the order you meet them.</p>
  <div class="zt-tiles">
    <a class="zt-tile" href="./guide/plans"><span class="k">01 · Plans</span><h3>Follow a plan</h3><p>Ride a folder's workouts in order; done and skipped sessions are tracked and the next one is always suggested.</p><span class="go">Plans →</span></a>
    <a class="zt-tile" href="./guide/plan-builder"><span class="k">02 · Planner</span><h3>Create a plan offline</h3><p>Four to sixteen weeks around your weekdays, with recovery weeks, optional FTP tests and swaps.</p><span class="go">Create a plan →</span></a>
    <a class="zt-tile" href="./guide/workout-builder"><span class="k">03 · Builder</span><h3>Create a workout</h3><p>Generate suggestions or build block by block on a chart you can drag, then save a standard <code>.zwo</code>.</p><span class="go">Create a workout →</span></a>
    <a class="zt-tile" href="./guide/ftp-tests"><span class="k">04 · FTP tests</span><h3>Know your FTP</h3><p>Ramp, Ramp Lite, 20-minute, 8-minute and Power Profile tests. One click applies the result.</p><span class="go">FTP tests →</span></a>
    <a class="zt-tile" href="./guide/riding"><span class="k">05 · Ride</span><h3>Riding a workout</h3><p>ERG, intensity, cadence targets and the ride summary. Save your power profile as a PNG or attach it to Garmin Connect.</p><span class="go">Riding →</span></a>
    <a class="zt-tile" href="./guide/compact-view"><span class="k">06 · Compact</span><h3>Ride beside a video</h3><p>A 960 × 195 bar or a tall column with power, heart rate, cadence and the workout graph.</p><span class="go">Compact view →</span></a>
  </div>
</section>

<section class="zt-section">
  <span class="eyebrow">How it works</span>
  <h2>The rules behind the numbers</h2>
  <p class="lead">What the app sends to your trainer, how a workout gets its zone, why a test can end without an FTP and what happens when two computers sync.</p>
  <div class="zt-legend">
    <span style="--c:var(--z1)">Z1 Recovery ≤ 55 %</span><span style="--c:var(--z2)">Z2 Endurance ≤ 75 %</span><span style="--c:var(--z3)">Z3 Tempo ≤ 90 %</span><span style="--c:var(--z4)">Z4 Threshold ≤ 105 %</span><span style="--c:var(--z5)">Z5 VO2max &gt; 105 %</span>
  </div>
  <div class="zt-tiles">
    <a class="zt-tile" href="./how-it-works/erg"><span class="k">Trainer</span><h3>ERG and trainer control</h3><p>Targets every 250 ms, the trainer's power range, free-ride segments and "control not permitted".</p></a>
    <a class="zt-tile" href="./how-it-works/zones"><span class="k">Intensity</span><h3>Zones, intensity and TSS</h3><p>How a workout gets its Z-tag, how bars are coloured and what the TSS estimate counts.</p></a>
    <a class="zt-tile" href="./how-it-works/ftp-evaluation"><span class="k">Tests</span><h3>How FTP is measured</h3><p>Only measured efforts count, the 95 % rule and the formulas for CP, W′ and VO2max.</p></a>
    <a class="zt-tile" href="./how-it-works/virtual-shifting"><span class="k">Gears</span><h3>Virtual shifting</h3><p>A 24-speed drivetrain and flat-road physics turn your cadence into an ERG target.</p></a>
    <a class="zt-tile" href="./how-it-works/recording"><span class="k">Files</span><h3>Recording and FIT files</h3><p>One sample per second, a lap per segment and why Garmin sees an Edge 500.</p></a>
    <a class="zt-tile" href="./how-it-works/sync"><span class="k">Sync</span><h3>Profile sync</h3><p>Riders shared through iCloud Drive, Dropbox or Nextcloud, and how conflicts merge.</p></a>
  </div>
</section>

<section class="zt-section">
  <span class="eyebrow">Help</span>
  <h2>When something is off</h2>
  <p class="lead">Start with <a href="./help/troubleshooting">troubleshooting</a>: a table of symptoms and fixes. The <a href="./help/faq">FAQ</a> answers the "why does it…" questions, <a href="./help/pitfalls">pitfalls</a> lists the mistakes that cost people time, and the <a href="./help/glossary">glossary</a> explains ERG, FTMS, NP, TSS and friends. Building zwoTrainer yourself? See <a href="./development/">Development</a>.</p>
</section>

</div>
