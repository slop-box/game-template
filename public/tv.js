// TV page: a title screen that opens a room, then the join QR code, players, and who buzzed first.
// Replace the game part with your game's TV UI; keep the title screen and room handling.
(function () {
  'use strict';
  var $ = Game.$;
  var room = null;    // code of the room this TV shows
  var es = null;      // its live-update stream
  var starting = false;
  var shownUrl = null;

  // The room survives a refresh of this tab (sessionStorage), but a new tab starts at the title.
  // host is the room's secret from 'create', which lets this TV close it with "Leave room".
  var session = {
    get: function (k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* fine */ } },
  };

  // ---------- title screen ----------

  function showTitle(msg) {
    if (es) es.close();
    room = es = null;
    session.set('room', '');
    session.set('host', '');
    Game.clearRoomFromUrl();
    $('#game').hidden = true;
    $('#title').hidden = false;
    $('#title-msg').textContent = msg || '';
    $('#start').focus();
  }

  function start() {
    if (starting) return;
    starting = true;
    $('#title-msg').textContent = '';
    Game.act('create', { tv: true })
      .then(function (out) { session.set('host', out.host); enterRoom(out.room); })
      .catch(function (err) { $('#title-msg').textContent = err.message; })
      .then(function () { starting = false; });
  }
  $('#start').addEventListener('click', start);

  // ---------- room ----------

  // Also used for a second screen on the same room: /tv?room=ABCD skips the title screen.
  function enterRoom(code) {
    room = code;
    session.set('room', code);
    Game.clearFromUrl('new');
    $('#title').hidden = true;
    $('#game').hidden = false;
    es = Game.listen('?room=' + code + '&tv=1', render, function (up) { $('#offline').hidden = up; }, function (info) {
      showTitle((info && info.message) || 'That room has closed.');
    });
  }

  function render(s) {
    // Behind Slop Box this is https://<id>.<domain>/, the same address the TV opened.
    var base = (s.publicUrl || location.origin) + '/';
    var joinUrl = base + '?room=' + s.room;
    if (joinUrl !== shownUrl) {
      shownUrl = joinUrl;
      $('#qr').src = '/qr.svg?u=' + encodeURIComponent(joinUrl);
      $('#join-url').textContent = base.replace(/^https?:\/\//, '').replace(/\/$/, '');
      $('#code').textContent = s.room;
    }

    $('#round').textContent = s.round;
    var winner = s.buzzedBy && s.players.filter(function (p) { return p.id === s.buzzedBy; })[0];
    $('#status').textContent = winner ? winner.name + '!' : s.players.length ? 'Waiting for a buzz…' : 'Waiting for players…';
    $('#status').className = 'status' + (winner ? ' winner' : '');

    var list = $('#players');
    list.textContent = '';
    // Smaller names as the room fills, so the buttons stay on screen with 30 players.
    list.className = 'players' + (s.players.length > 15 ? ' crowd' : s.players.length > 6 ? ' many' : '');
    s.players.forEach(function (p) {
      var li = document.createElement('li');
      li.textContent = p.name;
      if (!p.connected) li.className = 'away';
      if (p.id === s.buzzedBy) li.className = 'buzzed';
      list.appendChild(li);
    });
  }

  function next() { if (room) Game.act('next', { room: room }).catch(function () {}); }
  $('#next').addEventListener('click', next);

  // Leave room: close it for everyone (phones go back to their join screen), then go to Slop Box.
  // A second screen on the room (/tv?room=) has no host secret, so it only leaves.
  function leave() {
    var host = session.get('host');
    var go = function () {
      session.set('room', '');
      session.set('host', '');
      var hub = Game.hubUrl(); // on its own there's no Slop Box page: back to the title screen
      if (hub === '/') showTitle(); else location.href = hub;
    };
    if (es) es.close();
    if (room && host) Game.act('close', { room: room, host: host }).then(go, go); else go();
  }
  $('#leave').addEventListener('click', leave);

  // TV remotes send Enter (keyCode 13) for OK. A focused button already handles it as a click.
  document.addEventListener('keydown', function (e) {
    if (e.keyCode !== 13 && e.key !== 'Enter') return;
    var focused = document.activeElement;
    if (!$('#title').hidden) { if (focused !== $('#start')) start(); return; }
    if (!focused || focused.tagName !== 'BUTTON') next();
  });

  // ?room= joins that room as a second screen; ?new=1 (Slop Box's "Start New Room") skips the title.
  var code = Game.roomFromUrl() || Game.cleanCode(session.get('room'));
  if (code) enterRoom(code);
  else if (Game.wantsNewRoom()) { $('#title').hidden = false; start(); }
  else showTitle();
})();
