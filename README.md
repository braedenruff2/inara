# Inara

A story-writing app for Kristel's iPhone, built and improved by Braeden's Claude autopilot.
Started 2 Dec 2026 from her wishes: "Same thing as Wattpad where you can move chapters where you want, better
organization for characters", a button to start a new story, a new-chapter button inside a story, moving between
chapters, a "Notes for autopilot" section so she can shape the app with feedback, and updates that arrive by themselves.

It is a web app she adds to her Home Screen (Safari > Share > Add to Home Screen): own icon, full screen, works
offline, updates itself. (2 Dec: first built as an Android app; she has an iPhone, and a real iPhone app would need a Mac
and a paid Apple developer account, so Braeden and Kristel chose the Home Screen web app. The Android version is in
_to_delete/android-version-2026-12-02 on the PC.)

## What it does (version 0.2, Dec 2026)

- **Library**: all her stories, newest first, with a big **+ New story** button that opens chapter 1 ready to type.
- **Chapters**: **+ New chapter**; drag a chapter by its ≡ handle to move it anywhere (the list scrolls while
  dragging), or ⋯ > Move up / Move down / Move to place, rename, add a chapter after this one, mark done, delete (with
  Undo; deleted chapters wait 30 days in "Deleted chapters", and Undo brings back who was in them).
- **Parts** (Part One, Book Two, Act III…): chapter ⋯ > Start a part here puts that chapter and the ones after it under
  a heading (name optional: "Part 2" otherwise). Drag a chapter under another heading to move it into that part; a
  part's ⋯ renames it or removes the heading (chapters stay; Undo). The writing screen's chapter picker is grouped by
  part, export writes "Part 2: Name" headings and "Bring in a story" reads them back as parts. Stored as story.parts
  [{id,title}] + chapter.part (id or ''); parts with no chapters are dropped (core.js tidyParts).
- **Writing screen**: title + text, saves as she types, word count, **‹ Prev / Next ›**, a chapter picker to jump
  anywhere, **+ New chapter** at the end of the story. It follows the keyboard (visualViewport).
- **Characters**: grouped by role (Main, Supporting, Minor, Other): name, age, looks, personality, backstory, what
  they want, notes, which chapters they're in. While writing, ☺ shows who's in the chapter (tick them) and a tap on a
  name shows their details. Search once there are more than 5.
- **Details**: title, genre, description, plot notes; share/save the story as a text file; delete the story (30 days in
  "Recently deleted").
- **Writing tools** (⋯ on the writing screen): find & replace across the story (whole words / capitals, Undo), "Next"
  match, focus mode (only the text; Done brings the bars back), word goals per chapter (shown as 1,240 / 2,000) and per
  day (words written today; a note when the goal is reached), chapter notes, split the chapter at the cursor (Undo).
  Each chapter reopens where she left off (cursor + scroll, kept on the phone).
- **Organising**: chapter ⋯ > Chapter notes, Duplicate, Join with the next chapter (Undo); story Details > Status
  (Ongoing / On hold / Complete) and a cover colour, both shown on the library.
- **Characters, more**: a photo (tap the avatar; cropped and shrunk, kept in backups); "Also called" names; names found in a chapter's text are offered for ticking (☺ sheet and the
  character's page); relationships ("What is Mara to Ben?"), shown on both characters; a "Who's in which chapter" table.
- **World** tab: places, things, groups and lore ("Add a place, thing…": kind + name), each with also-called names,
  "About it", notes and the chapters it's in (chapters whose text names it are offered for ticking: whole name or an
  also-called name, with capitals). Delete with Undo / Deleted items. Stored as story.world [{id, kind, name, aka,
  about, notes, chapters}]; chapter split/duplicate/join/delete keep its ticks like characters' (core.js holders()).
- **Bring in a story** (library, below the stories): a .txt file becomes a new story, split into chapters at lines like
  "Chapter 3", "CHAPTER THREE: Title", "Kabanata 5", "Prologue" (Windows text files keep their quotes and accents), and at "Part Two: Name" lines into parts. Export (Details) writes "Chapter 3: Title"
  headings so an exported story comes back as the same chapters.
