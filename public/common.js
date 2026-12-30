// Shared by the phone and TV pages. Plain ES2017 (no optional chaining or `??`) so older TV
// browsers like LG webOS 6 can run it.
var Game = (function () {
  'use strict';

  // Send an action to the server. Resolves with the server's reply; rejects with its error message.
  function act(type, data) {
    return fetch('/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ type: type }, data || {})),
    })
      .then(function (r) { return r.json(); })
      .then(function (out) { if (!out.ok) throw new Error(out.error || 'Something went wrong'); return out; });
  }

  // Live updates for one room. EventSource reconnects by itself after a dropped connection or a
  // locked phone, and the server sends the full state again on every connect. When the room closes,
  // the server sends a "gone" event: this stops reconnecting and calls onGone({ message }).
  function listen(query, onState, onConnection, onGone) {
    var es = new EventSource('/events' + (query || ''));
    es.onmessage = function (e) { onState(JSON.parse(e.data)); };
    es.onopen = function () { if (onConnection) onConnection(true); };
    es.onerror = function () { if (onConnection && es.readyState !== 2) onConnection(false); };
    es.addEventListener('gone', function (e) {
      es.close();
      if (onConnection) onConnection(true); // not "reconnecting": it's over
      if (onGone) onGone(JSON.parse(e.data));
    });
    return es;
  }

  // localStorage can be missing or throw (private mode, some TV browsers), so never rely on it.
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* fine */ } },
  };

  function randomKey() {
    var bytes = new Uint8Array(16);
    (window.crypto || window.msCrypto).getRandomValues(bytes);
    return Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  // Room codes are 4 letters. Anything else (typos, an old link) counts as no code.
  function cleanCode(c) {
    c = String(c || '').trim().toUpperCase();
    return /^[A-Z]{4}$/.test(c) ? c : '';
  }

  // ?room=ABCD from the page address (the TV's QR code links to /?room=ABCD).
  function roomFromUrl() {
    var m = /[?&]room=([^&#]*)/.exec(location.search);
    return m ? cleanCode(decodeURIComponent(m[1])) : '';
  }

  // ?player=Ann from the Slop Box page's join form: the name to join with, 10 characters at most.
  function playerFromUrl() {
    var m = /[?&]player=([^&#]*)/.exec(location.search);
    try {
      return m ? Array.from(decodeURIComponent(m[1].replace(/\+/g, ' ')).trim()).slice(0, 10).join('').trim() : '';
    } catch (e) { return ''; } // badly encoded
  }

  // ?new=1: Slop Box's "Start New Room" button. The page opens a fresh room straight away.
  function wantsNewRoom() { return /[?&]new=1(&|$)/.test(location.search); }

  // Drop ?<name>= from the address bar, so a reload doesn't repeat it (go back to a closed room, or
  // open yet another new one).
  function clearFromUrl(name) {
    if (!new RegExp('[?&]' + name + '=').test(location.search)) return;
    var rest = location.search.slice(1).split('&').filter(function (p) { return p && p.indexOf(name + '=') !== 0; }).join('&');
    try { history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '')); } catch (e) { /* fine */ }
  }
  function clearRoomFromUrl() { clearFromUrl('room'); }

  // The Slop Box page, where "Leave room" goes. The game lives at <id>.<domain>, so that's <domain>.
  // Running on its own (localhost, or an IP address on the home network) there's no Slop Box page,
  // so it's this game's own start page instead.
  function hubUrl() {
    var host = location.hostname;
    if (host.indexOf('.') < 0 || /^[\d.]+$/.test(host) || host.indexOf(':') >= 0) return '/';
    return location.protocol + '//' + host.replace(/^[^.]+\./, '') + (location.port ? ':' + location.port : '') + '/';
  }

  function $(sel) { return document.querySelector(sel); }

  return {
    act: act, listen: listen, store: store, randomKey: randomKey,
    cleanCode: cleanCode, roomFromUrl: roomFromUrl, playerFromUrl: playerFromUrl, clearRoomFromUrl: clearRoomFromUrl,
    wantsNewRoom: wantsNewRoom, clearFromUrl: clearFromUrl, hubUrl: hubUrl, $: $,
  };
})();
