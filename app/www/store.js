/* Where Inara keeps her stories on the iPhone: IndexedDB (no 5 MB limit like localStorage, and kept for Home Screen
   apps), with localStorage only as a fallback if IndexedDB can't open. Like a careful notebook:
   - save(text): replaces the current copy in one transaction (all or nothing);
   - the first save of a new day keeps the previous day's last version as a "daily copy" (last 14 days);
   - keepCopy(tag): a copy now, e.g. before a restore, never overwriting an earlier one;
   - list() / readCopy(name): the copies, newest first, for Settings > Earlier copies.
   Every call returns a Promise. */
(function (root) {
  'use strict';
  var DB = 'inara', STORE = 'kv', KEEP_DAYS = 14, LS = 'inara.v1';
  var dbp = null, useLS = false;

  function day(t) {
    var d = new Date(t);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function open() {
    if (dbp) return dbp;
    dbp = new Promise(function (resolve, reject) {
      var req;
      try { req = indexedDB.open(DB, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = function () { req.result.createObjectStore(STORE); };
      req.onsuccess = function () {
        var db = req.result;
        db.onversionchange = function () { db.close(); };
        resolve(db);
      };
      req.onerror = function () { reject(req.error); };
      req.onblocked = function () { reject(new Error('storage is busy')); };
    }).catch(function (e) { useLS = true; return null; });
    return dbp;
  }
  /* One transaction: fn(store) queues the requests; resolves with what fn's last request returned. */
  function tx(mode, fn) {
    return open().then(function (db) {
      if (!db) return lsTx(mode, fn);
      return new Promise(function (resolve, reject) {
        var t = db.transaction(STORE, mode), st = t.objectStore(STORE), out;
        fn({
          get: function (k, cb) { var r = st.get(k); r.onsuccess = function () { cb(r.result); }; },
          put: function (k, v) { st.put(v, k); },
          del: function (k) { st.delete(k); },
          keys: function (cb) { var r = st.getAllKeys(); r.onsuccess = function () { cb(r.result || []); }; },
          done: function (v) { out = v; }
        });
        t.oncomplete = function () { resolve(out); };
        t.onerror = function () { reject(t.error || new Error('storage error')); };
        t.onabort = function () { reject(t.error || new Error('storage was full or busy')); };
      });
    });
  }
  // the same calls on localStorage (only if IndexedDB is unavailable)
  function lsTx(mode, fn) {
    return new Promise(function (resolve, reject) {
      var out, writes = [];
      try {
        fn({
          get: function (k, cb) { var v = localStorage.getItem(LS + ':' + k); cb(v == null ? undefined : JSON.parse(v)); },
          put: function (k, v) { writes.push([k, v]); },
          del: function (k) { writes.push([k, null]); },
          keys: function (cb) {
            var ks = [];
            for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k.indexOf(LS + ':') === 0) ks.push(k.slice(LS.length + 1)); }
            cb(ks);
          },
          done: function (v) { out = v; }
        });
        writes.forEach(function (w) { if (w[1] === null) localStorage.removeItem(LS + ':' + w[0]); else localStorage.setItem(LS + ':' + w[0], JSON.stringify(w[1])); });
        resolve(out);
      } catch (e) { reject(e); }
    });
  }

  var NAME = /^state-\d{4}-\d{2}-\d{2}(-[a-z-]{1,30}(-\d{1,3})?)?$/;

  function load() {
    return tx('readonly', function (s) { s.get('state', function (v) { s.done(v && typeof v.text === 'string' ? v.text : ''); }); })
      .catch(function (e) { return '!ERR ' + (e && e.message || e); });
  }

  /* Saves the whole library. Resolves '' or a short reason it failed. */
  function save(text, now) {
    now = now || Date.now();
    if (!text) return Promise.resolve('nothing to save');
    var today = day(now);
    return tx('readwrite', function (s) {
      s.get('state', function (old) {
        if (old && typeof old.text === 'string' && old.at && day(old.at) < today) {
          // first save of a new day: keep the last version of the day it was written
          var name = 'state-' + day(old.at);
          s.get('copy:' + name, function (have) { if (!have) s.put('copy:' + name, { text: old.text, at: old.at }); });
          prune(s, now);
        }
        s.put('state', { text: text, at: now });
        s.done('');
      });
    }).catch(function (e) {
      var m = String(e && (e.name === 'QuotaExceededError' ? 'the phone is out of space' : e.message) || e);
      return m || 'storage error';
    });
  }
  function prune(s, now) {
    var oldest = day(now - KEEP_DAYS * 864e5);
    s.keys(function (ks) {
      ks.forEach(function (k) {
        if (typeof k === 'string' && k.indexOf('copy:state-') === 0 && k.slice(11, 21) < oldest) s.del(k);
      });
    });
  }

  /* A copy of the current library now, tagged (e.g. 'before-restore', 'damaged'). Resolves its name or ''. */
  function keepCopy(tag, now) {
    now = now || Date.now();
    var t = String(tag || 'copy').toLowerCase().replace(/[^a-z-]/g, '').slice(0, 30) || 'copy';
    return tx('readwrite', function (s) {
      s.get('state', function (cur) {
        if (!cur || typeof cur.text !== 'string') { s.done(''); return; }
        s.keys(function (ks) {
          var base = 'state-' + day(now) + '-' + t, name = base, i = 2;
          while (ks.indexOf('copy:' + name) >= 0 && i < 1000) name = base + '-' + (i++);
          if (ks.indexOf('copy:' + name) >= 0) { s.done(''); return; }
          s.put('copy:' + name, { text: cur.text, at: cur.at || now });
          s.done(name);
        });
      });
    }).catch(function () { return ''; });
  }

  function label(name) {
    var d = name.slice(6, 16).split('-'), mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var l = (+d[2]) + ' ' + mon[+d[1] - 1] + ' ' + d[0], m = name.match(/-(\d+)$/), nr = m ? ' #' + m[1] : '';
    if (name.indexOf('-before-restore') > 0) l += ' (before a restore' + nr + ')';
    else if (name.indexOf('-damaged') > 0) l += ' (couldn’t be opened' + nr + ')';
    return l;
  }
  function list() {
    return tx('readonly', function (s) {
      s.keys(function (ks) {
        var names = ks.filter(function (k) { return typeof k === 'string' && k.indexOf('copy:') === 0; }).map(function (k) { return k.slice(5); })
          .filter(function (n) { return NAME.test(n); }).sort().reverse();
        var out = [], left = names.length;
        if (!left) { s.done(out); return; }
        names.forEach(function (n, i) {
          s.get('copy:' + n, function (v) {
            out[i] = { name: n, label: label(n), size: v && v.text ? v.text.length : 0 };
            if (--left === 0) s.done(out);
          });
        });
      });
    }).catch(function () { return []; });
  }
  function readCopy(name) {
    if (!NAME.test(String(name))) return Promise.resolve('');
    return tx('readonly', function (s) { s.get('copy:' + name, function (v) { s.done(v && v.text || ''); }); }).catch(function () { return ''; });
  }
  /* Asks the browser to keep this app's storage even when the phone is low on space (iOS 17+ honours it). */
  function persist() {
    try { if (navigator.storage && navigator.storage.persist) return navigator.storage.persist().catch(function () { return false; }); } catch (e) { /* old */ }
    return Promise.resolve(false);
  }

  root.InaraStore = { load: load, save: save, keepCopy: keepCopy, list: list, readCopy: readCopy, persist: persist, label: label, day: day,
    usingFallback: function () { return useLS; } };
})(this);