- **Saving safety**: a dropped database connection is reopened; a failed save shows "Not saved" and retries every few
  seconds and when she leaves the app; updates only switch when everything is saved; a restore (or saving over stories
  that couldn't be opened) stops if the safety copy can't be made; copies before a restore / of damaged data are kept.
- **Notes for autopilot** (✎ on every screen): Idea / Feature / Bug / Wording + text. Status: "Not sent yet" ->
  "Sent" (included in a backup she shared) -> "Answered" (the update that handled it shows the builder's reply).
- **Settings**: Light / Warm paper / Dark, writing text size (16-28: smaller makes the iPhone zoom), Book or Plain
  font; **Back up & send notes**; restore from a backup file; earlier copies on the phone; version + "Update now".
- Reminders on the library: notes waiting to be sent; no backup for 3+ days after changes; "add to Home Screen" when
  opened in Safari on an iPhone (Safari and the Home Screen app keep separate storage).

## Where her data lives (private)

- On the iPhone: IndexedDB of the Home Screen app (store.js; localStorage only if IndexedDB fails). Every save
  replaces the whole library in one transaction. The first save of a new day keeps the previous day's last version
  (14 days); a copy is kept before every restore and of anything that couldn't be opened ("damaged").
- Backups: **Back up & send notes** makes `inara-backup-YYYY-MM-DD-HHMM.json` and opens the share sheet; she saves it
  to the shared Google Drive folder "inara (kristel)" (Braeden's G:\My Drive\inara (kristel); Save to Files > Google Drive >
  inara (kristel), or the Drive app).
- **Never** in this folder or on GitHub. This folder is public (GitHub Pages): no story text, no notes' words.

## How the autopilot gets her notes

The newest `inara-backup-*.json` in the shared Drive folder (Google Drive connector, search the title "inara-backup")
has `notes` first (`{id, at, where, tag, text, edited?}`), then `library` (her stories). Read **only `notes`**; never
read, copy or log the stories. Answer a handled note in `app/www/replies.js`:
`"<note id>": { v: "<version>", at: "<ISO time>", text: "..." }` (a short plain reply about what changed; never her
words). The next published version carries it to her phone.

## Test, release, publish

- Tests: `NODE_PATH=$(npm root -g) REQUIRE_ALL=1 node tests/run-all.cjs` (unit: core.js; e2e: the real app in Chromium
  at phone size from a local server, incl. IndexedDB, daily copies, backups through a stubbed share sheet, restore,
  a damaged save, offline start and the update flow, and a check that sw.js lists every file).
- Release: `node tools/release.cjs` stamps the version (0.2.YYYYMMDD.HHMM) in version.js and sw.js and rebuilds the
  offline file list. Then run the tests again. Any change to app/www needs a release, or phones keep the old version.
- Publish: the "Inara publish" scheduled task (made by **Put Inara online.bat**) pushes this folder to
  github.com/braedenruff2/inara every 15 minutes; GitHub Pages serves it at https://braedenruff2.github.io/inara/
  (root index.html forwards to app/www/). Only put changes here that pass the tests.
- On the phone, sw.js fetches the new version in the background; it is switched on when she leaves the app (after
  saving) or with Settings > Update now, then the app reloads and says "Inara was updated to ...".

## First setup (Braeden)

1. Double-click **Put Inara online.bat** (once) and follow it: GitHub repo "inara" (public), automatic upload, then
   turn on GitHub Pages (Deploy from a branch, main, / root).
2. On Kristel's iPhone, in Safari: https://braedenruff2.github.io/inara/ > Share > **Add to Home Screen**, then open
   Inara from its icon (write there, not in Safari).
3. Done 2 Dec: Google Drive folder "inara (kristel)" shared with her as Editor; on her iPhone install Google Drive
   (it appears in Files). Her backups (and notes) go there with **Back up & send notes**.

## Files

- `app/www/`: index.html, style.css, core.js (data rules, unit-tested), store.js (IndexedDB), app.js (screens,
  backups, updates), replies.js (answers to her notes), version.js, sw.js (offline + updates), manifest.webmanifest,
  icons/.
- `tests/` (unit.cjs, e2e.cjs, lib/server.cjs, run-all.cjs), `tools/release.cjs`, `tools/publish.bat` (+ .vbs),
  `Put Inara online.bat`, `index.html` (forwards to the app), `.nojekyll`.
