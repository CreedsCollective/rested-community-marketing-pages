/*! the rested \u00b7 cross-device save (v1)
 * Loaded on every Kajabi page from Settings > Site details > Header page scripts.
 * On lesson pages it adds a "Save across devices" card at the top of the lesson.
 * Once a member enters her email + 4-digit PIN on a device, every lesson save
 * (localStorage keys below) is copied to her record and pulled back on other devices.
 * Lessons keep working exactly as before if this script or the server is unavailable.
 */
(function () {
  'use strict';
  if (window.__restedSync) return;

  var API = 'https://rested-lesson-saves.pages.dev/api/rested-save';
  var PREFIXES = ['rested-', 'prd-victory'];   // lesson keys to sync (Victory Challenge taps use prd-victory-)
  var EXACT = ['wcw'];                           // Builders' pre-work ("What Cha Workin' With") saves under this one key
  var SKIP = /-(prompted|shared)$/;              // little UI flags the lessons don't back up either
  var AUTH_KEY = 'restedsync:auth';         // {email, id}  (never starts with "rested-")
  var META_KEY = 'restedsync:meta';         // {key: lastChangedMs}
  var RELOAD_FLAG = 'restedsync:reloaded';
  var PUSH_DELAY = 1500;

  var ls;
  try { ls = window.localStorage; ls.getItem('x'); } catch (e) { return; } // storage blocked: do nothing

  var origSet = Storage.prototype.setItem;
  var origRemove = Storage.prototype.removeItem;
  var origClear = Storage.prototype.clear;

  var isOurs = function (k) {
    k = String(k);
    if (SKIP.test(k)) return false;
    if (EXACT.indexOf(k) >= 0) return true;
    for (var i = 0; i < PREFIXES.length; i++) if (k.indexOf(PREFIXES[i]) === 0) return true;
    return false;
  };
  var readJSON = function (k, d) { try { var v = ls.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  var writeJSON = function (k, v) { try { origSet.call(ls, k, JSON.stringify(v)); } catch (e) {} };

  var meta = readJSON(META_KEY, {});
  var pushTimer = null;
  var state = { auth: readJSON(AUTH_KEY, null), status: 'idle', last: 0, error: '' };
  var listeners = [];
  var emit = function () { listeners.forEach(function (f) { try { f(state); } catch (e) {} }); };

  // ---- watch lesson saves (installed before lesson code runs) ----
  var touch = function (k) { meta[k] = Date.now(); writeJSON(META_KEY, meta); schedulePush(); };
  Storage.prototype.setItem = function (k, v) {
    var r = origSet.apply(this, arguments);
    if (this === ls && isOurs(k)) touch(String(k));
    return r;
  };
  Storage.prototype.removeItem = function (k) {
    var r = origRemove.apply(this, arguments);
    if (this === ls && isOurs(k)) touch(String(k));
    return r;
  };
  Storage.prototype.clear = function () {
    var keys = [];
    if (this === ls) for (var i = 0; i < ls.length; i++) if (isOurs(ls.key(i))) keys.push(ls.key(i));
    var r = origClear.apply(this, arguments);
    if (this === ls) { writeJSON(META_KEY, meta); if (state.auth) writeJSON(AUTH_KEY, state.auth); keys.forEach(touch); }
    return r;
  };

  var localSnapshot = function () {
    var out = {};
    for (var i = 0; i < ls.length; i++) {
      var k = ls.key(i);
      if (isOurs(k)) out[k] = { v: ls.getItem(k), t: meta[k] || 0 };
    }
    Object.keys(meta).forEach(function (k) { if (isOurs(k) && !(k in out)) out[k] = { v: null, t: meta[k] }; });
    return out;
  };

  var api = function (method, body, query) {
    var opts = { method: method, headers: { 'content-type': 'application/json' }, keepalive: method === 'POST' && body && body.action === 'push' && JSON.stringify(body).length < 60000 };
    if (body) opts.body = JSON.stringify(body);
    return fetch(API + (query || ''), opts).then(function (r) {
      return r.json().catch(function () { return { ok: false }; }).then(function (j) { j._status = r.status; return j; });
    });
  };

  // Apply cloud values that are newer than this device's. Returns true if anything changed.
  var applyCloud = function (data) {
    var changed = false;
    Object.keys(data || {}).forEach(function (k) {
      if (!isOurs(k)) return;
      var e = data[k], localT = meta[k] || 0, cur = ls.getItem(k);
      var fillsGap = cur === null && !localT && e.v !== null;   // this device never had it
      if (!fillsGap && (e.t || 0) <= localT) return;
      if (e.v === null) { if (cur !== null) { origRemove.call(ls, k); changed = true; } }
      else if (cur !== e.v) { origSet.call(ls, k, e.v); changed = true; }
      meta[k] = e.t;
    });
    writeJSON(META_KEY, meta);
    return changed;
  };

  var setStatus = function (s, err) { state.status = s; state.error = err || ''; if (s === 'saved') state.last = Date.now(); emit(); };

  var push = function () {
    clearTimeout(pushTimer); pushTimer = null;
    if (!state.auth) return Promise.resolve();
    setStatus('saving');
    return api('POST', { action: 'push', id: state.auth.id, data: localSnapshot() }).then(function (j) {
      if (j.ok) { applyCloud(j.data); setStatus('saved'); }
      else setStatus('error', j.error || 'Couldn\u2019t save just now.');
    }).catch(function () { setStatus('offline'); });
  };
  function schedulePush() { if (!state.auth) return; clearTimeout(pushTimer); pushTimer = setTimeout(push, PUSH_DELAY); }

  // Pull on load. If newer work arrived, reload once so the lesson shows it.
  var pull = function (afterLogin) {
    if (!state.auth) return Promise.resolve();
    setStatus('syncing');
    return api('GET', null, '?id=' + encodeURIComponent(state.auth.id)).then(function (j) {
      if (!j.ok) { setStatus('error', j.error || 'Couldn\u2019t reach your saves.'); return; }
      var changed = applyCloud(j.data);
      return push().then(function () {
        var already = false; try { already = sessionStorage.getItem(RELOAD_FLAG) === '1'; } catch (e) {}
        if (changed && (afterLogin || !already)) {
          try { sessionStorage.setItem(RELOAD_FLAG, '1'); } catch (e) {}
          location.reload();
        } else { try { sessionStorage.removeItem(RELOAD_FLAG); } catch (e) {} }
      });
    }).catch(function () { setStatus('offline'); });
  };

  var login = function (email, pin) {
    setStatus('connecting');
    return api('POST', { action: 'login', email: email, pin: pin }).then(function (j) {
      if (!j.ok) { setStatus('idle', j.error || 'Something went wrong. Try again.'); return false; }
      state.auth = { email: String(email).trim().toLowerCase(), id: j.id };
      writeJSON(AUTH_KEY, state.auth);
      pull(true);
      return true;
    }).catch(function () { setStatus('idle', 'You look offline. Try again in a minute.'); return false; });
  };

  var logout = function () {
    clearTimeout(pushTimer);
    try { origRemove.call(ls, AUTH_KEY); } catch (e) {}
    state.auth = null; setStatus('idle');
  };

  // ---- the old per-lesson save codes / restore boxes are replaced by the card at the top ----
  // Doubled ids + body prefix so these win over each lesson's own !important rules.
  var H = 'html body ';
  var OLD_SAVE_CSS =
    H + '.post-body .keepbox.keepbox{display:none!important}' +                                         /* Start Here: Back up everything */
    H + '#jbt-copycode#jbt-copycode,' + H + '#jbt-codeout#jbt-codeout,' + H + '#jbt-save label[for="jbt-codein"],' + H + '#jbt-save .row:has(#jbt-codein){display:none!important}' + /* Joy */
    H + '#cyw-code#cyw-code,' + H + '#cyw .save.save{display:none!important}' +                       /* Commit Your Ways */
    H + '#rbs #codeCopy#codeCopy,' + H + '#rbs .row:has(> #codeCopy),' + H + '#rbs label:has(#codeIn),' + H + '#rbs #codeLoad#codeLoad,' + H + '#rbs p:has(+ .row > #codeCopy){display:none!important}'; /* AI Build Studio */
  var OLD_SAVE_TEXT = [
    ['#jbt-save .lede', 'Your answers save to your account with the Save across devices box at the top of this lesson. Save your joy page to keep a copy on your phone or computer.'],
    ['#cyw p.keep', 'Your card saves to your account with the Save across devices box at the top of this lesson. Save it, email it to yourself, or share it in the community.']
  ];
  try { var os = document.createElement('style'); os.id = 'rsync-old'; os.textContent = OLD_SAVE_CSS; (document.head || document.documentElement).appendChild(os); } catch (e) {}
  var retext = function () { OLD_SAVE_TEXT.forEach(function (r) { var el = document.querySelector(r[0]); if (el && el.textContent !== r[1]) el.textContent = r[1]; }); };

  window.__restedSync = { state: state, login: login, logout: logout, push: push, pull: pull, on: function (f) { listeners.push(f); f(state); } };

  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden' && pushTimer) push(); });
  window.addEventListener('pagehide', function () { if (pushTimer) push(); });
  window.addEventListener('online', function () { if (state.auth) push(); });

  // ---------------- the card at the top of lessons ----------------
  var CSS = '' +
    '#rsync,#rsync *{box-sizing:border-box!important;margin:0;padding:0}' +
    '#rsync{all:initial;display:block!important;font-family:"DM Mono",ui-monospace,Menlo,monospace!important;color:#1A1D24!important;background:#F8F5EE!important;border:1.5px solid #1A1D24!important;border-radius:16px!important;box-shadow:6px 6px 0 #9E1F4F!important;margin:4px 8px 22px 0!important;padding:16px 18px!important;position:relative!important;overflow:hidden!important;max-width:100%!important;color-scheme:only light}' +
    '#rsync .rs-top{display:flex!important;align-items:center!important;gap:10px!important;flex-wrap:wrap!important}' +
    '#rsync .rs-tag{display:inline-block!important;font-family:"Gochi Hand",cursive!important;font-size:17px!important;background:#FFD6E4!important;border:1.5px solid #1A1D24!important;box-shadow:2px 2px 0 #1A1D24!important;padding:1px 10px!important;transform:rotate(-2deg)!important;color:#1A1D24!important}' +
    '#rsync .rs-h{font-family:"Anton",Impact,sans-serif!important;font-size:22px!important;line-height:1.05!important;text-transform:uppercase!important;color:#1A1D24!important;letter-spacing:.01em!important}' +
    '#rsync .rs-p{font-family:"Fraunces",Georgia,serif!important;font-size:16px!important;line-height:1.45!important;margin-top:8px!important;color:#1A1D24!important}' +
    '#rsync .rs-p em{font-family:"Instrument Serif",Georgia,serif!important;font-style:italic!important;font-size:18px!important;color:#9E1F4F!important}' +
    '#rsync form{display:flex!important;flex-wrap:wrap!important;gap:10px!important;margin-top:12px!important;align-items:flex-end!important}' +
    '#rsync label{display:flex!important;flex-direction:column!important;gap:4px!important;font-size:11px!important;letter-spacing:.14em!important;text-transform:uppercase!important;flex:1 1 200px!important;color:#1A1D24!important}' +
    '#rsync label.rs-pin{flex:0 1 120px!important}' +
    '#rsync input{font-family:"DM Mono",ui-monospace,monospace!important;font-size:16px!important;padding:11px 12px!important;border:1.5px solid #1A1D24!important;border-radius:0!important;background:#fff!important;color:#1A1D24!important;width:100%!important;letter-spacing:normal!important;text-transform:none!important;-webkit-appearance:none!important;appearance:none!important}' +
    '#rsync input:focus{outline:3px solid #1F5BFF!important;outline-offset:1px!important}' +
    '#rsync button{cursor:pointer!important;font-family:"DM Mono",ui-monospace,monospace!important;font-size:13px!important;letter-spacing:.16em!important;text-transform:uppercase!important;background:#9E1F4F!important;color:#fff!important;border:1.5px solid #1A1D24!important;box-shadow:3px 3px 0 #1A1D24!important;padding:12px 16px!important;border-radius:0!important;flex:0 0 auto!important;min-height:44px!important}' +
    '#rsync button:active{transform:translate(2px,2px)!important;box-shadow:1px 1px 0 #1A1D24!important}' +
    '#rsync button[disabled]{opacity:.6!important;cursor:default!important}' +
    '#rsync .rs-link{background:none!important;border:0!important;box-shadow:none!important;color:#1F5BFF!important;padding:0!important;min-height:0!important;text-decoration:underline!important;font-size:12px!important;letter-spacing:.08em!important;text-transform:none!important}' +
    '#rsync .rs-err{color:#9E1F4F!important;font-size:13px!important;margin-top:8px!important;font-family:"Fraunces",Georgia,serif!important}' +
    '#rsync .rs-small{font-size:12px!important;line-height:1.5!important;margin-top:10px!important;color:#1A1D24!important;opacity:.8!important}' +
    '#rsync .rs-on{display:flex!important;align-items:center!important;gap:10px!important;flex-wrap:wrap!important;justify-content:space-between!important}' +
    '#rsync .rs-dot{display:inline-block!important;width:10px!important;height:10px!important;border-radius:50%!important;background:#1F5BFF!important;border:1.5px solid #1A1D24!important;margin-right:8px!important;vertical-align:middle!important}' +
    '#rsync .rs-dot.ok{background:#3BB273!important}' +
    '#rsync .rs-dot.warn{background:#FFB020!important}' +
    '#rsync .rs-stat{font-size:13px!important;letter-spacing:.06em!important;color:#1A1D24!important}' +
    '#rsync.rs-compact{padding:10px 14px!important;box-shadow:4px 4px 0 #1F5BFF!important}' +
    '@media (max-width:520px){#rsync{padding:14px!important}#rsync .rs-h{font-size:20px!important}#rsync label.rs-pin{flex:1 1 120px!important}#rsync button{width:100%!important}#rsync .rs-on button{width:auto!important}}';

  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var timeStr = function (ms) { try { return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } };

  var isLessonPage = function () { return /\/posts\/\d+/.test(location.pathname) || /\/lessons?\//.test(location.pathname); };

  // Where the lesson's own content starts. Kajabi themes differ, so try several.
  var findLessonTop = function () {
    var sels = ['.post-body', '.kjb-post-body', '.product-body .post', '.panel__body .post', '.post__body', '.post-content', '[data-post-body]', '.product-content .post', '.product-content'];
    for (var i = 0; i < sels.length; i++) { var el = document.querySelector(sels[i]); if (el) return el; }
    return null;
  };

  var mountCard = function () {
    if (!isLessonPage() || document.getElementById('rsync')) return;
    var host = findLessonTop();
    if (!host) return;
    if (!document.getElementById('rsync-css')) {
      var st = document.createElement('style'); st.id = 'rsync-css'; st.textContent = CSS; document.head.appendChild(st);
      if (!document.querySelector('link[href*="family=Anton"]')) {
        var lk = document.createElement('link'); lk.rel = 'stylesheet';
        lk.href = 'https://fonts.googleapis.com/css2?family=Anton&family=Instrument+Serif:ital@0;1&family=DM+Mono:wght@500&family=Gochi+Hand&family=Fraunces:wght@400;600&display=swap';
        document.head.appendChild(lk);
      }
    }
    var card = document.createElement('section');
    card.id = 'rsync'; card.setAttribute('aria-label', 'Save across devices');
    host.insertBefore(card, host.firstChild);

    var render = function () {
      if (state.auth && state.status !== 'connecting') {
        card.className = 'rs-compact';
        var dot = 'rs-dot', msg;
        if (state.status === 'saved') { dot += ' ok'; msg = 'Saved to your account' + (state.last ? ' \u00b7 ' + timeStr(state.last) : ''); }
        else if (state.status === 'saving' || state.status === 'syncing') msg = 'Saving\u2026';
        else if (state.status === 'offline') { dot += ' warn'; msg = 'Offline. Saved on this device, will sync when you\u2019re back.'; }
        else if (state.status === 'error') { dot += ' warn'; msg = esc(state.error); }
        else { dot += ' ok'; msg = 'Saving across your devices'; }
        card.innerHTML = '<div class="rs-on"><span class="rs-stat"><span class="' + dot + '"></span>' + msg + '</span>' +
          '<span class="rs-stat" style="opacity:.75!important">' + esc(state.auth.email) + ' \u00b7 <button type="button" class="rs-link" data-rs="out">Not you?</button></span></div>';
        return;
      }
      card.className = '';
      var busy = state.status === 'connecting';
      card.innerHTML =
        '<div class="rs-top"><span class="rs-tag">Do this first</span><span class="rs-h">Save across devices</span></div>' +
        '<p class="rs-p">Do this once on each device and every lesson saves to your account. Use the <em>same</em> email and PIN on your phone, computer and the Kajabi app, and your progress follows you.</p>' +
        '<form novalidate>' +
        '<label>Email you use for the rested<input type="email" name="email" autocomplete="email" inputmode="email" required></label>' +
        '<label class="rs-pin">4-digit PIN<input type="password" name="pin" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" required></label>' +
        '<button type="submit"' + (busy ? ' disabled' : '') + '>' + (busy ? 'One sec\u2026' : 'Save my progress') + '</button>' +
        '</form>' +
        (state.error ? '<p class="rs-err" role="alert">' + esc(state.error) + '</p>' : '') +
        '<p class="rs-small">First time? Make up any 4 numbers and keep them in your notes app. Your save code still works as a backup. Forgot your PIN? Email evie@eviephillips.com.</p>';
      var f = card.querySelector('form');
      f.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var email = f.email.value, pin = f.pin.value.replace(/\D/g, '');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { state.error = 'Please enter the email you use for the rested.'; render(); return; }
        if (pin.length !== 4) { state.error = 'Your PIN is 4 numbers.'; render(); f = card.querySelector('form'); f.email.value = email; return; }
        state.error = '';
        login(email, pin).then(function (ok) { if (!ok) { var nf = card.querySelector('form'); if (nf) nf.email.value = email; } });
      });
    };
    card.addEventListener('click', function (ev) {
      var t = ev.target.closest && ev.target.closest('[data-rs="out"]');
      if (t) { logout(); }
    });
    listeners.push(render);
    render();
  };

  var start = function () {
    retext(); setTimeout(retext, 1500);
    mountCard();
    if (!document.getElementById('rsync')) {
      // Some themes render the lesson after load; watch briefly.
      var tries = 0, iv = setInterval(function () { mountCard(); if (document.getElementById('rsync') || ++tries > 40) clearInterval(iv); }, 250);
    }
    if (state.auth) pull(false);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
