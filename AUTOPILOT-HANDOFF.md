# Autopilot handoff (cloud run, 2-3 Dec 2026): copy into the Claude Autopilot folder, then delete this file

This cloud run could not reach the PC folder or push to the autopilot repo, so its records travel with this branch.
The next run that can reach the PC: (1) merge this branch into Desktop\inara (see the brief priorities below);
(2) append "For logs\inara.md" to the Claude Autopilot folder's logs\inara.md; (3) replace the brief's
"## Priorities" section in projects\inara.md with the one below; (4) add "For CHANGELOG.md" under the Inara section
of CHANGELOG.md; (5) in focus.md, replace the old Android setup question for Inara with the one below; (6) delete this
file (git rm) so it doesn't stay in the public repo / website.

## For logs\inara.md

- 2026-12-02 19:43-20:10 AST (scheduled run, cloud): device_bash not available and the connected folders weren't
  attached, so the PC folder couldn't be read or written. Inara has a cloud copy (github.com/braedenruff2/inara,
  "Inara" commit 23:26 UTC = he ran Put Inara online.bat). Worked in a cloud clone on branch autopilot-cloud (NOT main:
  main is what publish.bat merges into Desktop\inara and what GitHub Pages serves; hard rules only allow the PC folder).
  No Drive backups yet (search "inara-backup": none) -> no notes from her.
- Subagent review of the PWA (store.js/app.js/sw.js), 9 findings, all fixed, each with a failing-then-passing test:
  bug: dropped IndexedDB connection (iOS background) made every later save fail until relaunch / cause: dbp cached
  forever, no onclose / fixed: forget on close/versionchange, retry the transaction once / test: e2e "storage trouble".
  bug: failed save showed a 2.6 s toast then "Saving…", hide-time flush didn't retry / fixed: dirty flag, persistent
  "Not saved", retry every 4 s and on hide / test: e2e. bug: update could reload with unsaved text / fixed: applyUpdate
  and controllerchange reload only when save returned '' and nothing is dirty (else reload on next hide). bug: restore
  went ahead when the before-restore copy failed (full phone) / fixed: keepCopy returns '!ERR'; restore aborts with a
  toast / test: e2e. bug: saving over a damaged library set keptDamaged even if the copy failed / fixed: save stops.
  bug: IndexedDB open failure silently switched to localStorage with an empty library / fixed: open has a 5 s timeout,
  is retried (never cached on failure); load() retries 3x then shows the "couldn't be opened" warning; localStorage only
  when indexedDB doesn't exist; a newer localStorage state (from old fallback) wins on load / test: e2e. bug:
  localStorage fallback stopped saving when daily copies filled it / fixed: library written first, daily copies
  optional. bug: prune deleted before-restore/damaged copies after 14 days / fixed: prune only daily copies / test: e2e.
  bug: a failed share sheet marked the backup as sent / fixed: download without marking, double-tap guard / test: e2e.
  bug: "Saved" could show while newer changes waited / fixed: label from dirty/timer state.
