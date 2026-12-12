/* Inara's screens. Data rules are in core.js (InaraCore), storage in store.js (InaraStore, IndexedDB). This file
   draws the screens, saves as she writes, makes backups she sends to Google Drive (which carry her Notes for
   autopilot), and keeps the Home Screen app up to date (service worker, sw.js). */
(function () {
  'use strict';
  var C = window.InaraCore, S = window.InaraStore;
  var REPLIES = window.INARA_REPLIES || {};
  var VERSION = window.INARA_VERSION || 'dev';
  var state, loadProblem = false;
  var view = document.getElementById('view');
  var sheetEl = document.getElementById('sheet');
  var toastEl = document.getElementById('toast');
  var saveTimer = null, saving = Promise.resolve();
  var BACKUP_NUDGE_DAYS = 3;

  // ---------------------------------------------------------------- helpers
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(sel, el) { return (el || document).querySelector(sel); }
  function $all(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function fmtWords(n) { return n.toLocaleString('en') + (n === 1 ? ' word' : ' words'); }
  function ago(isoStr) {
    var t = Date.parse(isoStr); if (isNaN(t)) return '';
    var m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    var h = Math.round(m / 60); if (h < 24) return plural(h, 'hour') + ' ago';
    var d = Math.round(h / 24); if (d < 7) return plural(d, 'day') + ' ago';
    return new Date(t).toLocaleDateString('en', { month: 'short', day: 'numeric', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  }
  function toast(msg, action, fn) {
    toastEl.innerHTML = '<span>' + esc(msg) + '</span>' + (action ? '<button type="button">' + esc(action) + '</button>' : '');
    toastEl.className = 'show';
    if (action) $('button', toastEl).onclick = function () { toastEl.className = ''; fn(); };
    clearTimeout(toast.t);
    toast.t = setTimeout(function () { toastEl.className = ''; }, action ? 6000 : 2600);
  }

  // ---------------------------------------------------------------- saving
  /* If the saved stories can't be read (damaged, storage error), the app opens with an empty library and a warning.
     Writing still works; the unreadable version is kept as an earlier copy before anything is saved over it, and the
     warning stays until she restores a backup or taps "Carry on". */
  var keptDamaged = false;
  function start(text) {
    var r = /^!ERR /.test(text) ? { state: C.defaults(), ok: false } : C.parse(text);
    state = r.state;
    loadProblem = !r.ok;
    C.purgeOld(state);
  }
  /* dirty: there are changes not yet safely stored. A failed save keeps it set, says "Not saved" until a save works,
     and tries again by itself every few seconds (and whenever she leaves the app). Resolves '' or why it failed. */
  var dirty = false, saveFailed = false, RETRY_MS = 4000;
  function saveNow() {
    clearTimeout(saveTimer); saveTimer = null;
    var text = JSON.stringify(state), gen = ++saveNow.gen;
    dirty = false;
    saving = saving.then(function () {
      if (!loadProblem || keptDamaged) return '';
      // the library that couldn't be opened is copied before anything is saved over it; if that copy fails, don't save
      return S.keepCopy('damaged').then(function (name) {
        if (/^!ERR /.test(name)) return 'couldn’t keep a copy of the stories that didn’t open (' + name.slice(5) + ')';
        keptDamaged = true; return '';
      });
    }).then(function (err) { return err || S.save(text); }).catch(function (e) { return String(e && e.message || e || 'storage error'); }).then(function (err) {
      if (gen !== saveNow.gen) return err; // a newer save (with everything in this one) is on its way
      if (err) {
        dirty = true;
        if (!saveFailed) toast('Couldn’t save: ' + err);
        saveFailed = true;
        if (!saveTimer) saveTimer = setTimeout(saveNow, RETRY_MS);
      } else if (saveFailed) { saveFailed = false; if (!dirty) toast('Saved again'); }
      setSaved();
      return err;
    });
    return saving;
  }
  saveNow.gen = 0;
  function changed() {
    state.settings.changedAt = new Date().toISOString();
    dirty = true;
    setSaved();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 600);
  }
  function savedText() { return saveFailed ? 'Not saved' : dirty || saveTimer ? 'Saving…' : 'Saved'; }
  function savedSpan() { return '<span id="saved"' + (saveFailed ? ' class="not-saved"' : '') + '>' + savedText() + '</span>'; }
  function setSaved() {
    var el = $('#saved'); if (!el) return;
    el.textContent = savedText();
    el.classList.toggle('not-saved', saveFailed);
    // in focus mode the footer is hidden: the Done button says it instead
    var u = $('#unfocus');
    if (u) { u.textContent = saveFailed ? 'Not saved' : 'Done'; u.classList.toggle('not-saved', saveFailed); }
  }
  /* Saves now if anything is waiting; resolves '' when everything is stored. */
  window.InaraSaveNow = function () { if (saveTimer || dirty) return saveNow(); return saving; };
  window.InaraDirty = function () { return dirty || !!saveTimer; };

  // ---------------------------------------------------------------- backups (to Google Drive, through the iPhone's share sheet)
  /* A backup is one file with everything: her notes first, then the stories. She sends it with the share sheet to
     the shared Google Drive folder ("Save to Files" > Google Drive, or the Drive app); the autopilot reads only the
     notes in it. Sharing a file needs the share sheet (iOS 15+); otherwise the file downloads to Files. */
  function backupName(now) {
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return 'inara-backup-' + S.day(now.getTime()) + '-' + p(now.getHours()) + p(now.getMinutes()) + '.json';
  }
  function needsBackup() {
    var st = state.settings, last = st.syncedAt ? Date.parse(st.syncedAt) : 0;
    var waitingNotes = state.notes.filter(function (n) { return C.noteStatus(n, REPLIES, st.syncedAt).kind === 'waiting'; }).length;
    var stale = st.changedAt && (!last || Date.parse(st.changedAt) > last) && Date.now() - (last || Date.parse(state.stories.length ? state.stories[state.stories.length - 1].created : st.changedAt)) > BACKUP_NUDGE_DAYS * 864e5;
    return { notes: waitingNotes, stale: !!stale };
  }
  function backup() {
    if (loadProblem) { toast('First restore your stories, or tap “Carry on” on the first screen'); return; }
    var now = new Date(), builtAt = now.toISOString(), name = backupName(now);
    var text = C.syncPayload(state, VERSION, now);
    function sent() {
      if (!state.settings.syncedAt || builtAt > state.settings.syncedAt) state.settings.syncedAt = builtAt;
      saveNow();
      toast('Backup sent');
      route();
    }
    var file = null;
    try { file = new File([text], name, { type: 'application/json' }); } catch (e) { file = null; }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      if (backup.busy) return; // a second tap while the share sheet is opening
      backup.busy = true;
      navigator.share({ files: [file], title: 'Inara backup' }).then(function () { backup.busy = false; sent(); }, function (e) {
        backup.busy = false;
        if (e && e.name === 'AbortError') toast('Not sent');
        else { download(text, name, 'application/json'); toast('The share sheet didn’t open, so the backup was saved as a file instead. Not marked as sent.'); }
      });
    } else download(text, name, 'application/json', sent);
  }
  function download(text, name, type, done) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
    if (done) done();
  }
  function pickRestore() {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json,text/plain';
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      var r = new FileReader();
      r.onload = function () { offerRestore(String(r.result || ''), 'that file'); };
      r.onerror = function () { toast('Couldn’t read that file'); };
      r.readAsText(f);
    };
    inp.click();
  }
  /* A story she already wrote elsewhere (Notes, Wattpad, Word saved as text): a .txt file becomes a new story, split
     into chapters at lines like "Chapter 3" or "Prologue". */
  function pickImport() {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.txt,.md,.text,text/plain,text/markdown';
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      if (f.size > 20e6) { toast('That file is too big for one story'); return; }
      var r = new FileReader();
      var retried = false;
      r.onload = function () {
        var text = String(r.result || '');
        // Word's "Plain Text" on Windows is often not UTF-8: read it again as Windows text so quotes and accents survive
        if (!retried && text.indexOf('\uFFFD') >= 0) { retried = true; r.readAsText(f, 'windows-1252'); return; }
        if (/^\s*[{[]/.test(text) && C.fromBackup(text)) { offerRestore(text, 'that file'); return; }
        if (/[\u0000-\u0008]/.test(text.slice(0, 2000))) { toast('That doesn’t look like a text file. In Word or Pages, save it as plain text (.txt) first.'); return; }
        var name = String(f.name || 'Story').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim().slice(0, 200);
        var parts = C.splitText(text, name), words = 0, chapters = 0, partCount = 0;
        parts.forEach(function (p) { words += C.wordCount(p.body); if (p.part) partCount++; if (!p.part || p.body) chapters++; });
        promptText('Bring in “' + name + '”', 'Story title', name, 'Add story', function (title) {
          var st = C.importStory(state, text, title);
          changed(); go('#/s/' + st.id);
          toast('Added ' + plural(st.chapters.length, 'chapter') + ' · ' + fmtWords(words));
        }, { hint: 'Found ' + plural(Math.max(1, chapters), 'chapter') + (partCount ? ' in ' + plural(partCount, 'part') : '') + ' (' + fmtWords(words) + '). Chapters start at lines like “Chapter 3” or “Prologue”.' });
      };
      r.onerror = function () { toast('Couldn’t read that file'); };
      r.readAsText(f);
    };
    inp.click();
  }
  function offerRestore(text, from) {
    var s = C.fromBackup(text);
    if (!s) { toast('That isn’t an Inara backup'); return; }
    var words = 0; s.stories.forEach(function (x) { words += C.storyWords(x); });
    ask('Restore from ' + from + '?', 'It has ' + plural(s.stories.length, 'story', 'stories') + ' (' + fmtWords(words) +
      '). What’s in the app now is replaced, but kept: you can switch back from Settings › Earlier copies.', [
      { label: 'Restore', primary: true, fn: function () {
        window.InaraSaveNow().then(function (err) { return err ? '!ERR your latest changes aren’t saved (' + err + ')' : S.keepCopy('before-restore'); }).then(function (name) {
          if (/^!ERR /.test(name)) { toast('Nothing was replaced: a copy of what’s in the app now couldn’t be kept (' + name.slice(5) + ')'); return; }
          var keep = state.settings.syncedAt;
          state = s; state.settings.syncedAt = keep;
          loadProblem = false;
          changed(); saveNow(); applyLook(); toast('Restored'); go('#/');
        });
      } },
      { label: 'Cancel' }
    ]);
  }

  // ---------------------------------------------------------------- sheets (small pop-up panels)
  var sheetOpen = false;
  function closeSheet() { sheetEl.className = ''; sheetEl.innerHTML = ''; sheetOpen = false; }
  function openSheet(html, wire) {
    sheetEl.innerHTML = '<div class="scrim" data-close></div><div class="panel" role="dialog" aria-modal="true">' + html + '</div>';
    sheetEl.className = 'open';
    sheetOpen = true;
    $all('[data-close]', sheetEl).forEach(function (b) { b.addEventListener('click', closeSheet); });
    if (wire) wire($('.panel', sheetEl));
    var f = $('.panel input, .panel textarea, .panel select', sheetEl);
    if (f && f.hasAttribute('autofocus')) setTimeout(function () { f.focus(); }, 50);
  }
  function ask(title, text, buttons) {
    openSheet('<h2>' + esc(title) + '</h2>' + (text ? '<p>' + esc(text) + '</p>' : '') + '<div class="row-buttons">' +
      buttons.map(function (b, i) { return '<button type="button" class="btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : '') + '" data-i="' + i + '">' + esc(b.label) + '</button>'; }).join('') + '</div>',
    function (p) {
      $all('[data-i]', p).forEach(function (el) {
        el.onclick = function () { var b = buttons[+el.getAttribute('data-i')]; closeSheet(); if (b.fn) b.fn(); };
      });
    });
  }
  function promptText(title, label, value, okLabel, fn, opts) {
    opts = opts || {};
    openSheet('<h2>' + esc(title) + '</h2>' + (opts.hint ? '<p class="hint" id="pt-hint">' + esc(opts.hint) + '</p>' : '') + '<label class="field"><span>' + esc(label) + '</span>' +
      '<input id="pt" type="text" autofocus maxlength="200" value="' + esc(value || '') + '" placeholder="' + esc(opts.placeholder || '') + '"></label>' +
      '<div class="row-buttons"><button type="button" class="btn primary" id="pt-ok">' + esc(okLabel) + '</button><button type="button" class="btn" data-close>Cancel</button></div>',
    function (p) {
      var inp = $('#pt', p);
      function ok() { var v = inp.value; closeSheet(); fn(v); }
      $('#pt-ok', p).onclick = ok;
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    });
  }

  // "Back": close a pop-up first, then go up a screen; false = already on the library (used by tests and keyboards).
  window.InaraBack = function () {
    if (sheetOpen) { closeSheet(); return true; }
    var h = location.hash || '#/';
    if (h === '#/' || h === '#' || h === '') return false;
    if (h === '#/notes' && renderNotes.from && renderNotes.from !== '#/notes') { location.hash = renderNotes.from; return true; }
    var up = upFrom(h);
    if (up) { location.hash = up; return true; }
    return false;
  };
  function upFrom(h) {
    var m;
    if ((m = h.match(/^#\/s\/([^/]+)\/(c|p)\/[^/]+$/))) return '#/s/' + m[1] + (m[2] === 'p' ? '/characters' : '');
    if ((m = h.match(/^#\/s\/([^/]+)\/w\/[^/]+$/))) return '#/s/' + m[1] + '/world';
    if ((m = h.match(/^#\/s\/([^/]+)\/grid$/))) return '#/s/' + m[1] + '/characters';
    if ((m = h.match(/^#\/s\/([^/]+)\/(characters|details|trash|world)$/))) return '#/s/' + m[1];
    return '#/';
  }

  /* On an iPhone, a page in Safari and the same page added to the Home Screen keep separate storage: she should write
     in the Home Screen app. */
  function inSafariNotHome() {
    var ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var home = navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
    return ios && !home;
  }

  // ---------------------------------------------------------------- top bar
  function topbar(opts) {
    return '<header class="top">' +
      (opts.back ? '<a class="icon" href="' + opts.back + '" aria-label="Back">←</a>' : '<span class="brand">Inara</span>') +
      (opts.title != null ? '<h1>' + esc(opts.title) + '</h1>' : '<span class="grow"></span>') +
      (opts.extra || '') +
      '<a class="icon" href="#/notes" aria-label="Notes for autopilot" title="Notes for autopilot">✎</a>' +
      (opts.noSettings ? '' : '<a class="icon" href="#/settings" aria-label="Settings" title="Settings">⚙</a>') +
      '</header>';
  }

  // ---------------------------------------------------------------- library
  var SORTS = [['recent', 'Last written'], ['title', 'Title'], ['status', 'Status']];
  function librarySort() { var v = 'recent'; try { v = localStorage.getItem('inara.sort') || 'recent'; } catch (e) { /* private */ } return v; }
  function sortLibrary(list, how) {
    var rank = { Ongoing: 0, '': 1, 'On hold': 2, Complete: 3 };
    if (how === 'title') return list.slice().sort(function (a, b) { return a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }); });
    if (how === 'status') return list.slice().sort(function (a, b) { return (rank[a.status] || 0) - (rank[b.status] || 0) || (a.updated < b.updated ? 1 : -1); });
    return list;
  }
  function renderLibrary() {
    var sortBy = librarySort(), list = sortLibrary(C.sortedStories(state), sortBy);
    var html = topbar({}) + '<main class="page">';
    if (loadProblem) html += '<div class="warn"><b>Your saved stories couldn’t be opened.</b> They aren’t deleted: open <a href="#/settings">Settings</a> and restore ' +
      'your last backup from Google Drive, or an earlier copy. Anything you write meanwhile is saved; the unreadable version is kept too.' +
      '<div class="row-buttons"><a class="btn small" href="#/settings">Restore</a><button type="button" class="btn small" id="carry-on">Carry on without them</button></div></div>';
    else {
      var nb = needsBackup();
      if (nb.notes || nb.stale) html += '<div class="warn">' + (nb.notes ? 'You have ' + plural(nb.notes, 'note') + ' for the builder waiting to be sent. ' : '') +
        (nb.stale ? 'Your stories haven’t been backed up for a while. ' : '') +
        '<div class="row-buttons"><button type="button" class="btn small" id="nudge-backup">Back up & send notes</button></div></div>';
    }
    if (inSafariNotHome()) html += '<div class="warn"><b>First, add Inara to your Home Screen:</b> tap Share <span aria-hidden="true">\u2191</span> below, then ' +
      '\u201cAdd to Home Screen\u201d, and open Inara from its icon. It then works like an app, even without internet. ' +
      '(Stories written here in Safari stay in Safari: the Home Screen app keeps its own.)</div>';
    html += '<button type="button" class="btn primary big" id="new-story">+ New story</button>';
    if (!list.length) {
      html += '<div class="empty"><p class="big-quote">Every story starts with a blank page.</p><p>Tap <b>New story</b> to begin. You can add chapters, move them around, and keep track of your characters.</p></div>';
    } else {
      if (list.length > 3) html += '<label class="sort-by"><span>Sort by</span><select id="sort">' + SORTS.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === sortBy ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>';
      html += '<ul class="cards" aria-label="Your stories">' + list.map(function (s) {
        var w = C.storyWords(s);
        return '<li><a class="card' + (s.cover ? ' cover' : '') + '" href="#/s/' + s.id + '"' + (s.cover ? ' style="--cover:' + COVER_HEX[s.cover] + '"' : '') + '><span class="card-title">' + esc(s.title) + '</span>' +
          (s.genre ? '<span class="chip">' + esc(s.genre) + '</span> ' : '') + (s.status ? '<span class="chip status">' + esc(s.status) + '</span>' : '') +
          '<span class="meta">' + plural(s.chapters.length, 'chapter') + ' · ' + fmtWords(w) + ' · ' + esc(ago(s.updated)) + '</span>' +
          (s.blurb ? '<span class="blurb">' + esc(s.blurb.slice(0, 160)) + '</span>' : '') + '</a></li>';
      }).join('') + '</ul>';
    }
    html += '<p class="center"><button type="button" class="linkish inline-link" id="import">Bring in a story from a text file</button></p>';
    if (state.deleted.length) html += '<p class="center"><a href="#/deleted">Recently deleted stories (' + state.deleted.length + ')</a></p>';
    html += '</main>';
    view.innerHTML = html;
    $('#import').onclick = pickImport;
    if ($('#sort')) $('#sort').onchange = function () { try { localStorage.setItem('inara.sort', this.value); } catch (e) { /* private */ } renderLibrary(); };
    if ($('#nudge-backup')) $('#nudge-backup').onclick = backup;
    if ($('#carry-on')) $('#carry-on').onclick = function () {
      ask('Carry on without your saved stories?', 'The version that couldn’t be opened stays in Settings › Earlier copies.', [
        { label: 'Carry on', danger: true, fn: function () { changed(); saveNow().then(function (err) { if (err) return; loadProblem = false; renderLibrary(); }); } }, { label: 'Cancel' }]);
    };
    $('#new-story').onclick = function () {
      promptText('New story', 'Title', '', 'Start writing', function (title) {
        var s = C.addStory(state, title);
        changed();
        go('#/s/' + s.id + '/c/' + s.chapters[0].id);
      }, { placeholder: 'You can change it later' });
    };
  }

  function renderDeletedStories() {
    var html = topbar({ back: '#/', title: 'Recently deleted' }) + '<main class="page"><p class="hint">Deleted stories stay here for ' + C.TRASH_DAYS + ' days.</p>';
    if (!state.deleted.length) html += '<p class="empty">Nothing here.</p>';
    html += '<ul class="rows">' + state.deleted.map(function (d) {
      return '<li class="row"><span class="grow"><b>' + esc(d.story.title) + '</b><span class="meta">Deleted ' + esc(ago(d.at)) + ' · ' + fmtWords(C.storyWords(d.story)) + '</span></span>' +
        '<button type="button" class="btn small" data-restore="' + d.story.id + '">Restore</button></li>';
    }).join('') + '</ul></main>';
    view.innerHTML = html;
    $all('[data-restore]', view).forEach(function (b) {
      b.onclick = function () { var s = C.restoreStory(state, b.getAttribute('data-restore')); changed(); toast('Restored “' + s.title + '”'); go('#/s/' + s.id); };
    });
  }

  // ---------------------------------------------------------------- story
  function storyTabs(s, tab) {
    function t(id, label, href) { return '<a role="tab" href="' + href + '" class="tab' + (tab === id ? ' on' : '') + '" aria-selected="' + (tab === id) + '">' + label + '</a>'; }
    return '<nav class="tabs" role="tablist">' + t('chapters', 'Chapters', '#/s/' + s.id) + t('characters', 'Characters', '#/s/' + s.id + '/characters') + t('world', 'World', '#/s/' + s.id + '/world') + t('details', 'Details', '#/s/' + s.id + '/details') + '</nav>';
  }

  function renderChapters(s) {
    var html = topbar({ back: '#/', title: s.title }) + storyTabs(s, 'chapters') + '<main class="page">' +
      '<button type="button" class="btn primary big" id="new-chapter">+ New chapter</button>';
    if (!s.chapters.length) html += '<p class="empty">No chapters yet.</p>';
    html += '<ol class="rows chapters" id="chapter-list" aria-label="Chapters">' + C.chapterGroups(s).map(function (g) {
      var head = '';
      if (g.part) {
        var pw = g.chapters.reduce(function (a, x) { return a + C.wordCount(x.c.body); }, 0);
        head = '<li class="part-head" data-part="' + g.part.id + '"><span class="grow"><span class="part-ttl">' + esc(C.partLabel(s, g.part)) + '</span>' +
          '<span class="meta">' + plural(g.chapters.length, 'chapter') + ' · ' + fmtWords(pw) + '</span></span>' +
          '<button type="button" class="icon more" data-part-more="' + g.part.id + '" aria-label="More for ' + esc(C.partLabel(s, g.part)) + '">⋯</button></li>';
      }
      return head + g.chapters.map(function (x) { return chapterRow(x.c, x.i); }).join('');
    }).join('') + '</ol>';
    function chapterRow(c, i) {
      var w = C.wordCount(c.body);
      return '<li class="row" data-id="' + c.id + '">' +
        '<span class="handle" aria-hidden="true" title="Drag to move">≡</span>' +
        '<a class="grow chapter-link" href="#/s/' + s.id + '/c/' + c.id + '"><span class="num">' + (i + 1) + '</span>' +
        '<span class="ttl">' + esc(c.title.trim() || 'Chapter ' + (i + 1)) + '</span>' +
        '<span class="meta">' + fmtWords(w) + (c.status === 'Done' ? ' · <span class="done">Done</span>' : '') + (c.notes && c.notes.trim() ? ' · notes' : '') + '</span></a>' +
        '<button type="button" class="icon more" data-more="' + c.id + '" aria-label="More for ' + esc(C.chapterLabel(s, c)) + '">⋯</button></li>';
    }
    html += '<p class="center meta">' + fmtWords(C.storyWords(s)) + ' in all · drag ≡ to move a chapter' + (s.parts.length ? ' (also into another part)' : '') + '</p>';
    if (s.chapters.length > 1 && !s.parts.length) html += '<p class="center meta">Group chapters into parts: ⋯ on a chapter > Start a part here</p>';
    var tc = s.trash.filter(function (t) { return t.kind === 'chapter'; }).length;
    if (tc) html += '<p class="center"><a href="#/s/' + s.id + '/trash">Deleted chapters (' + tc + ')</a></p>';
    html += '</main>';
    view.innerHTML = html;
    $('#new-chapter').onclick = function () { var c = C.addChapter(s, ''); changed(); go('#/s/' + s.id + '/c/' + c.id); };
    $all('[data-more]', view).forEach(function (b) { b.onclick = function () { chapterMenu(s, b.getAttribute('data-more')); }; });
    $all('[data-part-more]', view).forEach(function (b) { b.onclick = function () { partMenu(s, b.getAttribute('data-part-more')); }; });
    enableDrag($('#chapter-list'), function (from, to, row) {
      // the part it was dropped in: the nearest part heading above it (none above = no part)
      var part = '', el = row.previousElementSibling;
      while (el && !el.hasAttribute('data-part')) el = el.previousElementSibling;
      if (el) part = el.getAttribute('data-part');
      var was = s.chapters[from].part || '';
      if (C.moveChapter(s, from, to, part)) {
        changed(); renderChapters(s);
        var p = part && C.findPart(s, part);
        toast(part !== was ? (p ? 'Moved into “' + C.partLabel(s, p) + '”' : 'Moved out of the part') : 'Chapter moved');
      } else renderChapters(s);
    });
  }

  /* A part heading's menu: rename, or remove the heading (the chapters stay). */
  function partMenu(s, pid) {
    var p = C.findPart(s, pid); if (!p) return;
    openSheet('<h2>' + esc(C.partLabel(s, p)) + '</h2><p class="hint">A part groups the chapters under its heading. Drag a chapter under another heading to move it into that part.</p>' +
      '<div class="menu">' +
      '<button type="button" class="btn" id="pm-rename">Rename part</button>' +
      '<button type="button" class="btn danger" id="pm-del">Remove this part heading</button>' +
      '</div><div class="row-buttons"><button type="button" class="btn" data-close>Close</button></div>',
    function (el) {
      $('#pm-rename', el).onclick = function () {
        closeSheet();
        promptText('Rename part', 'Part name', p.title, 'Save', function (v) { C.renamePart(s, pid, v); changed(); renderChapters(s); }, { placeholder: 'Part ' + (s.parts.indexOf(p) + 1) });
      };
      $('#pm-del', el).onclick = function () {
        closeSheet();
        var gone = { id: p.id, title: p.title }, members = s.chapters.filter(function (c) { return c.part === pid; }).map(function (c) { return c.id; });
        C.removePart(s, pid); changed(); renderChapters(s);
        toast('Part heading removed (chapters kept)', 'Undo', function () { if (C.restorePart(s, gone, members)) { changed(); renderChapters(s); } });
      };
    });
  }

  function chapterMenu(s, cid) {
    var c = C.findChapter(s, cid), i = C.chapterIndex(s, cid), n = s.chapters.length;
    var opts = '';
    for (var k = 0; k < n; k++) opts += '<option value="' + k + '"' + (k === i ? ' selected' : '') + '>' + (k + 1) + (k === i ? ' (here now)' : '') + '</option>';
    openSheet('<h2>' + esc(C.chapterLabel(s, c)) + '</h2>' +
      '<div class="menu">' +
      '<button type="button" class="btn" id="m-open">Open</button>' +
      '<button type="button" class="btn" id="m-rename">Rename</button>' +
      '<button type="button" class="btn" id="m-up"' + (i === 0 ? ' disabled' : '') + '>Move up</button>' +
      '<button type="button" class="btn" id="m-down"' + (i === n - 1 ? ' disabled' : '') + '>Move down</button>' +
      '<label class="field inline"><span>Move to place</span><select id="m-to">' + opts + '</select></label>' +
      '<button type="button" class="btn" id="m-after">New chapter after this one</button>' +
      '<button type="button" class="btn" id="m-part">' + (c.part && C.findPart(s, c.part) && (i === 0 || s.chapters[i - 1].part !== c.part) ? 'Rename this part' : 'Start a part here') + '</button>' +
      '<button type="button" class="btn" id="m-notes">Chapter notes' + (c.notes && c.notes.trim() ? ' ✓' : '') + '</button>' +
      '<button type="button" class="btn" id="m-dup">Duplicate</button>' +
      '<button type="button" class="btn" id="m-merge"' + (i === n - 1 ? ' disabled' : '') + '>Join with the next chapter</button>' +
      '<button type="button" class="btn" id="m-status">' + (c.status === 'Done' ? 'Mark as draft' : 'Mark as done') + '</button>' +
      '<button type="button" class="btn danger" id="m-del">Delete chapter</button>' +
      '</div><div class="row-buttons"><button type="button" class="btn" data-close>Close</button></div>',
    function (p) {
      function move(to) { closeSheet(); if (C.moveChapter(s, i, to)) { changed(); renderChapters(s); toast('Moved to place ' + (to + 1)); } }
      $('#m-open', p).onclick = function () { closeSheet(); go('#/s/' + s.id + '/c/' + cid); };
      $('#m-rename', p).onclick = function () {
        closeSheet();
        promptText('Rename chapter', 'Chapter title', c.title, 'Save', function (v) { C.updateChapter(s, cid, { title: v.trim() }); changed(); renderChapters(s); }, { placeholder: 'Chapter ' + (i + 1) });
      };
      $('#m-up', p).onclick = function () { move(i - 1); };
      $('#m-down', p).onclick = function () { move(i + 1); };
      $('#m-to', p).onchange = function () { move(+this.value); };
      $('#m-after', p).onclick = function () { closeSheet(); var nc = C.addChapter(s, '', cid); changed(); go('#/s/' + s.id + '/c/' + nc.id); };
      $('#m-notes', p).onclick = function () { chapterNotes(s, cid, function () { renderChapters(s); }); };
      $('#m-part', p).onclick = function () {
        closeSheet();
        var starts = c.part && (i === 0 || s.chapters[i - 1].part !== c.part), cur = starts ? C.findPart(s, c.part) : null;
        var nth = cur ? s.parts.indexOf(cur) + 1 : s.chapters.slice(0, i).reduce(function (a, x, k) { return a + (x.part && (k === 0 || s.chapters[k - 1].part !== x.part) ? 1 : 0); }, 0) + 1;
        promptText(cur ? 'Rename part' : 'Start a part here', 'Part name (optional)', cur ? cur.title : '', cur ? 'Save' : 'Start part', function (v) {
          if (cur) C.renamePart(s, cur.id, v); else C.startPart(s, cid, v);
          changed(); renderChapters(s);
          if (!cur) toast('Part started: this chapter and the ones after it');
        }, { placeholder: 'Part ' + nth + ', or a name like “Book One”' });
      };
      $('#m-dup', p).onclick = function () { closeSheet(); var d = C.duplicateChapter(s, cid); changed(); renderChapters(s); toast('Copy added as chapter ' + (C.chapterIndex(s, d.id) + 1)); };
      $('#m-merge', p).onclick = function () { closeSheet(); joinNext(s, cid); };
      $('#m-status', p).onclick = function () { closeSheet(); C.updateChapter(s, cid, { status: c.status === 'Done' ? 'Draft' : 'Done' }); changed(); renderChapters(s); };
      $('#m-del', p).onclick = function () {
        closeSheet();
        C.deleteChapter(s, cid); changed(); renderChapters(s);
        toast('Chapter deleted', 'Undo', function () { C.restoreFromTrash(s, cid); changed(); route(); });
      };
    });
  }

  function joinNext(s, cid) {
    var next = s.chapters[C.chapterIndex(s, cid) + 1]; if (!next) return;
    var c = C.findChapter(s, cid);
    ask('Join “' + C.chapterLabel(s, next) + '” onto “' + C.chapterLabel(s, c) + '”?', 'Its text is added to the end of this chapter, and the empty chapter goes to Deleted chapters. You can undo it right after.', [
      { label: 'Join', primary: true, fn: function () {
        if (leaveEditor) leaveEditor();
        var u = C.mergeWithNext(s, cid); if (!u) return;
        changed(); route();
        toast('Chapters joined', 'Undo', function () {
          if (leaveEditor) leaveEditor();
          if (!C.unmerge(s, u)) { toast('Not undone: you’ve written in that chapter since'); return; }
          changed(); route();
        });
      } }, { label: 'Cancel' }]);
  }
  /* Private notes for one chapter (what to fix, ideas for it): not part of the story text. */
  function chapterNotes(s, cid, after) {
    var c = C.findChapter(s, cid);
    openSheet('<h2>Notes for ' + esc(C.chapterLabel(s, c)) + '</h2><p class="hint">Only for you: not part of the story text.</p>' +
      '<label class="field"><span>Notes</span><textarea id="cn-text" rows="8" autofocus placeholder="What to fix, ideas, things to remember for this chapter…">' + esc(c.notes || '') + '</textarea></label>' +
      '<div class="row-buttons"><button type="button" class="btn primary" id="cn-done">Done</button></div>',
    function (p) {
      var t = $('#cn-text', p);
      t.addEventListener('input', function () { C.updateChapter(s, cid, { notes: t.value }); changed(); });
      $('#cn-done', p).onclick = function () { closeSheet(); if (after) after(); };
    });
  }

  /* Drag a row by its handle to move it. Calls done(from, to) with 0-based places. */
  function enableDrag(list, done) {
    if (!list) return;
    $all('.handle', list).forEach(function (h) {
      h.addEventListener('pointerdown', function (e) {
        var row = h.closest('li'), rows = $all('li[data-id]', list), from = rows.indexOf(row);
        if (from < 0) return;
        e.preventDefault();
        try { h.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        // grab: where in the row the finger is; shift: how far the row is drawn from where it sits in the list
        var grab = e.clientY - row.getBoundingClientRect().top, shift = 0, lastY = e.clientY, scroller = null;
        row.classList.add('dragging');
        list.classList.add('drag-on');
        function place(y) {
          lastY = y;
          var sib, r;
          // the finger passed the middle of the row above or below: the dragged row takes its place
          while ((sib = row.previousElementSibling) && y < (r = sib.getBoundingClientRect()).top + r.height / 2) list.insertBefore(row, sib);
          while ((sib = row.nextElementSibling) && y > (r = sib.getBoundingClientRect()).top + r.height / 2) list.insertBefore(sib, row);
          var natural = row.getBoundingClientRect().top - shift;
          shift = (y - grab) - natural;
          row.style.transform = 'translateY(' + shift + 'px)';
        }
        function move(ev) { if (ev.pointerId === pid) place(ev.clientY); }
        // near the top or bottom of the screen the list scrolls, so a chapter can go anywhere in a long story
        scroller = setInterval(function () {
          var vh = window.innerHeight;
          if (lastY < 70) { window.scrollBy(0, -12); place(lastY); }
          else if (lastY > vh - 70) { window.scrollBy(0, 12); place(lastY); }
        }, 30);
        var pid = e.pointerId;
        function up(ev) {
          if (ev && ev.pointerId !== pid) return;
          clearInterval(scroller);
          document.removeEventListener('pointermove', move);
          document.removeEventListener('pointerup', up);
          document.removeEventListener('pointercancel', up);
          row.style.transform = '';
          row.classList.remove('dragging');
          list.classList.remove('drag-on');
          var to = $all('li[data-id]', list).indexOf(row);
          // also when it stays in place among the chapters but crossed a part heading
          done(from, to, row);
        }
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
        document.addEventListener('pointercancel', up);
      });
    });
  }

  function renderStoryTrash(s) {
    var html = topbar({ back: '#/s/' + s.id, title: 'Deleted from “' + s.title + '”' }) + '<main class="page"><p class="hint">Deleted chapters, characters and world entries stay here for ' + C.TRASH_DAYS + ' days.</p>';
    if (!s.trash.length) html += '<p class="empty">Nothing here.</p>';
    html += '<ul class="rows">' + s.trash.map(function (t) {
      var name = t.kind === 'chapter' ? (t.item.title || 'Untitled chapter') + ' · ' + fmtWords(C.wordCount(t.item.body)) : t.item.name + (t.kind === 'world' ? ' (' + t.item.kind.toLowerCase() + ')' : ' (character)');
      return '<li class="row"><span class="grow"><b>' + esc(name) + '</b><span class="meta">Deleted ' + esc(ago(t.at)) + '</span></span>' +
        '<button type="button" class="btn small" data-restore="' + t.item.id + '">Restore</button></li>';
    }).join('') + '</ul></main>';
    view.innerHTML = html;
    $all('[data-restore]', view).forEach(function (b) {
      b.onclick = function () { var t = C.restoreFromTrash(s, b.getAttribute('data-restore')); changed(); toast('Restored'); go(t.kind === 'chapter' ? '#/s/' + s.id : '#/s/' + s.id + (t.kind === 'world' ? '/world' : '/characters')); };
    });
  }

  // ---------------------------------------------------------------- chapter editor
  function renderEditor(s, cid) {
    var c = C.findChapter(s, cid);
    if (!c) { go('#/s/' + s.id); return; }
    var nb = C.neighbours(s, cid);
    var opts = C.chapterGroups(s).map(function (g) {
      var o = g.chapters.map(function (y) { var x = y.c, i = y.i; return '<option value="' + x.id + '"' + (x.id === cid ? ' selected' : '') + '>' + (i + 1) + '. ' + esc(x.title.trim() || 'Chapter ' + (i + 1)) + '</option>'; }).join('');
      return g.part ? '<optgroup label="' + esc(C.partLabel(s, g.part)) + '">' + o + '</optgroup>' : o;
    }).join('');
    var inCh = C.charactersIn(s, cid);
    view.innerHTML = '<div class="editor' + (focusMode ? ' focus' : '') + '">' +
      '<header class="top"><a class="icon" href="#/s/' + s.id + '" aria-label="Back to chapters">←</a>' +
      '<select id="jump" class="jump" aria-label="Go to chapter">' + opts + '</select>' +
      '<button type="button" class="icon" id="cast" aria-label="Characters in this chapter" title="Characters in this chapter">☺' + (inCh.length ? '<span class="badge">' + inCh.length + '</span>' : '') + '</button>' +
      '<button type="button" class="icon" id="tools" aria-label="Writing tools" title="Find, focus mode, goals">⋯</button>' +
      '<a class="icon" href="#/notes" aria-label="Notes for autopilot" title="Notes for autopilot">✎</a></header>' +
      '<button type="button" class="unfocus' + (saveFailed ? ' not-saved' : '') + '" id="unfocus" aria-label="Leave focus mode">' + (saveFailed ? 'Not saved' : 'Done') + '</button>' +
      '<input id="ch-title" class="ch-title" type="text" maxlength="200" placeholder="Chapter ' + (nb.index + 1) + '" value="' + esc(c.title) + '" aria-label="Chapter title">' +
      '<textarea id="ch-body" class="ch-body" placeholder="Start writing…" aria-label="Chapter text" spellcheck="true" autocapitalize="sentences"></textarea>' +
      '<footer class="bottom">' +
      '<button type="button" class="btn small" id="prev"' + (nb.prev ? '' : ' disabled') + ' aria-label="Previous chapter">‹ Prev</button>' +
      '<span class="grow center meta"><span id="wc">' + wcText(s, C.wordCount(c.body)) + '</span> · ' + savedSpan() + '</span>' +
      (nb.next ? '<button type="button" class="btn small" id="next" aria-label="Next chapter">Next ›</button>'
               : '<button type="button" class="btn small primary" id="next-new">+ New chapter</button>') +
      '</footer></div>';
    var body = $('#ch-body'), title = $('#ch-title');
    body.value = c.body;
    var wcTimer = null, lastCount = C.wordCount(c.body);
    // words written today (and the daily goal), counted a moment after typing stops and when she leaves the chapter
    function count() {
      clearTimeout(wcTimer); wcTimer = null;
      var now = C.wordCount(body.value), r = C.countWords(state, S.day(Date.now()), now - lastCount);
      lastCount = now;
      var w = $('#wc'); if (w) w.textContent = wcText(s, now);
      if (r.reached) toast('Daily goal reached: ' + fmtWords(r.words) + ' today');
    }
    function remember() { rememberPos(cid, body); }
    leaveEditor = function () { if (wcTimer) count(); remember(); leaveEditor = null; };
    body.addEventListener('input', function () {
      C.updateChapter(s, cid, { body: body.value });
      changed();
      clearTimeout(wcTimer);
      wcTimer = setTimeout(count, 300);
    });
    var posTimer = null;
    function later() { clearTimeout(posTimer); posTimer = setTimeout(remember, 400); }
    body.addEventListener('scroll', later);
    body.addEventListener('keyup', later);
    body.addEventListener('blur', remember);
    title.addEventListener('input', function () {
      C.updateChapter(s, cid, { title: title.value }); changed();
      // the chapter picker shows the new title at once (it used to keep the old one until the screen was redrawn)
      var o = $('#jump option[value="' + cid + '"]'); if (o) o.textContent = (nb.index + 1) + '. ' + (title.value.trim() || 'Chapter ' + (nb.index + 1));
    });
    $('#jump').onchange = function () { go('#/s/' + s.id + '/c/' + this.value); };
    if (nb.prev) $('#prev').onclick = function () { go('#/s/' + s.id + '/c/' + nb.prev.id); };
    if (nb.next) $('#next').onclick = function () { go('#/s/' + s.id + '/c/' + nb.next.id); };
    else $('#next-new').onclick = function () { var n = C.addChapter(s, ''); changed(); go('#/s/' + s.id + '/c/' + n.id); };
    $('#cast').onclick = function () { castSheet(s, cid); };
    $('#tools').onclick = function () { toolsSheet(s, cid); };
    $('#unfocus').onclick = function () { setFocus(false); };
    if (window.InaraFitEditor) window.InaraFitEditor();
    var f = findNext; findNext = null;
    if (f && selectMatch(body, f, 0)) return;
    if (!c.body) setTimeout(function () { body.focus(); }, 60);
    else restorePos(cid, body);
  }
  function wcText(s, n) { return s.chapterGoal ? n.toLocaleString('en') + ' / ' + fmtWords(s.chapterGoal) : fmtWords(n); }

  // where she was in each chapter (cursor + scroll), kept on this phone only
  var POS_KEY = 'inara.pos', posMap = null, leaveEditor = null;
  function positions() {
    if (posMap) return posMap;
    try { posMap = JSON.parse(localStorage.getItem(POS_KEY) || '{}') || {}; } catch (e) { posMap = {}; }
    if (typeof posMap !== 'object' || Array.isArray(posMap)) posMap = {};
    return posMap;
  }
  function rememberPos(cid, body) {
    if (!body || !body.isConnected) return;
    var m = positions();
    delete m[cid];
    m[cid] = { c: body.selectionStart || 0, y: Math.round(body.scrollTop) || 0 };
    var ks = Object.keys(m); if (ks.length > 300) ks.slice(0, ks.length - 300).forEach(function (k) { delete m[k]; });
    try { localStorage.setItem(POS_KEY, JSON.stringify(m)); } catch (e) { /* private mode / full: only for this visit */ }
  }
  function restorePos(cid, body) {
    var p = positions()[cid]; if (!p) return;
    var c = Math.min(p.c || 0, body.value.length);
    try { body.setSelectionRange(c, c); } catch (e) { /* not focusable yet */ }
    requestAnimationFrame(function () { body.scrollTop = p.y || 0; });
  }

  // focus mode: only the text (the bars come back with Done)
  var focusMode = false;
  try { focusMode = localStorage.getItem('inara.focus') === '1'; } catch (e) { /* private mode */ }
  function setFocus(on) {
    focusMode = !!on;
    try { localStorage.setItem('inara.focus', focusMode ? '1' : '0'); } catch (e) { /* private mode */ }
    var ed = $('.editor'); if (ed) ed.classList.toggle('focus', focusMode);
    if (window.InaraFitEditor) window.InaraFitEditor();
  }

  // ---------------------------------------------------------------- writing tools: find & replace, focus, goals
  var lastFind = null, findNext = null;
  /* Selects the next match after `from` in the textarea (wrapping to the start); false if there is none. */
  function selectMatch(body, f, from) {
    var all = C.findInText(body.value, f.q, f.opts);
    if (!all.length) return false;
    var m = all.filter(function (x) { return x.at >= from; })[0] || all[0];
    setTimeout(function () {
      body.focus();
      try { body.setSelectionRange(m.at, m.at + m.len); } catch (e) { /* old */ }
      scrollToSelection(body, m.at);
    }, 60);
    return true;
  }
  // a textarea doesn't scroll to a selection by itself everywhere: measure the line with a hidden copy
  function scrollToSelection(body, at) {
    var mirror = document.createElement('div'), cs = getComputedStyle(body);
    ['fontFamily', 'fontSize', 'lineHeight', 'paddingLeft', 'paddingRight', 'letterSpacing', 'wordSpacing'].forEach(function (k) { mirror.style[k] = cs[k]; });
    mirror.style.cssText += ';position:absolute;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;width:' + body.clientWidth + 'px';
    mirror.textContent = body.value.slice(0, at) + '\u200b';
    document.body.appendChild(mirror);
    var y = mirror.scrollHeight;
    mirror.remove();
    body.scrollTop = Math.max(0, y - body.clientHeight / 3);
  }
  function toolsSheet(s, cid) {
    var bodyEl = $('#ch-body'), cursor = bodyEl ? bodyEl.selectionStart : 0, c = C.findChapter(s, cid);
    var canSplit = bodyEl && cursor > 0 && bodyEl.value.slice(0, cursor).trim() && bodyEl.value.slice(cursor).trim();
    var today = C.wordsToday(state, S.day(Date.now())), goal = state.settings.dailyGoal || 0;
    openSheet('<h2>Writing tools</h2>' +
      '<p class="meta">Today: ' + fmtWords(today) + (goal ? ' of ' + goal.toLocaleString('en') + (today >= goal ? ' ✓' : '') : '') + '</p>' +
      '<div class="row-buttons">' +
      '<button type="button" class="btn" id="t-find">Find & replace</button>' +
      (lastFind ? '<button type="button" class="btn" id="t-next">Next “' + esc(lastFind.q.slice(0, 20)) + '”</button>' : '') +
      '<button type="button" class="btn" id="t-focus">' + (focusMode ? 'Leave focus mode' : 'Focus mode') + '</button>' +
      '<button type="button" class="btn" id="t-notes">Chapter notes' + (c.notes && c.notes.trim() ? ' ✓' : '') + '</button>' +
      '<button type="button" class="btn" id="t-split"' + (canSplit ? '' : ' disabled') + '>Split chapter at the cursor</button></div>' +
      (canSplit ? '' : '<p class="hint">To split this chapter in two, first tap in the text where the new chapter should start.</p>') +
      '<label class="field"><span>Words per chapter in this story (goal)</span><input id="t-cgoal" type="text" inputmode="numeric" placeholder="No goal" value="' + (s.chapterGoal || '') + '"></label>' +
      '<label class="field"><span>Words per day (goal)</span><input id="t-dgoal" type="text" inputmode="numeric" placeholder="No goal" value="' + (goal || '') + '"></label>' +
      '<div class="row-buttons"><button type="button" class="btn primary" id="t-done">Done</button></div>',
    function (p) {
      function goals() {
        var cg = C.goalNumber($('#t-cgoal', p).value), dg = C.goalNumber($('#t-dgoal', p).value);
        if (cg !== (s.chapterGoal || 0) || dg !== (state.settings.dailyGoal || 0)) {
          s.chapterGoal = cg;
          if (dg) state.settings.dailyGoal = dg; else delete state.settings.dailyGoal;
          changed();
          var w = $('#wc'), b = $('#ch-body'); if (w && b) w.textContent = wcText(s, C.wordCount(b.value));
        }
      }
      $('#t-done', p).onclick = function () { goals(); closeSheet(); };
      $('#t-find', p).onclick = function () { goals(); findSheet(s, cid); };
      $('#t-focus', p).onclick = function () { goals(); closeSheet(); setFocus(!focusMode); };
      $('#t-notes', p).onclick = function () { goals(); chapterNotes(s, cid); };
      $('#t-split', p).onclick = function () {
        goals(); closeSheet();
        if (leaveEditor) leaveEditor();
        var before = c.body, n = C.splitChapter(s, cid, cursor);
        if (!n) return;
        changed(); go('#/s/' + s.id + '/c/' + n.id);
        toast('Split: the rest is now chapter ' + (C.chapterIndex(s, n.id) + 1), 'Undo', function () {
          if (leaveEditor) leaveEditor();
          if (!C.unsplit(s, cid, n.id, before)) { toast('It was changed since: use “Join with the next chapter” instead'); return; }
          changed(); go('#/s/' + s.id + '/c/' + cid);
        });
      };
      if ($('#t-next', p)) $('#t-next', p).onclick = function () { goals(); closeSheet(); findAgain(s, cid); };
    });
  }
  function findAgain(s, cid) {
    var body = $('#ch-body'), f = lastFind;
    var here = C.findInText(body.value, f.q, f.opts), from = body.selectionEnd || 0;
    if (here.some(function (x) { return x.at >= from && x.at !== body.selectionStart; })) { selectMatch(body, f, from); return; }
    // nothing further in this chapter: the next chapter that has it (wrapping around)
    var i = C.chapterIndex(s, cid), n = s.chapters.length;
    for (var k = 1; k <= n; k++) {
      var c = s.chapters[(i + k) % n];
      if (C.findInText(c.body, f.q, f.opts).length) {
        if (c.id === cid) { selectMatch(body, f, 0); return; }
        findNext = f; go('#/s/' + s.id + '/c/' + c.id); return;
      }
    }
    toast('“' + f.q + '” isn’t in this story any more');
  }
  function findSheet(s, cid) {
    var f = lastFind || { q: '', r: '', opts: {} };
    openSheet('<h2>Find in this story</h2>' +
      '<label class="field"><span>Find</span><input id="fr-find" type="text" autofocus autocapitalize="off" autocomplete="off" value="' + esc(f.q) + '"></label>' +
      '<label class="field"><span>Replace with</span><input id="fr-repl" type="text" autocapitalize="off" autocomplete="off" value="' + esc(f.r || '') + '"></label>' +
      '<label class="check"><input type="checkbox" id="fr-case"' + (f.opts.matchCase ? ' checked' : '') + '> Match capitals</label>' +
      '<label class="check"><input type="checkbox" id="fr-word"' + (f.opts.wholeWord ? ' checked' : '') + '> Whole words only</label>' +
      '<p class="meta" id="fr-count" aria-live="polite"></p><ul class="rows" id="fr-list"></ul>' +
      '<div class="row-buttons"><button type="button" class="btn primary" id="fr-all" disabled>Replace all</button><button type="button" class="btn" data-close>Close</button></div>',
    function (p) {
      var q = $('#fr-find', p), r = $('#fr-repl', p), mc = $('#fr-case', p), ww = $('#fr-word', p);
      function cur() { return { q: q.value, r: r.value, opts: { matchCase: mc.checked, wholeWord: ww.checked } }; }
      function show() {
        var c = cur(), hits = C.findInStory(s, c.q, c.opts), per = {}, order = [];
        lastFind = c.q ? c : null;
        hits.forEach(function (h) { if (!per[h.cid]) { per[h.cid] = 0; order.push(h.cid); } per[h.cid]++; });
        $('#fr-count', p).textContent = !c.q ? '' : hits.length ? plural(hits.length, 'match', 'matches') + ' in ' + plural(order.length, 'chapter') : 'Not found in this story';
        $('#fr-list', p).innerHTML = order.slice(0, 50).map(function (id) {
          var ch = C.findChapter(s, id);
          return '<li class="row"><button type="button" class="linkish grow" data-go="' + id + '"><span class="grow">' + esc(C.chapterLabel(s, ch)) + '</span><span class="meta">' + per[id] + '</span></button></li>';
        }).join('');
        $('#fr-all', p).disabled = !hits.length;
        $all('[data-go]', p).forEach(function (b) {
          b.onclick = function () {
            var id = b.getAttribute('data-go');
            findNext = cur(); closeSheet();
            if (id === cid && $('#ch-body')) { var f2 = findNext; findNext = null; selectMatch($('#ch-body'), f2, 0); }
            else go('#/s/' + s.id + '/c/' + id);
          };
        });
        return { hits: hits.length, chapters: order.length };
      }
      [q, r].forEach(function (el) { el.addEventListener('input', show); });
      [mc, ww].forEach(function (el) { el.addEventListener('change', show); });
      $('#fr-all', p).onclick = function () {
        var c = cur(), n = show();
        if (!n.hits) return;
        ask('Replace ' + plural(n.hits, 'match', 'matches') + '?', '“' + c.q + '” becomes “' + c.r + '” in ' + plural(n.chapters, 'chapter') + '. You can undo it right after.', [
          { label: 'Replace all', primary: true, fn: function () {
            if (leaveEditor) leaveEditor();
            var res = C.replaceInStory(s, c.q, c.r, c.opts);
            changed(); route();
            toast('Replaced ' + plural(res.count, 'match', 'matches'), 'Undo', function () {
              if (leaveEditor) leaveEditor();
              if (C.replaceUndo(s, res.undo) < 0) { toast('Not undone: you’ve written in those chapters since'); return; }
              changed(); route(); toast('Put back');
            });
          } },
          { label: 'Cancel' }]);
      };
      show();
    });
  }

  function castSheet(s, cid) {
    var world = s.world || [];
    if (!s.characters.length && !world.length) {
      ask('Characters', 'This story has no characters yet. Add them in the Characters tab, then tick who is in each chapter.', [
        { label: 'Add a character', primary: true, fn: function () { newCharacter(s); } }, { label: 'Close' }]);
      return;
    }
    var named = C.namedNotTicked(s, cid), wnamed = C.worldNamedNotTicked(s, cid), all = named.length + wnamed.length;
    openSheet('<h2>' + (world.length ? 'Who and what is in this chapter?' : 'Who’s in this chapter?') + '</h2><p class="hint">Tick the characters' + (world.length ? ', places and things' : '') + ' that appear here. Tap a name to see the details.</p>' +
      (all ? '<div class="warn">Named in this chapter: ' + named.map(function (ch) { return esc(ch.name); }).concat(wnamed.map(function (w) { return esc(w.name); })).join(', ') + ' <button type="button" class="btn small" id="tick-named">Tick ' + (all === 1 ? 'it' : 'all ' + all) + '</button></div>' : '') +
      (s.characters.length ? '<ul class="rows">' + s.characters.map(function (ch) {
        var on = ch.chapters.indexOf(cid) >= 0;
        return '<li class="row"><input type="checkbox" id="cb-' + ch.id + '" data-ch="' + ch.id + '"' + (on ? ' checked' : '') + ' aria-label="' + esc(ch.name) + ' is in this chapter">' +
          '<button type="button" class="linkish grow" data-peek="' + ch.id + '">' + avatar(ch) + '<span><b>' + esc(ch.name) + '</b><span class="meta">' + esc(ch.role) + '</span></span></button></li>';
      }).join('') + '</ul>' : '<p class="hint">No characters yet (Characters tab).</p>') +
      (world.length ? '<h3>World</h3><ul class="rows">' + world.map(function (w) {
        var on = w.chapters.indexOf(cid) >= 0;
        return '<li class="row"><input type="checkbox" data-wc="' + w.id + '"' + (on ? ' checked' : '') + ' aria-label="' + esc(w.name) + ' is in this chapter">' +
          '<button type="button" class="linkish grow" data-wpeek="' + w.id + '"><span><b>' + esc(w.name) + '</b><span class="meta">' + esc(WORLD_ONE[w.kind]) + '</span></span></button></li>';
      }).join('') + '</ul>' : '') +
      '<div class="row-buttons"><button type="button" class="btn" data-close>Done</button></div>',
    function (p) {
      $all('[data-ch]', p).forEach(function (cb) { cb.onchange = function () { C.setAppears(s, cb.getAttribute('data-ch'), cid, cb.checked); changed(); castBadge(s, cid); }; });
      $all('[data-wc]', p).forEach(function (cb) { cb.onchange = function () { C.setWorldIn(s, cb.getAttribute('data-wc'), cid, cb.checked); changed(); }; });
      $all('[data-peek]', p).forEach(function (b) { b.onclick = function () { peekCharacter(s, b.getAttribute('data-peek'), cid); }; });
      $all('[data-wpeek]', p).forEach(function (b) { b.onclick = function () { peekWorld(s, b.getAttribute('data-wpeek'), cid); }; });
      if ($('#tick-named', p)) $('#tick-named', p).onclick = function () {
        named.forEach(function (ch) { C.setAppears(s, ch.id, cid, true); });
        wnamed.forEach(function (w) { C.setWorldIn(s, w.id, cid, true); });
        changed(); castBadge(s, cid); castSheet(s, cid);
      };
    });
  }
  function peekWorld(s, id, cid) {
    var w = C.findWorld(s, id); if (!w) return castSheet(s, cid);
    var parts = [['Also called', w.aka], ['About it', w.about], ['Notes', w.notes]].filter(function (x) { return x[1] && x[1].trim(); });
    openSheet('<h2>' + esc(w.name) + '</h2><p class="meta">' + esc(WORLD_ONE[w.kind]) + '</p>' +
      (parts.length ? parts.map(function (x) { return '<h3>' + x[0] + '</h3><p class="pre">' + esc(x[1]) + '</p>'; }).join('') : '<p class="hint">No details yet.</p>') +
      '<div class="row-buttons"><button type="button" class="btn" id="pk-back">Back</button><a class="btn" href="#/s/' + s.id + '/w/' + id + '" id="pk-edit">Edit</a></div>',
    function (p) {
      $('#pk-back', p).onclick = function () { castSheet(s, cid); };
      $('#pk-edit', p).onclick = function () { closeSheet(); };
    });
  }
  function castBadge(s, cid) {
    var b = $('#cast'); if (!b) return;
    var n = C.charactersIn(s, cid).length, el = $('.badge', b);
    if (!n) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('span'); el.className = 'badge'; b.appendChild(el); }
    el.textContent = n;
  }
  function peekCharacter(s, id, cid) {
    var ch = C.findCharacter(s, id);
    var parts = [['Also called', ch.aka], ['Age', ch.age], ['Looks', ch.look], ['Personality', ch.personality], ['Backstory', ch.backstory], ['Wants', ch.goals], ['Notes', ch.notes]]
      .filter(function (x) { return x[1] && x[1].trim(); });
    openSheet('<h2>' + avatar(ch) + ' ' + esc(ch.name) + '</h2><p class="meta">' + esc(ch.role) + '</p>' +
      (parts.length ? parts.map(function (x) { return '<h3>' + x[0] + '</h3><p class="pre">' + esc(x[1]) + '</p>'; }).join('') : '<p class="hint">No details yet.</p>') +
      (C.linksOf(s, id).length ? '<h3>Relationships</h3><p>' + C.linksOf(s, id).map(function (l) { return '<b>' + esc(l.ch.name) + '</b> · ' + esc((l.mine ? ch : l.ch).name) + ': ' + esc(l.label); }).join('<br>') + '</p>' : '') +
      '<div class="row-buttons"><button type="button" class="btn" id="pk-back">Back</button><a class="btn" href="#/s/' + s.id + '/p/' + id + '" id="pk-edit">Edit</a></div>',
    function (p) {
      $('#pk-back', p).onclick = function () { castSheet(s, cid); };
      $('#pk-edit', p).onclick = function () { closeSheet(); };
    });
  }

  // ---------------------------------------------------------------- characters
  var COVER_HEX = { plum: '#8E5BB5', rose: '#C0607A', teal: '#4E8C8A', amber: '#C7843B', blue: '#5A74B8', green: '#6E9C4F', red: '#B5564E', slate: '#6B7280' };
  var COLORS = ['#8E5BB5', '#C0607A', '#4E8C8A', '#C7843B', '#5A74B8', '#6E9C4F', '#B5564E', '#7A6A9E'];
  function avatar(ch) {
    var h = 0; for (var i = 0; i < ch.id.length; i++) h = (h * 31 + ch.id.charCodeAt(i)) >>> 0;
    var init = (ch.name.trim()[0] || '?').toUpperCase();
    if (ch.photo) return '<img class="avatar" src="' + ch.photo + '" alt="" aria-hidden="true">';
    return '<span class="avatar" style="background:' + COLORS[h % COLORS.length] + '" aria-hidden="true">' + esc(init) + '</span>';
  }
  function newCharacter(s) {
    promptText('New character', 'Name', '', 'Add', function (name) {
      var ch = C.addCharacter(s, name, s.characters.length ? 'Supporting' : 'Main');
      changed();
      go('#/s/' + s.id + '/p/' + ch.id);
    });
  }
  function renderCharacters(s) {
    var q = renderCharacters.q || '';
    var html = topbar({ back: '#/', title: s.title }) + storyTabs(s, 'characters') + '<main class="page">' +
      '<button type="button" class="btn primary big" id="new-char">+ New character</button>' +
      (s.characters.length && s.chapters.length ? '<p class="center"><a href="#/s/' + s.id + '/grid">Who’s in which chapter (table)</a></p>' : '');
    if (s.characters.length > 5) html += '<input type="search" id="char-q" class="search" placeholder="Find a character" value="' + esc(q) + '" aria-label="Find a character">';
    var groups = C.groupedCharacters(s);
    if (!groups.length) html += '<div class="empty"><p>Keep your cast in one place: who they are, how they look, what they want, and which chapters they’re in.</p></div>';
    html += '<div id="char-groups">';
    groups.forEach(function (g) {
      html += '<h2 class="group">' + esc(g.role) + ' <span class="meta">(' + g.list.length + ')</span></h2><ul class="rows">' + g.list.map(function (ch) {
        var line = (ch.personality || ch.look || ch.backstory || '').split('\n')[0].slice(0, 90);
        var n = ch.chapters.length;
        return '<li class="row char" data-name="' + esc(ch.name.toLowerCase()) + '"><a class="grow charlink" href="#/s/' + s.id + '/p/' + ch.id + '">' + avatar(ch) +
          '<span><b>' + esc(ch.name) + '</b><span class="meta">' + (line ? esc(line) + ' · ' : '') + (n ? 'in ' + plural(n, 'chapter') : 'not in a chapter yet') + '</span></span></a></li>';
      }).join('') + '</ul>';
    });
    html += '</div>';
    var tc = s.trash.filter(function (t) { return t.kind === 'character'; }).length;
    if (tc) html += '<p class="center"><a href="#/s/' + s.id + '/trash">Deleted characters (' + tc + ')</a></p>';
    html += '</main>';
    view.innerHTML = html;
    $('#new-char').onclick = function () { newCharacter(s); };
    var qi = $('#char-q');
    if (qi) {
      var filter = function () {
        renderCharacters.q = qi.value;
        var v = qi.value.trim().toLowerCase();
        $all('li.char', view).forEach(function (li) { li.hidden = v && li.getAttribute('data-name').indexOf(v) < 0; });
      };
      qi.oninput = filter; filter();
    }
  }
  /* A table: characters down the side, chapters across; tap a cell to tick or untick. ◦ = named in the text but not
     ticked. Wide stories scroll sideways inside the table only. */
  function renderGrid(s) {
    var chs = s.characters, cs = s.chapters;
    var named = {};
    chs.forEach(function (ch) { C.mentions(s, ch.id).forEach(function (cid) { named[ch.id + '|' + cid] = 1; }); });
    var html = topbar({ back: '#/s/' + s.id + '/characters', title: 'Who’s in which chapter' }) + '<main class="page">' +
      '<p class="hint">Tap a square to tick or untick. ● in the chapter · ◦ named in the text but not ticked.</p>';
    if (!chs.length || !cs.length) html += '<p class="empty">Add characters and chapters first.</p>';
    else {
      html += '<div class="grid-wrap"><table class="grid"><thead><tr><th scope="col" class="corner"></th>' +
        cs.map(function (c, i) { return '<th scope="col" title="' + esc(C.chapterLabel(s, c)) + '">' + (i + 1) + '</th>'; }).join('') + '<th scope="col">All</th></tr></thead><tbody>' +
        chs.map(function (ch) {
          return '<tr><th scope="row"><a href="#/s/' + s.id + '/p/' + ch.id + '">' + esc(ch.name) + '</a></th>' + cs.map(function (c, i) {
            var on = ch.chapters.indexOf(c.id) >= 0, nm = !on && named[ch.id + '|' + c.id];
            return '<td><button type="button" class="cell' + (on ? ' on' : nm ? ' named' : '') + '" data-p="' + ch.id + '" data-c="' + c.id + '" aria-pressed="' + on + '" aria-label="' + esc(ch.name) + ' in chapter ' + (i + 1) + '">' + (on ? '●' : nm ? '◦' : '') + '</button></td>';
          }).join('') + '<td class="meta" data-row="' + ch.id + '">' + ch.chapters.length + '</td></tr>';
        }).join('') +
        '<tr><th scope="row" class="meta">Characters</th>' + cs.map(function (c) { return '<td class="meta" data-col="' + c.id + '">' + C.charactersIn(s, c.id).length + '</td>'; }).join('') + '<td></td></tr>' +
        '</tbody></table></div>';
    }
    html += '</main>';
    view.innerHTML = html;
    $all('.cell', view).forEach(function (b) {
      b.onclick = function () {
        var pid = b.getAttribute('data-p'), cid = b.getAttribute('data-c'), on = b.getAttribute('aria-pressed') !== 'true';
        C.setAppears(s, pid, cid, on); changed();
        // just this square and the two totals (no redraw: finding names in a long story takes a moment)
        var nm = !on && named[pid + '|' + cid];
        b.className = 'cell' + (on ? ' on' : nm ? ' named' : '');
        b.textContent = on ? '●' : nm ? '◦' : '';
        b.setAttribute('aria-pressed', String(on));
        var rt = $('[data-row="' + pid + '"]', view), ct = $('[data-col="' + cid + '"]', view);
        if (rt) rt.textContent = C.findCharacter(s, pid).chapters.length;
        if (ct) ct.textContent = C.charactersIn(s, cid).length;
      };
    });
  }
  function renderCharacter(s, id) {
    var ch = C.findCharacter(s, id);
    if (!ch) { go('#/s/' + s.id + '/characters'); return; }
    function area(f, label, hint) {
      return '<label class="field"><span>' + label + '</span><textarea data-f="' + f + '" rows="3" placeholder="' + esc(hint) + '">' + esc(ch[f]) + '</textarea></label>';
    }
    var mentioned = C.mentions(s, id), named = mentioned.filter(function (cid) { return ch.chapters.indexOf(cid) < 0; });
    var html = topbar({ back: '#/s/' + s.id + '/characters', title: ch.name }) + '<main class="page form">' +
      '<div class="char-head"><button type="button" class="photo-btn" id="photo" aria-label="' + (ch.photo ? 'Change or remove the photo' : 'Add a photo') + '">' + avatar(ch) + '<span class="photo-tag">' + (ch.photo ? 'Change' : '+ Photo') + '</span></button>' +
      '<label class="field grow"><span>Name</span><input data-f="name" type="text" maxlength="120" value="' + esc(ch.name) + '"></label></div>' +
      '<label class="field"><span>Also called</span><input data-f="aka" type="text" maxlength="200" value="' + esc(ch.aka || '') + '" placeholder="Nicknames, titles: Bee, Mr. B"></label>' +
      '<label class="field"><span>Role in the story</span><select data-f="role">' + C.ROLES.map(function (r) { return '<option' + (r === ch.role ? ' selected' : '') + '>' + r + '</option>'; }).join('') + '</select></label>' +
      '<label class="field"><span>Age</span><input data-f="age" type="text" maxlength="60" value="' + esc(ch.age) + '" placeholder="e.g. 17, or “early thirties”"></label>' +
      area('look', 'How they look', 'Hair, eyes, height, style, scars…') +
      area('personality', 'Personality', 'Kind, stubborn, funny, secretive…') +
      area('backstory', 'Backstory', 'Where they come from, what happened to them') +
      area('goals', 'What they want', 'Their goal, and what stands in the way') +
      area('notes', 'Other notes', 'Relationships, quotes, ideas…') +
      '<h2 class="group">Relationships</h2><ul class="rows" id="links">' + linkRows(s, id) + '</ul>' +
      (s.characters.length > 1 ? '<button type="button" class="btn small" id="add-link">+ Add a relationship</button>' : '<p class="hint">Add more characters to note how they’re related.</p>') +
      '<h2 class="group">In these chapters</h2>' +
      (named.length ? '<div class="warn" id="named">Named in ' + plural(named.length, 'chapter') + (named.length === 1 ? ' that isn’t ticked. ' : ' that aren’t ticked. ') + '<button type="button" class="btn small" id="tick-named">Tick ' + (named.length === 1 ? 'it' : 'them') + '</button></div>' : '') +
      (s.chapters.length ? '<ul class="rows">' + s.chapters.map(function (c, i) {
        return '<li class="row"><label class="check grow"><input type="checkbox" data-ap="' + c.id + '"' + (ch.chapters.indexOf(c.id) >= 0 ? ' checked' : '') + '> ' + (i + 1) + '. ' + esc(c.title.trim() || 'Chapter ' + (i + 1)) +
          (mentioned.indexOf(c.id) >= 0 ? ' <span class="meta inline">named here</span>' : '') + '</label></li>';
      }).join('') + '</ul>' : '<p class="hint">No chapters yet.</p>') +
      '<div class="row-buttons"><button type="button" class="btn small" id="ch-up">Move up</button><button type="button" class="btn small" id="ch-down">Move down</button>' +
      '<button type="button" class="btn small danger" id="ch-del">Delete character</button></div>' +
      '<p class="meta center">' + savedSpan() + '</p></main>';
    view.innerHTML = html;
    $all('[data-f]', view).forEach(function (el) {
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', function () {
        var patch = {}; patch[el.getAttribute('data-f')] = el.value;
        if (el.getAttribute('data-f') === 'name' && !el.value.trim()) return;
        C.updateCharacter(s, id, patch); changed();
        if (el.getAttribute('data-f') === 'name') { var h1 = $('header h1'); if (h1) h1.textContent = el.value; }
      });
    });
    $all('[data-ap]', view).forEach(function (cb) { cb.onchange = function () { C.setAppears(s, id, cb.getAttribute('data-ap'), cb.checked); changed(); }; });
    $('#photo').onclick = function () {
      if (!ch.photo) return pickPhoto(s, id);
      ask(ch.name + '’s photo', '', [
        { label: 'Choose another', primary: true, fn: function () { pickPhoto(s, id); } },
        { label: 'Remove photo', danger: true, fn: function () { C.setPhoto(s, id, ''); changed(); renderCharacter(s, id); } },
        { label: 'Cancel' }]);
    };
    if ($('#tick-named')) $('#tick-named').onclick = function () {
      named.forEach(function (cid) { C.setAppears(s, id, cid, true); }); changed(); renderCharacter(s, id); toast('Ticked ' + plural(named.length, 'chapter'));
    };
    if ($('#add-link')) $('#add-link').onclick = function () { linkSheet(s, id); };
    wireLinks(s, id);
    $('#ch-up').onclick = function () { toast(C.moveCharacter(s, id, -1) ? (changed(), 'Moved up in ' + ch.role) : 'Already first in ' + ch.role); };
    $('#ch-down').onclick = function () { toast(C.moveCharacter(s, id, 1) ? (changed(), 'Moved down in ' + ch.role) : 'Already last in ' + ch.role); };
    $('#ch-del').onclick = function () {
      C.deleteCharacter(s, id); changed(); go('#/s/' + s.id + '/characters');
      toast(ch.name + ' deleted', 'Undo', function () { C.restoreFromTrash(s, id); changed(); route(); });
    };
  }

  /* A photo from her library, cropped to a square and shrunk (so it stays small in the app and in backups). */
  function pickPhoto(s, id) {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      var url = URL.createObjectURL(f), img = new Image();
      img.onload = function () {
        var size = 320, side = Math.min(img.naturalWidth, img.naturalHeight), cv = document.createElement('canvas');
        cv.width = cv.height = size;
        var g = cv.getContext('2d');
        g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
        URL.revokeObjectURL(url);
        var data = '', q = 0.85;
        do { data = cv.toDataURL('image/jpeg', q); q -= 0.15; } while (data.length > 150000 && q > 0.3);
        if (!C.setPhoto(s, id, data)) { toast('Couldn’t use that picture'); return; }
        changed(); if (location.hash === '#/s/' + s.id + '/p/' + id) renderCharacter(s, id);
      };
      img.onerror = function () { URL.revokeObjectURL(url); toast('Couldn’t open that picture'); };
      img.src = url;
    };
    inp.click();
  }
  function linkRows(s, id) {
    var ls = C.linksOf(s, id);
    if (!ls.length) return '<li class="row"><span class="hint">None yet.</span></li>';
    return ls.map(function (l) {
      return '<li class="row"><a class="grow charlink" href="#/s/' + s.id + '/p/' + l.ch.id + '">' + avatar(l.ch) + '<span><b>' + esc(l.ch.name) + '</b><span class="meta">' +
        esc((l.mine ? C.findCharacter(s, id) : l.ch).name) + ': ' + esc(l.label) + '</span></span></a>' +
        (l.mine ? '<button type="button" class="icon" data-link="' + l.ch.id + '" aria-label="Change how they’re related to ' + esc(l.ch.name) + '">⋯</button>' : '') + '</li>';
    }).join('');
  }
  function wireLinks(s, id) { $all('[data-link]', view).forEach(function (b) { b.onclick = function () { linkSheet(s, id, b.getAttribute('data-link')); }; }); }
  function linkSheet(s, id, toId) {
    var me = C.findCharacter(s, id), cur = toId ? (me.links || []).filter(function (l) { return l.to === toId; })[0] : null;
    var others = s.characters.filter(function (o) { return o.id !== id; });
    openSheet('<h2>' + esc(me.name) + ' and…</h2>' +
      '<label class="field"><span>Who</span><select id="lk-to">' + others.map(function (o) { return '<option value="' + o.id + '"' + (o.id === toId ? ' selected' : '') + '>' + esc(o.name) + '</option>'; }).join('') + '</select></label>' +
      '<label class="field"><span>What is ' + esc(me.name) + ' to them?</span><input id="lk-label" type="text" maxlength="80" value="' + esc(cur ? cur.label : '') + '" placeholder="older sister, best friend, rival, secretly in love…" autofocus></label>' +
      '<div class="row-buttons"><button type="button" class="btn primary" id="lk-ok">Save</button>' + (cur ? '<button type="button" class="btn danger" id="lk-del">Remove</button>' : '') + '<button type="button" class="btn" data-close>Cancel</button></div>',
    function (p) {
      function done() { changed(); closeSheet(); var ul = $('#links'); if (ul) { ul.innerHTML = linkRows(s, id); wireLinks(s, id); } }
      $('#lk-ok', p).onclick = function () {
        var to = $('#lk-to', p).value, label = $('#lk-label', p).value.trim();
        if (!label) { $('#lk-label', p).focus(); return; }
        if (toId && to !== toId) C.setLink(s, id, toId, '');
        C.setLink(s, id, to, label); done();
      };
      if ($('#lk-del', p)) $('#lk-del', p).onclick = function () { C.setLink(s, id, toId, ''); done(); };
    });
  }

  // ---------------------------------------------------------------- story details
  // ---------------------------------------------------------------- the world: places, things, groups, lore
  var WORLD_LABEL = { Place: 'Places', Thing: 'Things', Group: 'Groups', Lore: 'Lore & rules' };
  var WORLD_ONE = { Place: 'place', Thing: 'thing', Group: 'group', Lore: 'piece of lore' };
  var WORLD_HINT = { Place: 'What it looks, sounds and smells like; who lives there; what happened here',
    Thing: 'What it is, who has it, why it matters', Group: 'Who’s in it, what they want, how they work',
    Lore: 'How it works: magic, history, customs, rules' };
  function newWorld(s, kind) {
    var k = kind || 'Place';
    openSheet('<h2>Add to the world</h2><p class="hint">Places, things, groups and lore, so the details stay the same in every chapter.</p>' +
      '<div class="seg" role="radiogroup" aria-label="Kind">' + C.WORLD_KINDS.map(function (x) {
        return '<button type="button" class="btn small' + (x === k ? ' primary' : '') + '" role="radio" aria-checked="' + (x === k) + '" data-kind="' + x + '">' + esc(WORLD_LABEL[x].replace(' & rules', '')) + '</button>';
      }).join('') + '</div>' +
      '<label class="field"><span>Name</span><input id="pt" type="text" autofocus maxlength="120" placeholder="e.g. The Old Mill"></label>' +
      '<div class="row-buttons"><button type="button" class="btn primary" id="pt-ok">Add</button><button type="button" class="btn" data-close>Cancel</button></div>',
    function (p) {
      var inp = $('#pt', p);
      $all('[data-kind]', p).forEach(function (b) {
        b.onclick = function () {
          k = b.getAttribute('data-kind');
          $all('[data-kind]', p).forEach(function (x) { var on = x === b; x.classList.toggle('primary', on); x.setAttribute('aria-checked', String(on)); });
          inp.placeholder = { Place: 'e.g. The Old Mill', Thing: 'e.g. Lola’s locket', Group: 'e.g. The Night Watch', Lore: 'e.g. How the curse works' }[k];
          inp.focus();
        };
      });
      function ok() {
        if (!inp.value.trim()) { inp.focus(); return; }
        closeSheet();
        var w = C.addWorld(s, inp.value, k); changed(); go('#/s/' + s.id + '/w/' + w.id);
      }
      $('#pt-ok', p).onclick = ok;
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    });
  }
  function renderWorld(s) {
    var q = renderWorld.q || '';
    var html = topbar({ back: '#/', title: s.title }) + storyTabs(s, 'world') + '<main class="page">' +
      '<button type="button" class="btn primary big" id="new-world">+ Add a place, thing…</button>';
    if ((s.world || []).length > 5) html += '<input type="search" id="world-q" class="search" placeholder="Find in the world" value="' + esc(q) + '" aria-label="Find in the world">';
    var groups = C.groupedWorld(s);
    if (!groups.length) html += '<div class="empty"><p>Keep the places, things, groups and rules of your story in one place, and which chapters they’re in.</p></div>';
    groups.forEach(function (g) {
      html += '<h2 class="group">' + esc(WORLD_LABEL[g.kind]) + ' <span class="meta">(' + g.list.length + ')</span></h2><ul class="rows">' + g.list.map(function (w) {
        var line = (w.about || w.notes || '').split('\n')[0].slice(0, 90), n = w.chapters.length;
        return '<li class="row world" data-name="' + esc((w.name + ' ' + (w.aka || '')).toLowerCase()) + '"><a class="grow charlink" href="#/s/' + s.id + '/w/' + w.id + '">' +
          '<span><b>' + esc(w.name) + '</b><span class="meta">' + (line ? esc(line) + ' · ' : '') + (n ? 'in ' + plural(n, 'chapter') : 'not in a chapter yet') + '</span></span></a></li>';
      }).join('') + '</ul>';
    });
    var tc = s.trash.filter(function (t) { return t.kind === 'world'; }).length;
    if (tc) html += '<p class="center"><a href="#/s/' + s.id + '/trash">Deleted from the world (' + tc + ')</a></p>';
    html += '</main>';
    view.innerHTML = html;
    $('#new-world').onclick = function () { newWorld(s); };
    var qi = $('#world-q');
    if (qi) {
      var filter = function () {
        renderWorld.q = qi.value;
        var v = qi.value.trim().toLowerCase();
        $all('li.world', view).forEach(function (li) { li.hidden = v && li.getAttribute('data-name').indexOf(v) < 0; });
      };
      qi.oninput = filter; filter();
    }
  }
  function renderWorldEntry(s, id) {
    var w = C.findWorld(s, id);
    if (!w) { go('#/s/' + s.id + '/world'); return; }
    var mentioned = C.worldMentions(s, id), named = mentioned.filter(function (cid) { return w.chapters.indexOf(cid) < 0; });
    var html = topbar({ back: '#/s/' + s.id + '/world', title: w.name }) + '<main class="page form">' +
      '<label class="field"><span>Name</span><input data-w="name" type="text" maxlength="120" value="' + esc(w.name) + '"></label>' +
      '<label class="field"><span>Kind</span><select data-w="kind">' + C.WORLD_KINDS.map(function (k) { return '<option value="' + k + '"' + (k === w.kind ? ' selected' : '') + '>' + esc(WORLD_LABEL[k]) + '</option>'; }).join('') + '</select></label>' +
      '<label class="field"><span>Also called</span><input data-w="aka" type="text" maxlength="200" value="' + esc(w.aka || '') + '" placeholder="Other names, separated by commas"></label>' +
      '<label class="field"><span>About it</span><textarea data-w="about" rows="5" placeholder="' + esc(WORLD_HINT[w.kind]) + '">' + esc(w.about) + '</textarea></label>' +
      '<label class="field"><span>Notes</span><textarea data-w="notes" rows="3" placeholder="Ideas, things to check, what not to forget">' + esc(w.notes) + '</textarea></label>' +
      '<h2 class="group">In these chapters</h2>' +
      (named.length ? '<div class="warn" id="named">Named in ' + plural(named.length, 'chapter') + (named.length === 1 ? ' that isn’t ticked. ' : ' that aren’t ticked. ') + '<button type="button" class="btn small" id="tick-named">Tick ' + (named.length === 1 ? 'it' : 'them') + '</button></div>' : '') +
      (s.chapters.length ? '<ul class="rows">' + s.chapters.map(function (c, i) {
        return '<li class="row"><label class="check grow"><input type="checkbox" data-win="' + c.id + '"' + (w.chapters.indexOf(c.id) >= 0 ? ' checked' : '') + '> ' + (i + 1) + '. ' + esc(c.title.trim() || 'Chapter ' + (i + 1)) +
          (mentioned.indexOf(c.id) >= 0 ? ' <span class="meta inline">named here</span>' : '') + '</label></li>';
      }).join('') + '</ul>' : '<p class="hint">No chapters yet.</p>') +
      '<div class="row-buttons"><button type="button" class="btn small danger" id="w-del">Delete ' + esc(WORLD_ONE[w.kind]) + '</button></div>' +
      '<p class="meta center">' + savedSpan() + '</p></main>';
    view.innerHTML = html;
    $all('[data-w]', view).forEach(function (el) {
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', function () {
        var f = el.getAttribute('data-w'), patch = {}; patch[f] = el.value;
        if (f === 'name' && !el.value.trim()) return;
        C.updateWorld(s, id, patch); changed();
        if (f === 'name') { var h1 = $('header h1'); if (h1) h1.textContent = el.value; }
        if (f === 'kind') { var a = $('[data-w="about"]', view); if (a) a.placeholder = WORLD_HINT[w.kind]; $('#w-del').textContent = 'Delete ' + WORLD_ONE[w.kind]; }
      });
    });
    $all('[data-win]', view).forEach(function (cb) { cb.onchange = function () { C.setWorldIn(s, id, cb.getAttribute('data-win'), cb.checked); changed(); }; });
    if ($('#tick-named')) $('#tick-named').onclick = function () {
      named.forEach(function (cid) { C.setWorldIn(s, id, cid, true); }); changed(); renderWorldEntry(s, id); toast('Ticked ' + plural(named.length, 'chapter'));
    };
    $('#w-del').onclick = function () {
      C.deleteWorld(s, id); changed(); go('#/s/' + s.id + '/world');
      toast(w.name + ' deleted', 'Undo', function () { C.restoreFromTrash(s, id); changed(); route(); });
    };
  }

  function renderDetails(s) {
    var html = topbar({ back: '#/', title: s.title }) + storyTabs(s, 'details') + '<main class="page form">' +
      '<label class="field"><span>Title</span><input data-f="title" type="text" maxlength="200" value="' + esc(s.title) + '"></label>' +
      '<label class="field"><span>Genre</span><input data-f="genre" type="text" maxlength="120" value="' + esc(s.genre) + '" placeholder="Romance, fantasy, mystery…"></label>' +
      '<label class="field"><span>Status</span><select id="d-status">' + C.STORY_STATUSES.map(function (v) { return '<option value="' + v + '"' + (s.status === v ? ' selected' : '') + '>' + (v || 'Not set') + '</option>'; }).join('') + '</select></label>' +
      '<div class="field"><span>Cover colour</span><div class="swatches" role="radiogroup" aria-label="Cover colour">' + C.COVERS.map(function (v) {
        return '<button type="button" role="radio" class="swatch' + (v ? '' : ' none') + '" data-cover="' + v + '" aria-checked="' + (s.cover === v) + '" aria-label="' + (v || 'No colour') + '"' + (v ? ' style="background:' + COVER_HEX[v] + '"' : '') + '></button>';
      }).join('') + '</div></div>' +
      '<label class="field"><span>Description</span><textarea data-f="blurb" rows="4" placeholder="What the story is about (like the blurb on the back of a book)">' + esc(s.blurb) + '</textarea></label>' +
      '<label class="field"><span>Plot notes and ideas</span><textarea data-f="plot" rows="8" placeholder="Outline, twists, world-building, things to remember…">' + esc(s.plot) + '</textarea></label>' +
      '<p class="meta">' + plural(s.chapters.length, 'chapter') + ' · ' + plural(s.characters.length, 'character') + ' · ' + fmtWords(C.storyWords(s)) + ' · started ' + esc(new Date(s.created).toLocaleDateString('en', { month: 'long', day: 'numeric', year: 'numeric' })) + '</p>' +
      '<div class="row-buttons"><button type="button" class="btn" id="export">Save as a text file</button><button type="button" class="btn danger" id="del-story">Delete story</button></div>' +
      '<p class="meta center">' + savedSpan() + '</p></main>';
    view.innerHTML = html;
    $all('[data-f]', view).forEach(function (el) {
      el.addEventListener('input', function () {
        var f = el.getAttribute('data-f');
        if (f === 'title') { if (!el.value.trim()) return; s.title = el.value.slice(0, 200); var h1 = $('header h1'); if (h1) h1.textContent = s.title; }
        else s[f] = el.value;
        s.updated = new Date().toISOString();
        changed();
      });
    });
    $('#d-status').onchange = function () { s.status = this.value; s.updated = new Date().toISOString(); changed(); };
    $all('[data-cover]', view).forEach(function (b) {
      b.onclick = function () {
        s.cover = b.getAttribute('data-cover'); changed();
        $all('[data-cover]', view).forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
      };
    });
    $('#export').onclick = function () { exportStory(s); };
    $('#del-story').onclick = function () {
      ask('Delete “' + s.title + '”?', 'It goes to Recently deleted for ' + C.TRASH_DAYS + ' days, so you can still bring it back.', [
        { label: 'Delete', danger: true, fn: function () { C.deleteStory(state, s.id); changed(); go('#/'); toast('Story deleted', 'Undo', function () { C.restoreStory(state, s.id); changed(); route(); }); } },
        { label: 'Cancel' }]);
    };
  }
  function exportStory(s) {
    var name = C.fileName(s.title, '.txt'), text = C.storyText(s), file = null;
    try { file = new File([text], name, { type: 'text/plain' }); } catch (e) { file = null; }
    // the share sheet: Save to Files, Google Drive, Mail, Notes, Books…
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: s.title }).catch(function (e) { if (!e || e.name !== 'AbortError') download(text, name, 'text/plain'); });
    } else download(text, name, 'text/plain');
  }

  // ---------------------------------------------------------------- notes for autopilot
  function renderNotes() {
    var synced = state.settings.syncedAt;
    var back = renderNotes.from && renderNotes.from !== '#/notes' ? renderNotes.from : '#/';
    var html = topbar({ back: back, title: 'Notes for autopilot' }) + '<main class="page">' +
      '<p class="hint">Tell Inara’s builder (Claude, which works on the app every few hours) what you’d like: a new feature, something that’s annoying, a bug, better wording. ' +
      'Your notes travel with your backup: after writing one, tap <b>Back up & send notes</b> and save the file in the “inara (kristel)” folder in Google Drive. ' +
      'An update of the app then brings the change, with an answer under your note.</p>';
    html += '<div class="compose"><div class="tags" role="radiogroup" aria-label="Kind of note">' + C.NOTE_TAGS.map(function (t, i) {
      return '<button type="button" role="radio" class="chip' + (i === 0 ? ' on' : '') + '" aria-checked="' + (i === 0) + '" data-tag="' + t + '">' + t + '</button>';
    }).join('') + '</div><textarea id="note-text" rows="4" maxlength="4000" placeholder="e.g. I’d like to see a word goal for each chapter" aria-label="Your note"></textarea>' +
      '<button type="button" class="btn primary" id="note-save">Save note</button></div>';
    var waiting = state.notes.filter(function (n) { return C.noteStatus(n, REPLIES, synced).kind === 'waiting'; }).length;
    if (waiting) html += '<div class="warn">' + plural(waiting, 'note') + ' not sent yet. <div class="row-buttons"><button type="button" class="btn small primary" id="send-notes">Back up & send notes</button></div></div>';
    if (state.notes.length) {
      html += '<h2 class="group">Your notes</h2><ul class="notes">' + state.notes.map(function (n) {
        var st = C.noteStatus(n, REPLIES, synced);
        var badge = st.kind === 'answered' ? '<span class="status ok">Answered</span>' : st.kind === 'sent' ? '<span class="status">Sent</span>' : '<span class="status wait">Not sent yet</span>';
        return '<li class="note"><div class="note-head"><span class="chip">' + esc(n.tag) + '</span>' + badge + '<span class="meta">' + esc(ago(n.at)) + '</span></div>' +
          '<p class="pre">' + esc(n.text) + '</p>' +
          (st.kind === 'answered' ? '<p class="reply"><b>Builder' + (st.reply.v ? ' (version ' + esc(st.reply.v) + ')' : '') + ':</b> ' + esc(st.reply.text) + '</p>' : '') +
          '<div class="row-buttons"><button type="button" class="btn small" data-edit="' + n.id + '">Edit</button><button type="button" class="btn small" data-del="' + n.id + '">Remove</button></div></li>';
      }).join('') + '</ul>';
    }
    html += '</main>';
    view.innerHTML = html;
    var tag = C.NOTE_TAGS[0];
    if ($('#send-notes')) $('#send-notes').onclick = backup;
    $all('[data-tag]', view).forEach(function (b) {
      b.onclick = function () {
        tag = b.getAttribute('data-tag');
        $all('[data-tag]', view).forEach(function (x) { var on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); });
      };
    });
    $('#note-save').onclick = function () {
      var n = C.addNote(state, $('#note-text').value, renderNotes.from || '', tag);
      if (!n) { toast('Write your note first'); return; }
      changed();
      toast('Note saved'); renderNotes();
    };
    $all('[data-edit]', view).forEach(function (b) {
      b.onclick = function () {
        var n = state.notes.filter(function (x) { return x.id === b.getAttribute('data-edit'); })[0];
        openSheet('<h2>Edit note</h2><textarea id="en" rows="6" autofocus maxlength="4000">' + esc(n.text) + '</textarea><div class="row-buttons"><button type="button" class="btn primary" id="en-ok">Save</button><button type="button" class="btn" data-close>Cancel</button></div>',
          function (p) { $('#en-ok', p).onclick = function () { C.editNote(state, n.id, $('#en', p).value); closeSheet(); changed(); renderNotes(); }; });
      };
    });
    $all('[data-del]', view).forEach(function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-del'), n = state.notes.filter(function (x) { return x.id === id; })[0], i = state.notes.indexOf(n);
        C.removeNote(state, id); changed(); renderNotes();
        toast('Note removed', 'Undo', function () { state.notes.splice(Math.min(i, state.notes.length), 0, n); changed(); route(); });
      };
    });
  }

  // ---------------------------------------------------------------- settings
  function renderSettings() {
    var st = state.settings;
    var html = topbar({ back: '#/', title: 'Settings', noSettings: true }) + '<main class="page form">' +
      '<h2 class="group">Look</h2>' +
      '<div class="field"><span>Colours</span><div class="seg" role="radiogroup">' + [['light', 'Light'], ['sepia', 'Warm paper'], ['dark', 'Dark']].map(function (t) {
        return '<button type="button" role="radio" aria-checked="' + (st.theme === t[0]) + '" class="chip' + (st.theme === t[0] ? ' on' : '') + '" data-theme="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</div></div>' +
      '<label class="field"><span>Writing text size: <b id="size-v">' + st.size + '</b></span><input type="range" min="16" max="28" step="1" id="size" value="' + st.size + '"></label>' +
      '<div class="field"><span>Writing font</span><div class="seg" role="radiogroup">' + [['serif', 'Book'], ['sans', 'Plain']].map(function (t) {
        return '<button type="button" role="radio" aria-checked="' + (st.font === t[0]) + '" class="chip' + (st.font === t[0] ? ' on' : '') + '" data-font="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</div></div>';

    html += '<h2 class="group">Backup to Google Drive</h2>' +
      '<p class="hint">Your stories live on this iPhone. A backup is one file with all of them (and your Notes for autopilot). ' +
      'Tap the button, then choose <b>Save to Files › Google Drive › inara (kristel)</b> (or the Google Drive app), and save. ' +
      'If that folder isn’t listed: in the Google Drive app, open Shared, tap ⋯ on “inara (kristel)” › Add shortcut to Drive.</p>' +
      '<p>' + (st.syncedAt ? 'Last backup sent ' + esc(ago(st.syncedAt)) + '.' : 'No backup sent yet.') + '</p>' +
      '<div class="row-buttons"><button type="button" class="btn primary" id="backup">Back up & send notes</button><button type="button" class="btn" id="restore">Restore from a backup</button></div>' +
      '<div id="copies"></div>';
    html += '<h2 class="group">App</h2><p>Version <b>' + esc(VERSION) + '</b>' + (upd.ready ? '. A new version is ready.' : '.') + '</p>' +
      (upd.ready ? '<div class="row-buttons"><button type="button" class="btn primary" id="up-now">Update now</button></div>' : '') +
      '<p class="hint">' + (upd.on ? 'Updates arrive by themselves: a new version is used the next time you open Inara.' :
        'Add Inara to your Home Screen (in Safari: Share › Add to Home Screen) so it opens like an app, works without internet and updates itself.') + '</p>' +
      (persisted === false ? '<p class="meta">Tip: keep Inara on your Home Screen and back up now and then; iPhone can clear website data that’s not on the Home Screen.</p>' : '');
    html += '<p class="center meta">Inara · a writing app made for Kristel</p></main>';
    view.innerHTML = html;

    $all('[data-theme]', view).forEach(function (b) { b.onclick = function () { st.theme = b.getAttribute('data-theme'); applyLook(); changed(); renderSettings(); }; });
    $all('[data-font]', view).forEach(function (b) { b.onclick = function () { st.font = b.getAttribute('data-font'); applyLook(); changed(); renderSettings(); }; });
    $('#size').oninput = function () { st.size = +this.value; $('#size-v').textContent = st.size; applyLook(); changed(); };
    $('#backup').onclick = backup;
    $('#restore').onclick = pickRestore;
    if ($('#up-now')) $('#up-now').onclick = function () { applyUpdate(true); };
    S.list().then(function (copies) {
      var box = $('#copies');
      if (!box || !copies.length) return;
      box.innerHTML = '<h2 class="group">Earlier copies on this iPhone</h2><p class="hint">Inara keeps the last version of each day for 2 weeks. Copies made before a restore (or of stories that didn’t open) stay until you delete them.</p><ul class="rows">' +
        copies.map(function (b) {
          var daily = /^state-\d{4}-\d{2}-\d{2}$/.test(b.name);
          return '<li class="row"><span class="grow"><span class="lbl">' + esc(b.label) + '</span><span class="meta">' + Math.max(1, Math.round(b.size / 1024)) + ' KB</span></span>' +
            (daily ? '' : '<button type="button" class="btn small danger" data-delcopy="' + esc(b.name) + '" aria-label="Delete this copy">Delete</button>') +
            '<button type="button" class="btn small" data-copy="' + esc(b.name) + '">Restore</button></li>';
        }).join('') + '</ul>';
      $all('[data-delcopy]', box).forEach(function (b) {
        b.onclick = function () {
          var name = b.getAttribute('data-delcopy'), lbl = $('.lbl', b.closest('li')).textContent;
          ask('Delete the copy from ' + lbl + '?', 'Only this earlier copy is deleted, not what’s in the app now. This can’t be undone.', [
            { label: 'Delete', danger: true, fn: function () { S.removeCopy(name).then(function (ok) { toast(ok ? 'Copy deleted' : 'Couldn’t delete it'); renderSettings(); }); } },
            { label: 'Cancel' }]);
        };
      });
      $all('[data-copy]', box).forEach(function (b) {
        b.onclick = function () {
          var lbl = $('.lbl', b.closest('li')).textContent;
          S.readCopy(b.getAttribute('data-copy')).then(function (t) { if (!t) toast('Couldn’t read that copy'); else offerRestore(t, 'the copy from ' + lbl); });
        };
      });
    });
  }

  // ---------------------------------------------------------------- updates (the Home Screen app updates itself)
  /* sw.js keeps the app on the phone so it opens without internet. When a new version is published, the phone fetches
     it in the background; it is switched on when she leaves the app (everything saved first) or with "Update now". */
  var upd = { on: false, ready: false, reg: null }, persisted = null;
  function watchUpdates() {
    if (!('serviceWorker' in navigator) || !/^(https:|http:\/\/localhost|http:\/\/127\.)/.test(location.href)) return;
    var reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (reloading || !upd.ready) return;
      reloading = true;
      reloadWhenSaved();
    });
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      upd.on = true; upd.reg = reg;
      function waiting() { if (reg.waiting && navigator.serviceWorker.controller) { upd.ready = true; if (location.hash === '#/settings') renderSettings(); } }
      waiting();
      reg.addEventListener('updatefound', function () {
        var w = reg.installing;
        if (w) w.addEventListener('statechange', function () { if (w.state === 'installed') waiting(); });
      });
      document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') reg.update().catch(function () {}); });
    }).catch(function () { /* opened from a file or an old browser: works, without offline/updates */ });
  }
  /* The new version took over: reload into it, but only once everything is saved (otherwise on the next try). */
  function reloadWhenSaved() {
    window.InaraSaveNow().then(function (err) {
      if (err || window.InaraDirty()) { upd.reloadLater = true; return; }
      upd.reloadLater = false;
      try { sessionStorage.setItem('inara.updated', '1'); } catch (e) { /* private mode */ }
      location.reload();
    });
  }
  function applyUpdate(now) {
    if (!upd.ready || !upd.reg || !upd.reg.waiting) return;
    var w = upd.reg.waiting;
    window.InaraSaveNow().then(function (err) {
      if (err || window.InaraDirty()) { if (now) toast('Not updated yet: your latest changes aren’t saved'); return; }
      w.postMessage('skip-waiting');
    });
  }
  window.InaraUpdateState = function () { if (location.hash === '#/settings') renderSettings(); };

  function applyLook() {
    var st = state.settings, d = document.documentElement;
    d.setAttribute('data-theme', st.theme);
    d.style.setProperty('--write-size', Math.max(16, st.size) + 'px'); // smaller makes iPhone zoom in while typing
    d.setAttribute('data-font', st.font);
    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', st.theme === 'dark' ? '#17141B' : st.theme === 'sepia' ? '#F4ECDD' : '#FBF8F4');
  }

  // ---------------------------------------------------------------- router
  function route() {
    closeSheet();
    if (leaveEditor) leaveEditor();
    if (saveTimer) saveNow();
    var h = location.hash || '#/', m;
    if (h !== '#/notes') renderNotes.from = h;
    window.scrollTo(0, 0);
    if (h === '#/notes') return renderNotes();
    if (h === '#/settings') return renderSettings();
    if (h === '#/deleted') return renderDeletedStories();
    if ((m = h.match(/^#\/s\/([^/]+)(?:\/(.*))?$/))) {
      var s = C.findStory(state, m[1]);
      if (!s) { go('#/'); return; }
      var rest = m[2] || '', mm;
      if (!rest) return renderChapters(s);
      if (rest === 'characters') return renderCharacters(s);
      if (rest === 'details') return renderDetails(s);
      if (rest === 'trash') return renderStoryTrash(s);
      if (rest === 'grid') return renderGrid(s);
      if (rest === 'world') return renderWorld(s);
      if ((mm = rest.match(/^w\/(.+)$/))) return renderWorldEntry(s, mm[1]);
      if ((mm = rest.match(/^c\/(.+)$/))) return renderEditor(s, mm[1]);
      if ((mm = rest.match(/^p\/(.+)$/))) return renderCharacter(s, mm[1]);
      return renderChapters(s);
    }
    renderLibrary();
  }

  // the writing screen follows the keyboard: iPhone doesn't shrink the page for it, so size the editor to what's visible
  function fitEditor() {
    var vv = window.visualViewport, ed = $('.editor');
    if (!ed || !vv) return;
    ed.style.height = vv.height + 'px';
    ed.style.top = vv.offsetTop + 'px';
    ed.classList.toggle('kb', vv.height < window.innerHeight - 120);
  }
  if (window.visualViewport) { visualViewport.addEventListener('resize', fitEditor); visualViewport.addEventListener('scroll', fitEditor); }
  window.InaraFitEditor = fitEditor;

  S.load().then(function (text) {
    start(text);
    applyLook();
    window.addEventListener('hashchange', route);
    window.addEventListener('pagehide', function () { window.InaraSaveNow(); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'hidden') return;
      if (upd.reloadLater) return reloadWhenSaved();
      var p = window.InaraSaveNow();
      if (upd.ready) p.then(function (err) { if (!err) applyUpdate(false); });
    });
    route();
    try { if (sessionStorage.getItem('inara.updated')) { sessionStorage.removeItem('inara.updated'); toast('Inara was updated to ' + VERSION); } } catch (e) { /* private mode */ }
    S.persist().then(function (p) { persisted = p; });
    watchUpdates();
    window.InaraTest = { state: function () { return state; }, saveNow: saveNow, ready: true };
    document.documentElement.setAttribute('data-ready', '1');
  });
})();
