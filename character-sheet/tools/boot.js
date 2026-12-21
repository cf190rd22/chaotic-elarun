/* Start-up for the single-file sheet (put in by tools/build-single.py; the hosted copy uses its service worker
   instead). The file keeps the sheet it was built with. When online it looks for a newer release on GitHub,
   keeps it on this device, and opens with it from then on, so players never need a new file.
   - Only a newer release is used, and only one that starts: if it fails (an error before the sheet is drawn, or
     nothing after 20 s) it is marked bad and the last release that worked opens instead (or the file's own copy).
   - Characters are not touched: they stay in the sheet's own storage, whichever copy opens.
   - Menu → "Sheet version" shows which copy is running, checks now, or goes back to the file's own copy. */
(function () {
  var BUILD = __BUILD__;
  var URL0 = __URL__;
  var P = 'elarun.sheet.';
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(P + k); if (v === null) localStorage.removeItem(P + k); else localStorage.setItem(P + k, String(v)); } catch (e) { return null; } }
  function ss(k, v) { try { if (v === undefined) return sessionStorage.getItem(P + k); if (v === null) sessionStorage.removeItem(P + k); else sessionStorage.setItem(P + k, String(v)); } catch (e) { return null; } }
  var base = ls('updateUrl') || URL0;

  // A store of its own (not the characters' one): the latest release and the one marked bad.
  var dbp = null;
  function db() {
    if (!dbp) dbp = new Promise(function (res, rej) {
      if (!window.indexedDB) return rej(new Error('no IndexedDB'));
      var r = indexedDB.open('elarun-sheet-updates', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
      setTimeout(function () { rej(new Error('IndexedDB did not respond')); }, 4000);
    });
    return dbp;
  }
  function get(k) { return db().then(function (d) { return new Promise(function (res) { var q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = function () { res(q.result); }; q.onerror = function () { res(undefined); }; }); }).catch(function () { return undefined; }); }
  function put(k, v) { return db().then(function (d) { return new Promise(function (res) { var t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = function () { res(true); }; t.onerror = function () { res(false); }; }); }).catch(function () { return false; }); }

  // Releases that failed to start here (an old copy may hold one number).
  function badList(b) { return Array.isArray(b) ? b : b ? [b] : []; }
  var swapped = ss('swap') === String(BUILD);          // this page is a newer release the file opened
  ss('swap', null);
  var fileBuild = +(ss('fileBuild') || BUILD);
  var ready = false, failed = false;

  var api = window.__elarunBoot = {
    build: BUILD, fileBuild: swapped ? fileBuild : BUILD, fromUpdate: swapped, url: base,
    // The sheet calls this once it has drawn: this release works.
    ready: function () { ready = true; if (swapped) get('latest').then(function (l) { if (l && l.v === BUILD) put('good', l); }); },
    check: function () { return check(true); },
    useFileCopy: function () { ls('useFileCopy', '1'); location.reload(); },
    useUpdates: function () { ls('useFileCopy', null); ss('noUpdate', null); location.reload(); },
    pinned: ls('useFileCopy') === '1',
  };

  function fail(why) {
    if (failed || ready || !swapped) return;
    failed = true;
    try { console.warn('Release ' + BUILD + ' did not start (' + why + '): opening the file\'s own copy.'); } catch (e) { /* none */ }
    get('bad').then(function (b) { return put('bad', badList(b).concat([BUILD])); }).then(function () { location.reload(); });
  }
  function runOwn() {
    if (swapped) {
      addEventListener('error', function (e) { fail(e && e.message || 'error'); });
      addEventListener('unhandledrejection', function (e) { fail(e && e.reason && e.reason.message || 'error'); });
      setTimeout(function () { if (!ready) fail('no start in 20 s'); }, 20000);
    }
    var code = document.getElementById('appCode');
    var s = document.createElement('script');
    s.textContent = code ? code.textContent : '';
    document.body.appendChild(s);
    setTimeout(function () { check(false); }, 3000);
  }

  // Look on GitHub for a newer release and keep it for next time.
  function check(loud) {
    if (!window.fetch || (navigator.onLine === false)) return Promise.resolve({ state: 'offline' });
    var t = '?t=' + Date.now();
    return Promise.all([get('latest'), get('bad')]).then(function (r) {
      var have = Math.max(BUILD, (r[0] && r[0].v) || 0), bad = badList(r[1]);
      return fetch(base + 'version.json' + t, { cache: 'no-store' }).then(function (x) { if (!x.ok) throw new Error('HTTP ' + x.status); return x.json(); }).then(function (vj) {
        var v = +vj.version;
        if (!(v > have) || bad.indexOf(v) >= 0) return { state: 'current', version: have };
        return fetch(base + 'sheet.html' + t, { cache: 'no-store' }).then(function (x) { if (!x.ok) throw new Error('HTTP ' + x.status); return x.text(); }).then(function (html) {
          // Only a whole sheet of that release: its own start-up names the same number.
          if (html.length < 100000 || html.indexOf('var BUILD = ' + v + ';') < 0) throw new Error('incomplete download');
          return put('latest', { v: v, html: html, at: new Date().toISOString() }).then(function (ok) {
            if (!ok) throw new Error('could not keep it on this device');
            try { dispatchEvent(new CustomEvent('elarun-update', { detail: { version: v } })); } catch (e) { /* old browser */ }
            return { state: 'downloaded', version: v };
          });
        });
      });
    }).catch(function (err) { if (loud) return { state: 'error', error: String(err && err.message || err) }; return { state: 'error' }; });
  }

  function start() {
    if (swapped || ls('useFileCopy') === '1' || ss('noUpdate') === '1') return runOwn();
    Promise.all([get('latest'), get('good'), get('bad')]).then(function (r) {
      // The newest release kept here, or if that one failed, the last one that started.
      var bad = badList(r[2]), l = [r[0], r[1]].filter(function (x) { return x && x.v > BUILD && bad.indexOf(x.v) < 0 && x.html; })[0];
      // Never more than three tries in one sitting: after that the file's own copy.
      var tries = +(ss('tries') || 0);
      if (l && tries < 3) {
        ss('tries', tries + 1);
        ss('swap', l.v); ss('fileBuild', BUILD);
        document.open(); document.write(l.html); document.close();
        return;
      }
      runOwn();
    }, runOwn);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
