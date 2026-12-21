# Workout builder

**Scope** — Offline generation, single-workout editing, drafts and safe saves.

**Related knowledge** — [Entry point](../../AGENTS.md) · [Design](../../DESIGN.md#single-workout-builder) · [Generator source and refresh](../../docs-site/development/workout-builder.md#source-and-updates) · [ZWO limits](library.md#zwo-parsing) · [Planner](planner.md)

## Rules and decisions

### Generation and drafts

Keep the [builder view](../../ui/js/views/builder.js) and its engine off the startup path. An input change invalidates suggestions even while the engine loads. Submit the minutes field as `durMin` and update its slider only with valid values. Offer focus areas for automatic type selection. Preserve the editable workout name when suggesting a main-set title.

[Drafts](../../ui/js/builder/drafts.js) keep the latest snapshot per rider in memory, even after a successful storage write. Persist only the document and `editing` flag. A source revision from a previous session cannot authorize an overwrite. Show the copy notice for legacy drafts with no flag and confirm replacement even if storage is unreadable.

Detach sources on folder changes, including while the editor is closed. Resume as a copy if the library disappears or the source belongs to a plan. Consume an edit route once so a Settings redraw cannot reopen the file.

### Editor

Keep `p0` and `p1` as FTP fractions and round for display. Merge preferences into `settings.builder` so changing generator options preserves units and axis. Changing axes redraws matching controls without adding history or altering drafts.

In the [editor](../../ui/js/builder/editor.js), choose the gesture at pointer down. Ctrl or Command moves the parent block using list ordering. For value changes, capture the original outline and pointer scale before redraw. Preview on a separate document. Commit once on a valid release. Escape, cancellation and lost capture restore selection and document.

### Saving

The [Rust writer](../../src-tauri/src/builder.rs) targets direct children of My Workouts. Resolve actual folder spelling with `local_folder` and check plan membership using the source folder ID. Imports and linked files remain copy-only.

Preserve revision checks before and after publication. Use [exclusive publication](../../src-tauri/src/publish.rs) when hard links are unavailable. A competing destination must survive both save and rollback. Preserve recovery paths on late edits or failed cleanup and surface them to the rider. Serialize the crash recovery sweep with publication so it cannot take an in-progress backup.

Save and ride uses the workout parsed from saved XML even when rescanning fails. See the [file format](../../docs-site/development/workout-builder.md#single-workout-file-format).

## Pitfalls

- Validate XML 1.0 text before trimming. Trimming can hide illegal whitespace. Match `invalidXml` in the [model](../../ui/js/builder/model.js) with `valid_xml_text` in Rust.
- Keep message edits local until confirmation. A delay-only edit preserves line breaks. Preview may retain chart geometry with an invalid cue. Saving requires nonblank text and `0 ≤ offset < step duration`.
- Keep repetitions with individual cues separate. Reset grouping indices on structural edits and history restores. Expand checked repetitions into independent steps in a single-level group. Sawtooth remains a repeated ramp with grouping preserved in the editor comment.

## Verification

Run [model tests](../../scripts/builder.test.mjs), Rust builder tests and the relevant [browser checks](../../docs-site/development/testing.md#browser-tests). For save changes exercise external edits, failed rollback and rescan failure.