- New (all with unit + e2e tests): writing tools sheet (⋯): find & replace across the story (whole words, capitals,
  Undo), Next match (scrolls the textarea to it), focus mode, words per chapter goal (footer "1,240 / 2,000 words"),
  words today + daily goal (net words, toast when reached), chapter notes, split at the cursor (Undo while both parts
  unchanged); cursor+scroll per chapter in localStorage (inara.pos); chapter menu: Chapter notes, Duplicate, Join with
  the next chapter (Undo); Details: Status + cover colour (library card stripe + chip); characters: "Also called",
  names found in the text (☺ sheet "Tick all", character page "Tick them", "named here"), relationships both ways,
  "Who's in which chapter" table (#/s/<id>/grid). Word matching now uses Unicode letters (\p{L}), so “quotes” and
  emoji are not words.
- Tests: unit 17, e2e 18, all pass. Release stamp 0.2.20261203.0005 on the branch.
- Also: "Bring in a story from a text file" (library): .txt split into chapters at Chapter/Kabanata/Part/Prologue/
  Epilogue lines (numbers, roman numerals, number words), title line dropped only if it equals the title, Windows-1252
  fallback when UTF-8 decoding gives U+FFFD. Tests: unit + e2e.
- Second subagent review (today's diff), 6 findings fixed: bug: a newer localStorage state replaced the IndexedDB
  library with no copy / fixed: IndexedDB wins, the localStorage one is kept as "found in older storage" copy and removed
  / test: e2e. bug: Undo of Replace all / Join threw away text typed after it / fixed: undo only if those chapters are
  unchanged since (replaceUndo -1, unmerge false + toast) / test: unit. bug: focus mode hid "Not saved" / fixed: the Done
  button says "Not saved" / test: e2e. bug: restore ignored a failed save before the safety copy / fixed: aborts. bug:
  import garbled Windows text and dropped a short first line / fixed / tests. Grid taps update one square (no full
  redraw); localStorage fallback writes deletes -> library -> copies. Not done: tagged copies (before restore, damaged,
  found) are never pruned automatically; Settings > Earlier copies now has Delete for them (daily ones expire).
- Character photo: tap the avatar on a character's page > pick from Photos; centre-cropped to 320 px JPEG (<150 KB,
  stored in the character, so it's in backups); validate() keeps only data:image/jpeg base64 (no SVG/other). Settings >
  Earlier copies: Delete for tagged copies.
- Tests: unit 19, e2e 19, all pass. Release stamp on the branch: see app/www/version.js.
- Next: merge the branch into Desktop\inara when the PC answers (brief priority 2); then brief priorities 3-8.

## For projects\inara.md

## Priorities (update as they change)
1. Her notes (above), once she's using it. Until the first note arrives: the next items.
2. FIRST, if the PC is reachable (device_bash): bring branch autopilot-cloud of github.com/braedenruff2/inara into
   Desktop\inara: `git fetch origin && git merge origin/autopilot-cloud` (fast-forward expected; if the folder has
   newer local changes, merge, re-run the tests, `node tools/release.cjs`, tests again), then let "Inara publish" put it
   online (or run tools\publish.bat). After that, delete nothing: just leave the branch. Also move the Android leftovers
   into _to_delete (see "How it's built").
   If the PC is NOT reachable: keep working in a cloud clone on that same branch (never main), push the branch.
3. Writing comfort still open: undo/redo across chapter switches (own undo stack per chapter), a "typewriter" scroll
   that keeps the line being typed in the middle, quick character insert (names list above the keyboard).
4. Organisation: parts/acts that group chapters, tags on stories, a cover image (from her photos, kept on the phone),
   sorting the library (recent / title / status).
5. Characters: custom fields, character arcs per chapter.
6. World-building: places, items, timeline; a story bible screen.
7. Safety: import a .txt/.docx as chapters, export as .epub/.docx; a "Not saved" banner test on a real iPhone.
8. Bug hunting and tests per focus.md standing instructions. Not yet checked on a real iPhone: the drag on the touch
   screen, the keyboard + writing screen, the share sheet to Google Drive, Add to Home Screen + offline + update,
   find & replace selecting text (Safari), focus mode with the notch/home bar.

Done 2 Dec (cloud run, branch autopilot-cloud, 0.2.20261203.0005): subagent review of the PWA (9 findings, all fixed
with tests), find & replace, focus mode, goals, cursor/scroll per chapter, chapter notes, duplicate, split/join,
story status + cover colour, character "also called", names found in the text, relationships, who's-where table.

## For CHANGELOG.md (Inara section, newest first)

### 2 Dec 2026, evening (version in app/www/version.js on this branch, waiting to go online)
- Writing tools on the writing screen: find & replace across a whole story (with Undo), a focus mode that hides
  everything but the text, word goals per chapter and per day (with a "goal reached" note), and private notes per
  chapter.
- Each chapter reopens exactly where she left off. She can split a chapter where the cursor is, join it with the next
  one, or duplicate it, all with Undo.
- Stories get a status (Ongoing, On hold, Complete) and a cover colour, shown in the library.
- She can bring in a story she already wrote: a text file becomes a new story, split into chapters automatically.
- Characters can have a photo from her phone's pictures.
- Characters: nicknames, a hint when a character is named in a chapter but not ticked (one tap to tick), relationships
  between characters, and a table of who is in which chapter.
- Fixed: saving is much harder to break. If the iPhone drops the app's storage in the background, it reconnects; if a
  save fails it says "Not saved" and keeps retrying; an update never restarts the app with unsaved writing; a restore
  stops if it can't keep a copy of what's there.

## For focus.md (Questions; replaces the 2 Dec 16:30 UTC Android setup question)

- (2026-12-03 00:10 UTC, Inara) The repo is online. Left to do: turn on GitHub Pages (repo Settings > Pages > Deploy
  from a branch: main, / root), then on her iPhone open https://braedenruff2.github.io/inara/ in Safari > Share > Add to
  Home Screen, and share a Google Drive folder "Inara" with her (her backups + notes go there). Also: when a run can't
  reach the PC, may it put Inara changes straight on the main branch (they then go live after the tests pass)? Until
  you say so, cloud runs keep them on the "autopilot-cloud" branch.
