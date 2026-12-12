/* Inara's data and rules, with no screen code, so they can be unit-tested in Node (tests/unit.cjs).
   Everything lives in one state object: stories (each with chapters, characters and its own trash), the
   "Notes for autopilot", deleted stories, and settings. validate() cleans anything loaded from storage or a backup
   so a damaged file can never break the app or lose the readable parts. */
(function (root) {
  'use strict';
  var VERSION = 1;
  var ROLES = ['Main', 'Supporting', 'Minor', 'Other'];
  var NOTE_TAGS = ['Idea', 'Feature', 'Bug', 'Wording'];
  var STATUSES = ['Draft', 'Done'];
  var MAX_PHOTO = 200000;
  var STORY_STATUSES = ['', 'Ongoing', 'On hold', 'Complete'];
  var COVERS = ['', 'plum', 'rose', 'teal', 'amber', 'blue', 'green', 'red', 'slate'];
  var MAX_NOTE = 4000;
  var MAX_NOTES = 300;
  var TRASH_DAYS = 30;
  var CHAR_FIELDS = ['name', 'aka', 'role', 'age', 'look', 'personality', 'backstory', 'goals', 'notes'];
  // the story's world: places, things (objects, ships, swords…), groups (families, schools, gangs) and lore (rules, history)
  var WORLD_KINDS = ['Place', 'Thing', 'Group', 'Lore'];
  var WORLD_FIELDS = ['name', 'aka', 'about', 'notes'];

  var seq = 0;
  function newId(prefix, now) {
    var t = (now ? now.getTime() : Date.now()).toString(36);
    var r = Math.floor(Math.random() * 1679616).toString(36);
    return (prefix || 'x') + t + r + (++seq).toString(36);
  }
  function iso(now) { return (now || new Date()).toISOString(); }
  function str(v, max) { return typeof v === 'string' ? (max ? v.slice(0, max) : v) : ''; }
  function isDate(v) { return typeof v === 'string' && !isNaN(Date.parse(v)); }
  /* Ids go into the page's HTML and selectors: anything loaded from a file is kept to letters, digits, _ and - (the
     app's own ids already are), the same way everywhere it is used, so links between things still match. */
  function safeId(v) { return typeof v === 'string' ? v.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60) : ''; }
  function safeIds(a) { return Array.isArray(a) ? a.filter(function (x) { return typeof x === 'string' && x; }).map(safeId) : []; }
  function clampIndex(i, n) { i = Math.round(Number(i)); if (isNaN(i)) i = n; return Math.max(0, Math.min(n, i)); }

  function defaults() {
    return { v: VERSION, stories: [], deleted: [], notes: [], settings: { theme: 'light', size: 18, font: 'serif' } };
  }

  // ---------------------------------------------------------------- words
  // letters and digits of any language (not punctuation like “ ” …)
  var WORDCH = '\\p{L}\\p{N}\\p{M}_', HAS_WORD = /[\p{L}\p{N}]/u;
  function wordCount(text) {
    var m = String(text || '').match(/[^\s—–]+/g);
    if (!m) return 0;
    var n = 0;
    for (var i = 0; i < m.length; i++) if (HAS_WORD.test(m[i])) n++;
    return n;
  }
  function storyWords(s) {
    var n = 0;
    (s && s.chapters || []).forEach(function (c) { n += wordCount(c.body); });
    return n;
  }

  // ---------------------------------------------------------------- stories
  function findStory(state, id) {
    for (var i = 0; i < state.stories.length; i++) if (state.stories[i].id === id) return state.stories[i];
    return null;
  }
  function touch(s, now) { s.updated = iso(now); }

  function addStory(state, title, now) {
    now = now || new Date();
    var s = {
      id: newId('s', now), title: String(title || '').trim().slice(0, 200) || 'Untitled story',
      blurb: '', genre: '', plot: '', chapterGoal: 0, status: '', cover: '', created: iso(now), updated: iso(now),
      chapters: [], characters: [], trash: [], parts: [], world: []
    };
    state.stories.unshift(s);
    addChapter(s, '', null, now);
    return s;
  }

  /* Deleted stories wait 30 days in "Recently deleted" before they go for good. */
  function deleteStory(state, id, now) {
    var s = findStory(state, id);
    if (!s) return false;
    state.stories = state.stories.filter(function (x) { return x.id !== id; });
    state.deleted.unshift({ at: iso(now), story: s });
    return true;
  }
  function restoreStory(state, id) {
    for (var i = 0; i < state.deleted.length; i++) {
      if (state.deleted[i].story.id === id) {
        var s = state.deleted[i].story;
        state.deleted.splice(i, 1);
        state.stories.unshift(s);
        return s;
      }
    }
    return null;
  }
  /* Removes trash older than 30 days (stories, chapters, characters). Returns how many went. */
  function purgeOld(state, now) {
    var limit = (now || new Date()).getTime() - TRASH_DAYS * 864e5, n = 0;
    var keep = state.deleted.filter(function (d) { return Date.parse(d.at) >= limit; });
    n += state.deleted.length - keep.length;
    state.deleted = keep;
    state.stories.forEach(function (s) {
      var k = s.trash.filter(function (t) { return Date.parse(t.at) >= limit; });
      n += s.trash.length - k.length;
      s.trash = k;
    });
    return n;
  }

  function sortedStories(state) {
    return state.stories.slice().sort(function (a, b) { return a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0; });
  }

  // ---------------------------------------------------------------- chapters
  function chapterIndex(s, cid) {
    for (var i = 0; i < s.chapters.length; i++) if (s.chapters[i].id === cid) return i;
    return -1;
  }
  function findChapter(s, cid) { var i = chapterIndex(s, cid); return i < 0 ? null : s.chapters[i]; }
  /* A chapter's shown name: its title, or "Chapter N" by where it sits now. */
  function chapterLabel(s, c) {
    var i = chapterIndex(s, c.id);
    return c.title && c.title.trim() ? c.title.trim() : 'Chapter ' + (i + 1);
  }
  /* New chapter at the end, or right after the chapter `afterId`. */
  function addChapter(s, title, afterId, now) {
    now = now || new Date();
    var c = { id: newId('c', now), title: String(title || '').slice(0, 200), body: '', notes: '', status: 'Draft', part: '', created: iso(now), updated: iso(now) };
    var at = afterId ? chapterIndex(s, afterId) + 1 : s.chapters.length;
    if (at <= 0) at = s.chapters.length;
    s.chapters.splice(at, 0, c);
    c.part = neighbourPart(s, at);
    touch(s, now);
    return c;
  }
  /* Moves a chapter from one place to another (both 0-based; `to` is where it ends up). It joins the part it lands
     in: `part` when given (the list knows which part heading it was dropped under), else the part of the chapter now
     before it (or after it, at the top). */
  function moveChapter(s, from, to, part) {
    var n = s.chapters.length;
    if (from < 0 || from >= n) return false;
    to = clampIndex(to, n - 1);
    var c = s.chapters[from];
    if (from === to) {
      if (typeof part !== 'string' || !partExists(s, part) || part === (c.part || '')) return false;
      c.part = part; tidyParts(s); touch(s); return true;
    }
    s.chapters.splice(from, 1);
    s.chapters.splice(to, 0, c);
    c.part = typeof part === 'string' && partExists(s, part) ? part : neighbourPart(s, to);
    tidyParts(s);
    touch(s);
    return true;
  }

  // ---------------------------------------------------------------- parts (Part One, Act II…: headings that group chapters)
  /* s.parts = [{ id, title }]; a chapter's `part` is a part id or ''. A part is the chapters that carry its id; the list
     shows its heading above the first of them. */
  function partExists(s, id) { return id === '' || (s.parts || []).some(function (p) { return p.id === id; }); }
  function findPart(s, id) { var ps = s.parts || []; for (var i = 0; i < ps.length; i++) if (ps[i].id === id) return ps[i]; return null; }
  /* The part a chapter at place `at` belongs with: the one before it, or (at the top) the one after it. */
  function neighbourPart(s, at) {
    var prev = s.chapters[at - 1], next = s.chapters[at + 1];
    return prev ? prev.part || '' : next ? next.part || '' : '';
  }
  /* Keeps parts tidy: chapters' links to parts that don't exist are dropped; chapters without a part only at the top
     (one after a part's chapters belongs to that part, since that's where it shows); each part one unbroken run (a
     later stray run joins the part before it); parts no chapter is in are dropped; parts sorted by where they start. */
  function tidyParts(s) {
    if (!Array.isArray(s.parts)) s.parts = [];
    var first = {}, prev = '';
    s.chapters.forEach(function (c, i) {
      if (c.part && !findPart(s, c.part)) c.part = '';
      if (!c.part && prev) c.part = prev;
      else if (c.part && c.part !== prev && (c.part in first)) c.part = prev;
      if (c.part && !(c.part in first)) first[c.part] = i;
      prev = c.part || '';
    });
    s.parts = s.parts.filter(function (p) { return p.id in first; }).sort(function (a, b) { return first[a.id] - first[b.id]; });
  }
  /* The heading shown for a part: its title, or "Part N" by its order. */
  function partLabel(s, p) {
    if (p.title && p.title.trim()) return p.title.trim();
    return 'Part ' + ((s.parts || []).indexOf(p) + 1);
  }
  /* Starts a new part at a chapter: it and the chapters after it that were in the same part as it move to the new one. */
  function startPart(s, cid, title, now) {
    var i = chapterIndex(s, cid); if (i < 0) return null;
    var old = s.chapters[i].part || '';
    if (old && chapterIndex(s, cid) === firstChapterOf(s, old)) { // already the start of a part: just rename it
      var ex = findPart(s, old);
      if (typeof title === 'string' && title.trim()) ex.title = title.trim().slice(0, 200);
      touch(s, now); return ex;
    }
    var p = { id: newId('g', now), title: String(title || '').trim().slice(0, 200) };
    s.parts.push(p);
    for (var k = i; k < s.chapters.length && (s.chapters[k].part || '') === old; k++) s.chapters[k].part = p.id;
    tidyParts(s); touch(s, now);
    return p;
  }
  function firstChapterOf(s, pid) { for (var i = 0; i < s.chapters.length; i++) if (s.chapters[i].part === pid) return i; return -1; }
  function renamePart(s, pid, title, now) {
    var p = findPart(s, pid); if (!p) return null;
    p.title = String(title || '').trim().slice(0, 200); touch(s, now); return p;
  }
  /* Removes a part heading: its chapters stay where they are and join the part before (or none). */
  function removePart(s, pid, now) {
    var i = firstChapterOf(s, pid); if (i < 0 && !findPart(s, pid)) return false;
    var to = i > 0 ? s.chapters[i - 1].part || '' : '';
    s.chapters.forEach(function (c) { if (c.part === pid) c.part = to; });
    s.parts = s.parts.filter(function (p) { return p.id !== pid; });
    tidyParts(s); touch(s, now);
    return true;
  }
  /* Undo of removePart: the part comes back with its id and name, with the chapters that were in it. */
  function restorePart(s, part, members, now) {
    if (!part || findPart(s, part.id)) return false;
    var ids = (members || []).filter(function (id) { return chapterIndex(s, id) >= 0; });
    if (!ids.length) return false;
    s.parts.push({ id: part.id, title: part.title || '' });
    ids.forEach(function (id) { findChapter(s, id).part = part.id; });
    tidyParts(s); touch(s, now);
    return !!findPart(s, part.id);
  }
  /* The chapter list in groups for the screen: [{ part (or null), chapters: [{ c, i }] }] — a new group wherever the
     part changes. */
  function chapterGroups(s) {
    var out = [], cur = null;
    s.chapters.forEach(function (c, i) {
      var pid = c.part || '';
      if (!cur || cur.pid !== pid) { cur = { pid: pid, part: pid ? findPart(s, pid) : null, chapters: [] }; out.push(cur); }
      cur.chapters.push({ c: c, i: i });
    });
    return out;
  }
  function deleteChapter(s, cid, now) {
    var i = chapterIndex(s, cid);
    if (i < 0) return false;
    var c = s.chapters.splice(i, 1)[0], cast = [];
    holders(s).forEach(function (ch) {
      if (ch.chapters.indexOf(cid) >= 0) cast.push(ch.id);
      ch.chapters = ch.chapters.filter(function (x) { return x !== cid; });
    });
    var tp = c.part ? findPart(s, c.part) : null, solo = !!tp && !s.chapters.some(function (x) { return x.part === c.part; });
    var entry = { kind: 'chapter', at: iso(now), index: i, item: c, cast: cast };
    if (solo) { entry.partTitle = tp.title; entry.partSolo = true; } // it was the part's only chapter: Undo brings the part back
    s.trash.unshift(entry);
    tidyParts(s);
    touch(s, now);
    return true;
  }
  function updateChapter(s, cid, patch, now) {
    var c = findChapter(s, cid);
    if (!c) return null;
    var changed = false;
    if (typeof patch.title === 'string' && patch.title !== c.title) { c.title = patch.title.slice(0, 200); changed = true; }
    if (typeof patch.body === 'string' && patch.body !== c.body) { c.body = patch.body; changed = true; }
    if (typeof patch.notes === 'string' && patch.notes !== (c.notes || '')) { c.notes = patch.notes; changed = true; }
    if (STATUSES.indexOf(patch.status) >= 0 && patch.status !== c.status) { c.status = patch.status; changed = true; }
    if (changed) { c.updated = iso(now); touch(s, now); }
    return c;
  }
  /* A copy of a chapter right after it ("… (copy)"), with the same characters ticked. */
  function duplicateChapter(s, cid, now) {
    var c = findChapter(s, cid); if (!c) return null;
    var n = addChapter(s, c.title.trim() ? (c.title.trim() + ' (copy)').slice(0, 200) : '', cid, now);
    n.body = c.body; n.notes = c.notes || '';
    holders(s).forEach(function (ch) { if (ch.chapters.indexOf(cid) >= 0) ch.chapters.push(n.id); });
    return n;
  }
  /* Splits a chapter at a place in its text: what follows becomes a new chapter right after it (same characters).
     Returns the new chapter, or null if one of the two parts would be empty. */
  function splitChapter(s, cid, at, now) {
    var c = findChapter(s, cid); if (!c) return null;
    at = clampIndex(at, c.body.length);
    // never cut an emoji (surrogate pair) in half
    if (at > 0 && at < c.body.length && /[\uD800-\uDBFF]/.test(c.body[at - 1]) && /[\uDC00-\uDFFF]/.test(c.body[at])) at--;
    var first = c.body.slice(0, at).replace(/\s+$/, ''), rest = c.body.slice(at).replace(/^\s+/, '');
    if (!first || !rest) return null;
    var n = addChapter(s, '', cid, now);
    c.body = first; c.updated = iso(now);
    n.body = rest;
    holders(s).forEach(function (ch) { if (ch.chapters.indexOf(cid) >= 0) ch.chapters.push(n.id); });
    return n;
  }
  /* Undoes splitChapter: only while neither part was changed since (returns false otherwise). */
  function unsplit(s, cid, newId, whole, now) {
    var c = findChapter(s, cid), n = findChapter(s, newId);
    if (!c || !n || chapterIndex(s, newId) !== chapterIndex(s, cid) + 1) return false;
    var first = whole.slice(0, whole.length - n.body.length).replace(/\s+$/, '');
    if (c.body !== first || whole.slice(whole.length - n.body.length) !== n.body || n.title || n.notes) return false;
    s.chapters.splice(chapterIndex(s, newId), 1);
    // whoever was ticked only for the split-off part (ticked after the split) stays ticked for the whole chapter
    holders(s).forEach(function (ch) {
      if (ch.chapters.indexOf(newId) >= 0 && ch.chapters.indexOf(cid) < 0) ch.chapters.push(cid);
      ch.chapters = ch.chapters.filter(function (x) { return x !== newId; });
    });
    c.body = whole; c.updated = iso(now); touch(s, now);
    return true;
  }
  /* Adds the next chapter's text to the end of this one; the next chapter goes to Deleted chapters. Returns what
     unmerge() needs, or null if there is no next chapter. */
  function mergeWithNext(s, cid, now) {
    var c = findChapter(s, cid), i = chapterIndex(s, cid), next = s.chapters[i + 1];
    if (!c || !next) return null;
    var undo = { cid: cid, body: c.body, notes: c.notes || '', nextId: next.id };
    var nb = next.title.trim() && next.body ? next.title.trim() + '\n\n' + next.body : next.body;
    c.body = [c.body.replace(/\s+$/, ''), nb.replace(/^\s+/, '')].filter(Boolean).join('\n\n');
    if (next.notes) c.notes = [c.notes || '', next.notes].filter(Boolean).join('\n\n');
    undo.added = [];
    holders(s).forEach(function (ch) { if (ch.chapters.indexOf(next.id) >= 0 && ch.chapters.indexOf(cid) < 0) { ch.chapters.push(cid); undo.added.push(ch.id); } });
    c.updated = iso(now);
    undo.after = c.body;
    deleteChapter(s, next.id, now);
    return undo;
  }
  function unmerge(s, undo, now) {
    var c = findChapter(s, undo.cid); if (!c) return false;
    if (undo.after != null && c.body !== undo.after) return false; // written in since: keep it
    c.body = undo.body; c.notes = undo.notes; c.updated = iso(now);
    (undo.added || []).forEach(function (pid) { var ch = findHolder(s, pid); if (ch) ch.chapters = ch.chapters.filter(function (x) { return x !== undo.cid; }); });
    restoreFromTrash(s, undo.nextId);
    touch(s, now);
    return true;
  }

  /* The chapters before and after one (null at either end). */
  function neighbours(s, cid) {
    var i = chapterIndex(s, cid);
    return { prev: i > 0 ? s.chapters[i - 1] : null, next: i >= 0 && i < s.chapters.length - 1 ? s.chapters[i + 1] : null, index: i, count: s.chapters.length };
  }

  // ---------------------------------------------------------------- the world (places, things, groups, lore)
  /* Everything that can be "in" chapters: characters and world entries (ids never clash). */
  function holders(s) { return s.characters.concat(s.world || []); }
  function findHolder(s, id) { return findCharacter(s, id) || findWorld(s, id); }
  function findWorld(s, id) { var w = s.world || []; for (var i = 0; i < w.length; i++) if (w[i].id === id) return w[i]; return null; }
  function addWorld(s, name, kind, now) {
    now = now || new Date();
    if (!Array.isArray(s.world)) s.world = [];
    var w = { id: newId('w', now), kind: WORLD_KINDS.indexOf(kind) >= 0 ? kind : 'Place', name: String(name || '').trim().slice(0, 120) || 'Unnamed',
      aka: '', about: '', notes: '', chapters: [], created: iso(now), updated: iso(now) };
    s.world.push(w);
    touch(s, now);
    return w;
  }
  function updateWorld(s, id, patch, now) {
    var w = findWorld(s, id); if (!w) return null;
    var changed = false;
    WORLD_FIELDS.forEach(function (f) {
      if (typeof patch[f] !== 'string' || patch[f] === w[f]) return;
      if (f === 'name' && !patch[f].trim()) return;
      w[f] = patch[f].slice(0, f === 'name' ? 120 : f === 'aka' ? 200 : 100000); changed = true;
    });
    if (WORLD_KINDS.indexOf(patch.kind) >= 0 && patch.kind !== w.kind) { w.kind = patch.kind; changed = true; }
    if (changed) { w.updated = iso(now); touch(s, now); }
    return w;
  }
  function setWorldIn(s, id, chapterId, on) {
    var w = findWorld(s, id);
    if (!w || chapterIndex(s, chapterId) < 0) return false;
    var has = w.chapters.indexOf(chapterId) >= 0;
    if (on && !has) w.chapters.push(chapterId);
    else if (!on && has) w.chapters = w.chapters.filter(function (x) { return x !== chapterId; });
    else return false;
    touch(s);
    return true;
  }
  /* World entries named in a chapter's text but not ticked for it. */
  function worldNamedNotTicked(s, cid) {
    var c = findChapter(s, cid); if (!c) return [];
    return (s.world || []).filter(function (w) { return w.chapters.indexOf(cid) < 0 && namedIn(c.body, w, true); });
  }
  function worldIn(s, chapterId) { return (s.world || []).filter(function (w) { return w.chapters.indexOf(chapterId) >= 0; }); }
  /* World entries by kind (in kind order, her order inside), each sorted list keeping the order she added them. */
  function groupedWorld(s) {
    return WORLD_KINDS.map(function (k) { return { kind: k, list: (s.world || []).filter(function (w) { return w.kind === k; }) }; })
      .filter(function (g) { return g.list.length; });
  }
  function deleteWorld(s, id, now) {
    var w = findWorld(s, id); if (!w) return false;
    var i = s.world.indexOf(w);
    s.world.splice(i, 1);
    s.trash.unshift({ kind: 'world', at: iso(now), index: i, item: w });
    touch(s, now);
    return true;
  }
  /* Chapters whose text names a world entry (its name or an "also called" name), ticked or not. */
  function worldMentions(s, id) {
    var w = findWorld(s, id); if (!w) return [];
    return s.chapters.filter(function (c) { return namedIn(c.body, w, true); }).map(function (c) { return c.id; });
  }

  // ---------------------------------------------------------------- characters
  function findCharacter(s, id) {
    for (var i = 0; i < s.characters.length; i++) if (s.characters[i].id === id) return s.characters[i];
    return null;
  }
  function addCharacter(s, name, role, now) {
    var ch = { id: newId('p', now), name: String(name || '').trim().slice(0, 120) || 'New character', role: ROLES.indexOf(role) >= 0 ? role : 'Main',
      aka: '', age: '', look: '', personality: '', backstory: '', goals: '', notes: '', links: [], chapters: [], created: iso(now), updated: iso(now) };
    s.characters.push(ch);
    touch(s, now);
    return ch;
  }
  function updateCharacter(s, id, patch, now) {
    var ch = findCharacter(s, id);
    if (!ch) return null;
    var changed = false;
    CHAR_FIELDS.forEach(function (f) {
      if (typeof patch[f] !== 'string' || patch[f] === ch[f]) return;
      if (f === 'role' && ROLES.indexOf(patch[f]) < 0) return;
      ch[f] = f === 'name' ? patch[f].slice(0, 120) : patch[f];
      changed = true;
    });
    if (changed) { ch.updated = iso(now); touch(s, now); }
    return ch;
  }
  // ---------------------------------------------------------------- relationships and mentions
  /* How one character relates to another ("sister", "rival", "falls for"); an empty label removes it. */
  function setLink(s, fromId, toId, label) {
    var a = findCharacter(s, fromId);
    if (!a || !findCharacter(s, toId) || fromId === toId) return false;
    a.links = (a.links || []).filter(function (l) { return l.to !== toId; });
    label = String(label || '').trim().slice(0, 80);
    if (label) a.links.push({ to: toId, label: label });
    a.updated = iso(); touch(s);
    return true;
  }
  /* Everyone linked to a character, both ways: [{ ch, label, mine }] (mine: written on this character). */
  function linksOf(s, id) {
    var me = findCharacter(s, id), out = [];
    if (!me) return out;
    (me.links || []).forEach(function (l) { var o = findCharacter(s, l.to); if (o) out.push({ ch: o, label: l.label, mine: true }); });
    s.characters.forEach(function (o) {
      if (o.id === id) return;
      (o.links || []).forEach(function (l) { if (l.to === id) out.push({ ch: o, label: l.label, mine: false }); });
    });
    return out;
  }
  /* The names to look for in the text: the full name, the first name (3+ letters) and each "also called" name. */
  function nameVariants(ch, whole) {
    var names = [], full = ch.name.trim();
    function add(n) { n = n.trim(); if (n.length >= 2 && names.indexOf(n) < 0) names.push(n); }
    if (full && full !== 'Unnamed') add(full);
    var first = full.split(/\s+/)[0];
    // (not for places and things: "The Old Mill" isn't named by every "The")
    if (!whole && first && first.length >= 3 && first !== full) add(first);
    String(ch.aka || '').split(/[,;\n]/).forEach(add);
    return names;
  }
  function namedIn(text, ch, whole) {
    var names = nameVariants(ch, whole);
    if (!names.length || !text) return false;
    var re = new RegExp('(^|[^' + WORDCH + '])(' + names.map(escRe).join('|') + ')(?=$|[^' + WORDCH + '])', 'u');
    return re.test(text); // names are matched with their capitals ("Rose", not the flower)
  }
  /* Chapters whose text names the character. */
  function mentions(s, id) {
    var ch = findCharacter(s, id); if (!ch) return [];
    return s.chapters.filter(function (c) { return namedIn(c.body, ch); }).map(function (c) { return c.id; });
  }
  /* Characters named in a chapter's text but not ticked as being in it. */
  function namedNotTicked(s, cid) {
    var c = findChapter(s, cid); if (!c) return [];
    return s.characters.filter(function (ch) { return ch.chapters.indexOf(cid) < 0 && namedIn(c.body, ch); });
  }

  /* Sets or removes (empty) a character's photo: a JPEG data URL, at most ~150 KB. */
  function setPhoto(s, id, dataUrl) {
    var ch = findCharacter(s, id); if (!ch) return false;
    if (!dataUrl) delete ch.photo;
    else if (typeof dataUrl === 'string' && dataUrl.length <= MAX_PHOTO && /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(dataUrl)) ch.photo = dataUrl;
    else return false;
    ch.updated = iso(); touch(s);
    return true;
  }

  /* Turns "appears in this chapter" on or off for a character. */
  function setAppears(s, charId, chapterId, on) {
    var ch = findCharacter(s, charId);
    if (!ch || chapterIndex(s, chapterId) < 0) return false;
    var has = ch.chapters.indexOf(chapterId) >= 0;
    if (on && !has) ch.chapters.push(chapterId);
    else if (!on && has) ch.chapters = ch.chapters.filter(function (x) { return x !== chapterId; });
    else return false;
    touch(s);
    return true;
  }
  function charactersIn(s, chapterId) {
    return s.characters.filter(function (ch) { return ch.chapters.indexOf(chapterId) >= 0; });
  }
  /* Characters grouped by role, in role order, keeping her own order inside each group. */
  function groupedCharacters(s) {
    return ROLES.map(function (r) { return { role: r, list: s.characters.filter(function (c) { return c.role === r; }) }; })
      .filter(function (g) { return g.list.length; });
  }
  /* Moves a character up or down within its role group. */
  function moveCharacter(s, id, dir) {
    var ch = findCharacter(s, id);
    if (!ch) return false;
    var same = s.characters.filter(function (c) { return c.role === ch.role; });
    var k = same.indexOf(ch), other = same[k + (dir < 0 ? -1 : 1)];
    if (!other) return false;
    var a = s.characters.indexOf(ch), b = s.characters.indexOf(other);
    s.characters[a] = other; s.characters[b] = ch;
    touch(s);
    return true;
  }
  function deleteCharacter(s, id, now) {
    var ch = findCharacter(s, id);
    if (!ch) return false;
    var i = s.characters.indexOf(ch);
    s.characters.splice(i, 1);
    s.trash.unshift({ kind: 'character', at: iso(now), index: i, item: ch });
    touch(s, now);
    return true;
  }
  function trashed(s, id) { for (var i = 0; i < s.trash.length; i++) if (s.trash[i].item.id === id) return s.trash[i]; return null; }
  function restoreFromTrash(s, itemId) {
    for (var i = 0; i < s.trash.length; i++) {
      var t = s.trash[i];
      if (t.item.id !== itemId) continue;
      s.trash.splice(i, 1);
      if (t.kind === 'world' && !Array.isArray(s.world)) s.world = [];
      var list = t.kind === 'chapter' ? s.chapters : t.kind === 'world' ? s.world : s.characters;
      var at = clampIndex(t.index, list.length);
      list.splice(at, 0, t.item);
      if (t.kind === 'chapter') {
        // back in its own part if that part is still there next to it; if it was a part's only chapter, the part
        // comes back too; otherwise it joins the part it lands in
        var own = t.item.part || '', prev = s.chapters[at - 1], next = s.chapters[at + 1];
        var inside = prev && next && (prev.part || '') === (next.part || ''); // landing in the middle of one part
        if (own && !findPart(s, own) && t.partSolo && !inside) s.parts.push({ id: own, title: t.partTitle || '' });
        else if (!(own && findPart(s, own) && ((prev && prev.part === own) || (next && next.part === own)))) t.item.part = prev ? prev.part || '' : '';
        tidyParts(s);
      }
      if (t.kind === 'character' || t.kind === 'world') {
        // chapters it was in that are still deleted: restoring them later ticks it again
        t.item.chapters.forEach(function (cid) {
          var tc = trashed(s, cid);
          if (tc && tc.kind === 'chapter') { tc.cast = tc.cast || []; if (tc.cast.indexOf(t.item.id) < 0) tc.cast.push(t.item.id); }
        });
        t.item.chapters = t.item.chapters.filter(function (cid) { return chapterIndex(s, cid) >= 0; });
      } else {
        // the characters who were in it are in it again
        (t.cast || []).forEach(function (pid) {
          var ch = findHolder(s, pid), th = ch ? null : trashed(s, pid);
          if (!ch && th && th.kind !== 'chapter') ch = th.item; // deleted too: it's ticked again when it comes back
          if (ch && ch.chapters.indexOf(t.item.id) < 0) ch.chapters.push(t.item.id);
        });
      }
      touch(s);
      return t;
    }
    return null;
  }

  // ---------------------------------------------------------------- notes for autopilot
  function addNote(state, text, where, tag, now) {
    var t = String(text == null ? '' : text).trim().slice(0, MAX_NOTE);
    if (!t) return null;
    var n = { id: newId('n', now), at: iso(now), where: String(where || '').slice(0, 80), tag: NOTE_TAGS.indexOf(tag) >= 0 ? tag : 'Idea', text: t };
    state.notes.unshift(n);
    if (state.notes.length > MAX_NOTES) state.notes.length = MAX_NOTES;
    return n;
  }
  function editNote(state, id, text, now) {
    var t = String(text == null ? '' : text).trim().slice(0, MAX_NOTE);
    var n = state.notes.filter(function (x) { return x.id === id; })[0];
    if (!n || !t) return null;
    if (n.text !== t) { n.text = t; n.edited = iso(now); }
    return n;
  }
  function removeNote(state, id) {
    var n0 = state.notes.length;
    state.notes = state.notes.filter(function (x) { return x.id !== id; });
    return state.notes.length !== n0;
  }
  /* Replies the autopilot ships inside an app update (replies.js: {noteId: {v, text, at}}). A note is "answered" when
     a reply exists and the note wasn't edited after it. */
  function noteStatus(note, replies, syncedAt) {
    var r = replies && replies[note.id];
    if (r && (!note.edited || !r.at || Date.parse(r.at) >= Date.parse(note.edited))) return { kind: 'answered', reply: r };
    if (syncedAt && Date.parse(syncedAt) >= Date.parse(note.edited || note.at)) return { kind: 'sent' };
    return { kind: 'waiting' };
  }

  // ---------------------------------------------------------------- export
  function storyText(s) {
    var out = [s.title, ''];
    if (s.blurb) out.push(s.blurb, '');
    chapterGroups(s).forEach(function (g) {
      // a part heading in a form that "Bring in a story from a text file" reads back as a part
      if (g.part) {
        var t = (g.part.title || '').trim(), n = s.parts.indexOf(g.part) + 1;
        out.push('', '', 'Part ' + n + (t ? ': ' + t : ''));
      }
      g.chapters.forEach(function (x) { out.push('', chapterHeading(s, x.c, x.i), '', x.c.body || ''); });
    });
    return out.join('\n').replace(/\n{4,}/g, '\n\n\n') + '\n';
  }
  /* "Chapter 3" or "Chapter 3: The Storm" (a title like "Prologue" or "Epilogue: After" stays as it is), so
     the text reads back into the same chapters. */
  function chapterHeading(s, c, i) {
    var t = (c.title || '').trim();
    if (!t) return 'Chapter ' + (i + 1);
    return /^(prologue|epilogue|interlude)\b/i.test(t) && HEADING.test(t) ? t : 'Chapter ' + (i + 1) + ': ' + t;
  }
  function fileName(title, ext) {
    var b = String(title || 'story').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'story';
    return b + ext;
  }

  // ---------------------------------------------------------------- importing a story from a text file
  var NUMWORDS = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty';
  // a line on its own like "Chapter 3", "CHAPTER THREE: The Storm", "Chapter 12 - Home", "Prologue", "Epilogue"
  var HEADING = new RegExp('^\\s*(?:(?:chapter|kabanata|part)\\s+(?:\\d{1,4}|[ivxlc]{1,7}|(?:' + NUMWORDS + ')(?:[- ](?:' + NUMWORDS + '))?)\\b(?:\\s*[:.\\-–—]\\s*(.{0,210}))?|(prologue|epilogue|interlude)\\b(?:\\s*[:.\\-–—]\\s*(.{0,210}))?)\\s*$', 'i');
  /* Splits a text into chapters at heading lines. Returns [{ title, body }] (one chapter if there are no headings).
     Text before the first heading becomes its own chapter only if it isn't just the story's title/blank. */
  function splitText(text, storyTitle) {
    var lines = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n'), out = [], cur = { title: '', lines: [] }, found = 0;
    lines.forEach(function (ln) {
      var m = ln.length <= 240 && HEADING.exec(ln); // room for "Chapter 1234: " + a 200-letter title
      if (m) {
        out.push(cur); found++;
        // "Chapter 3" alone gets no title (the app numbers chapters by where they are); a name after it is kept
        var t = (m[1] || m[3] || '').trim(), w = m[2] ? m[2].charAt(0).toUpperCase() + m[2].slice(1).toLowerCase() : '';
        cur = { title: (w ? w + (t ? ': ' + t : '') : t).slice(0, 200), lines: [] };
        if (/^\s*part\b/i.test(ln)) cur.part = true; // "Part Two: …" starts a part (its text, if any, is a chapter)
      } else cur.lines.push(ln);
    });
    out.push(cur);
    var res = out.map(function (c) {
      var o = { title: c.title, body: c.lines.join('\n').replace(/^\s*\n/, '').replace(/\s+$/, '') };
      if (c.part) o.part = true;
      return o;
    });
    if (found) {
      var first = res[0], head = first.body.trim();
      // the story's title on its own before the first heading isn't a chapter (anything else is kept)
      if (!first.title && (!head || head.toLowerCase() === String(storyTitle || '').trim().toLowerCase())) res.shift();
    }
    return res.filter(function (c, i) { return c.body || c.title || c.part || res.length === 1; });
  }
  /* A new story from a text file: chapters split at headings ("Chapter 1", "Prologue"…). */
  function importStory(state, text, title, now) {
    var parts = splitText(text, title);
    var s = addStory(state, title, now);
    s.chapters = [];
    var part = '';
    (parts.length ? parts : [{ title: '', body: '' }]).forEach(function (p) {
      if (p.part) {
        var g = { id: newId('g', now), title: p.title }; s.parts.push(g); part = g.id;
        if (!p.body) return; // just the heading: the chapters after it are in this part
      }
      var c = addChapter(s, p.title, null, now); c.body = p.body; c.part = part;
    });
    if (!s.chapters.length) addChapter(s, '', null, now);
    tidyParts(s);
    return s;
  }

  // ---------------------------------------------------------------- writing goals
  /* Words written today: the net change of words while she writes (deleting counts down, never below 0). */
  function countWords(state, dayStr, delta) {
    var st = state.settings, t = st.today && st.today.day === dayStr ? st.today : { day: dayStr, words: 0 };
    var before = t.words;
    t.words = Math.max(0, t.words + (Number(delta) || 0));
    st.today = t;
    var goal = st.dailyGoal || 0;
    return { words: t.words, goal: goal, reached: goal > 0 && before < goal && t.words >= goal };
  }
  function wordsToday(state, dayStr) { var t = state.settings.today; return t && t.day === dayStr ? t.words : 0; }
  function goalNumber(v) { v = Math.round(Number(String(v == null ? '' : v).replace(/[^0-9]/g, ''))); return isNaN(v) ? 0 : Math.max(0, Math.min(100000, v)); }

  // ---------------------------------------------------------------- find & replace (within one story)
  function escRe(t) { return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  /* The search as a RegExp ('g'), or null for an empty search. opts: { matchCase, wholeWord } */
  function findRe(query, opts) {
    query = String(query || ''); opts = opts || {};
    if (!query) return null;
    var src = escRe(query);
    if (opts.wholeWord) src = '(^|[^' + WORDCH + '])(' + src + ')(?=$|[^' + WORDCH + '])';
    else src = '()(' + src + ')';
    return new RegExp(src, 'gu' + (opts.matchCase ? '' : 'i'));
  }
  /* Every match: [{ cid, at, len }] in chapter order (title matches are not included: titles are short and visible). */
  function findInText(text, query, opts) {
    var re = findRe(query, opts), out = [], m;
    if (!re) return out;
    text = String(text || '');
    while ((m = re.exec(text))) {
      out.push({ at: m.index + m[1].length, len: m[2].length });
      if (m[0].length === 0) re.lastIndex++;
    }
    return out;
  }
  function findInStory(s, query, opts) {
    var out = [];
    s.chapters.forEach(function (c) { findInText(c.body, query, opts).forEach(function (f) { out.push({ cid: c.id, at: f.at, len: f.len }); }); });
    return out;
  }
  /* Replaces every match in the story's chapters. Returns { count, chapters, undo } where undo is what replaceUndo
     needs to put the old text back. */
  function replaceInStory(s, query, replacement, opts, now) {
    var re = findRe(query, opts), undo = [], count = 0;
    if (!re) return { count: 0, chapters: 0, undo: undo };
    replacement = String(replacement == null ? '' : replacement);
    s.chapters.forEach(function (c) {
      var n = 0;
      var body = c.body.replace(re, function (all, pre) { n++; return pre + replacement; });
      if (n) { undo.push({ cid: c.id, body: c.body, after: body }); c.body = body; c.updated = iso(now); count += n; }
    });
    if (count) touch(s, now);
    return { count: count, chapters: undo.length, undo: undo };
  }
  /* Puts the text back, but only if none of those chapters changed since the replace (else returns -1: nothing done,
     so writing added after the replace is never thrown away). */
  function replaceUndo(s, undo, now) {
    var n = 0;
    var changedSince = (undo || []).some(function (u) { var c = findChapter(s, u.cid); return u.after != null && (!c || c.body !== u.after); });
    if (changedSince) return -1;
    (undo || []).forEach(function (u) { var c = findChapter(s, u.cid); if (c) { c.body = u.body; c.updated = iso(now); n++; } });
    if (n) touch(s, now);
    return n;
  }

  // ---------------------------------------------------------------- loading
  function cleanChapter(c) {
    if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.id) return null;
    return { id: safeId(c.id), title: str(c.title, 200), body: str(c.body), notes: str(c.notes), status: STATUSES.indexOf(c.status) >= 0 ? c.status : 'Draft',
      part: safeId(c.part), created: isDate(c.created) ? c.created : iso(), updated: isDate(c.updated) ? c.updated : iso() };
  }
  function cleanCharacter(ch) {
    if (!ch || typeof ch !== 'object' || typeof ch.id !== 'string' || !ch.id) return null;
    var o = { id: safeId(ch.id) };
    CHAR_FIELDS.forEach(function (f) { o[f] = str(ch[f], f === 'name' ? 120 : (f === 'role' || f === 'age' ? 60 : f === 'aka' ? 200 : 0)); });
    // a small photo (picked on the phone, shrunk to a JPEG): kept only if it really is one
    if (typeof ch.photo === 'string' && ch.photo.length <= MAX_PHOTO && /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(ch.photo)) o.photo = ch.photo;
    var lseen = {};
    o.links = (Array.isArray(ch.links) ? ch.links : []).filter(function (l) {
      if (!l || typeof l.to !== 'string' || !l.to || l.to === o.id || lseen[l.to] || typeof l.label !== 'string' || !l.label.trim()) return false;
      return (lseen[l.to] = true);
    }).map(function (l) { return { to: safeId(l.to), label: l.label.trim().slice(0, 80) }; });
    if (!o.name.trim()) o.name = 'Unnamed';
    if (ROLES.indexOf(o.role) < 0) o.role = 'Other';
    o.chapters = safeIds(ch.chapters);
    o.created = isDate(ch.created) ? ch.created : iso();
    o.updated = isDate(ch.updated) ? ch.updated : iso();
    return o;
  }
  function cleanWorld(w) {
    if (!w || typeof w !== 'object' || typeof w.id !== 'string' || !w.id) return null;
    var o = { id: safeId(w.id), kind: WORLD_KINDS.indexOf(w.kind) >= 0 ? w.kind : 'Place' };
    WORLD_FIELDS.forEach(function (f) { o[f] = str(w[f], f === 'name' ? 120 : f === 'aka' ? 200 : 0); });
    if (!o.name.trim()) o.name = 'Unnamed';
    o.chapters = safeIds(w.chapters);
    o.created = isDate(w.created) ? w.created : iso();
    o.updated = isDate(w.updated) ? w.updated : iso();
    return o;
  }
  function cleanStory(s) {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !s.id) return null;
    var o = { id: safeId(s.id), title: str(s.title, 200) || 'Untitled story', blurb: str(s.blurb), genre: str(s.genre, 120),
      plot: str(s.plot), chapterGoal: goalNumber(s.chapterGoal), status: STORY_STATUSES.indexOf(s.status) >= 0 ? s.status : '',
      cover: COVERS.indexOf(s.cover) >= 0 ? s.cover : '', created: isDate(s.created) ? s.created : iso(), updated: isDate(s.updated) ? s.updated : iso(),
      chapters: [], characters: [], trash: [], parts: [], world: [] };
    var seen = {}, pseen = {};
    (Array.isArray(s.parts) ? s.parts : []).forEach(function (p) {
      var pid = p && safeId(p.id);
      if (pid && !pseen[pid]) { pseen[pid] = 1; o.parts.push({ id: pid, title: str(p.title, 200) }); }
    });
    (Array.isArray(s.chapters) ? s.chapters : []).forEach(function (c) { c = cleanChapter(c); if (c && !seen[c.id]) { seen[c.id] = 1; o.chapters.push(c); } });
    (Array.isArray(s.characters) ? s.characters : []).forEach(function (c) {
      c = cleanCharacter(c); if (!c || seen[c.id]) return; seen[c.id] = 1;
      c.chapters = c.chapters.filter(function (cid) { return chapterIndex(o, cid) >= 0; });
      o.characters.push(c);
    });
    (Array.isArray(s.world) ? s.world : []).forEach(function (w) {
      w = cleanWorld(w); if (!w || seen[w.id]) return; seen[w.id] = 1;
      w.chapters = w.chapters.filter(function (cid) { return chapterIndex(o, cid) >= 0; });
      o.world.push(w);
    });
    (Array.isArray(s.trash) ? s.trash : []).forEach(function (t) {
      if (!t || (t.kind !== 'chapter' && t.kind !== 'character' && t.kind !== 'world') || !isDate(t.at)) return;
      var it = t.kind === 'chapter' ? cleanChapter(t.item) : t.kind === 'world' ? cleanWorld(t.item) : cleanCharacter(t.item);
      if (!it || seen[it.id]) return;
      seen[it.id] = 1;
      var e = { kind: t.kind, at: t.at, index: Math.max(0, Number(t.index) || 0), item: it };
      if (t.kind === 'chapter' && Array.isArray(t.cast)) e.cast = safeIds(t.cast);
      if (t.kind === 'chapter' && t.partSolo === true) { e.partSolo = true; e.partTitle = str(t.partTitle, 200); }
      o.trash.push(e);
    });
    tidyParts(o);
    return o;
  }
  function validate(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var d = defaults(), seen = {};
    (Array.isArray(raw.stories) ? raw.stories : []).forEach(function (s) { s = cleanStory(s); if (s && !seen[s.id]) { seen[s.id] = 1; d.stories.push(s); } });
    (Array.isArray(raw.deleted) ? raw.deleted : []).forEach(function (x) {
      if (!x || !isDate(x.at)) return;
      var s = cleanStory(x.story);
      if (s && !seen[s.id]) { seen[s.id] = 1; d.deleted.push({ at: x.at, story: s }); }
    });
    (Array.isArray(raw.notes) ? raw.notes : []).slice(0, MAX_NOTES).forEach(function (n) {
      if (!n || typeof n.text !== 'string' || !n.text.trim() || !isDate(n.at)) return;
      var o = { id: safeId(n.id) || newId('n'), at: n.at, where: str(n.where, 80), tag: NOTE_TAGS.indexOf(n.tag) >= 0 ? n.tag : 'Idea', text: n.text.trim().slice(0, MAX_NOTE) };
      if (isDate(n.edited)) o.edited = n.edited;
      d.notes.push(o);
    });
    var st = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    if (['light', 'dark', 'sepia'].indexOf(st.theme) >= 0) d.settings.theme = st.theme;
    if (Number(st.size) >= 16 && Number(st.size) <= 28) d.settings.size = Math.round(Number(st.size));
    if (st.font === 'sans' || st.font === 'serif') d.settings.font = st.font;
    if (isDate(st.syncedAt)) d.settings.syncedAt = st.syncedAt;
    if (isDate(st.changedAt)) d.settings.changedAt = st.changedAt;
    if (goalNumber(st.dailyGoal)) d.settings.dailyGoal = goalNumber(st.dailyGoal);
    if (st.today && typeof st.today === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(st.today.day)) d.settings.today = { day: st.today.day, words: goalNumber(st.today.words) };
    return d;
  }
  /* Reads saved text; anything unreadable gives an empty library plus a flag (the screen offers the backups). */
  function parse(text) {
    if (!text) return { state: defaults(), ok: true, empty: true };
    try {
      var s = validate(JSON.parse(text));
      return s ? { state: s, ok: true } : { state: defaults(), ok: false };
    } catch (e) { return { state: defaults(), ok: false }; }
  }
  /* What goes to the Google Drive file: everything (it is her backup), with the notes first so the autopilot can
     read them without reading her stories. */
  function syncPayload(state, appVersion, now) {
    return JSON.stringify({ app: 'Inara', format: VERSION, version: appVersion || '', savedAt: iso(now),
      notes: state.notes, library: { stories: state.stories, deleted: state.deleted, settings: state.settings } });
  }
  /* A backup file (the Drive file, or a raw saved state) back into a state; null if it isn't one. */
  function fromBackup(text) {
    var j;
    try { j = JSON.parse(text); } catch (e) { return null; }
    if (!j || typeof j !== 'object') return null;
    if (j.app === 'Inara' && j.library) return validate({ stories: j.library.stories, deleted: j.library.deleted, settings: j.library.settings, notes: j.notes });
    if (Array.isArray(j.stories)) return validate(j);
    return null;
  }

  var api = {
    VERSION: VERSION, ROLES: ROLES, STORY_STATUSES: STORY_STATUSES, COVERS: COVERS,
    splitText: splitText, importStory: importStory,
    setPhoto: setPhoto, setLink: setLink, linksOf: linksOf, nameVariants: nameVariants, mentions: mentions, namedNotTicked: namedNotTicked,
    WORLD_KINDS: WORLD_KINDS, addWorld: addWorld, updateWorld: updateWorld, findWorld: findWorld, setWorldIn: setWorldIn, worldIn: worldIn,
    groupedWorld: groupedWorld, worldNamedNotTicked: worldNamedNotTicked, deleteWorld: deleteWorld, worldMentions: worldMentions,
    startPart: startPart, restorePart: restorePart, renamePart: renamePart, removePart: removePart, partLabel: partLabel, findPart: findPart, chapterGroups: chapterGroups,
    duplicateChapter: duplicateChapter, splitChapter: splitChapter, unsplit: unsplit, mergeWithNext: mergeWithNext, unmerge: unmerge, NOTE_TAGS: NOTE_TAGS, STATUSES: STATUSES, TRASH_DAYS: TRASH_DAYS,
    countWords: countWords, wordsToday: wordsToday, goalNumber: goalNumber, findInText: findInText, findInStory: findInStory,
    replaceInStory: replaceInStory, replaceUndo: replaceUndo,
    defaults: defaults, newId: newId, wordCount: wordCount, storyWords: storyWords,
    findStory: findStory, addStory: addStory, deleteStory: deleteStory, restoreStory: restoreStory, purgeOld: purgeOld, sortedStories: sortedStories,
    chapterIndex: chapterIndex, findChapter: findChapter, chapterLabel: chapterLabel, addChapter: addChapter, moveChapter: moveChapter,
    deleteChapter: deleteChapter, updateChapter: updateChapter, neighbours: neighbours,
    findCharacter: findCharacter, addCharacter: addCharacter, updateCharacter: updateCharacter, setAppears: setAppears,
    charactersIn: charactersIn, groupedCharacters: groupedCharacters, moveCharacter: moveCharacter, deleteCharacter: deleteCharacter,
    restoreFromTrash: restoreFromTrash,
    addNote: addNote, editNote: editNote, removeNote: removeNote, noteStatus: noteStatus,
    storyText: storyText, fileName: fileName,
    validate: validate, parse: parse, syncPayload: syncPayload, fromBackup: fromBackup
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.InaraCore = api;
})(this);
