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
  var session = {
    get: function () { try { return sessionStorage.getItem('room'); } catch (e) { return null; } },
    set: function (v) { try { sessionStorage.setItem('room', v); } catch (e) { /* fine */ } },
  };

  // ---------- title screen ----------

  function showTitle(msg) {
    if (es) es.close();
    room = es = null;
    session.set('');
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
      .then(function (out) { enterRoom(out.room); })
      .catch(function (err) { $('#title-msg').textContent = err.message; })
      .then(function () { starting = false; });
  }
  $('#start').addEventListener('click', start);

  // ---------- room ----------

  // Also used for a second screen on the same room: /tv?room=ABCD skips the title screen.
  function enterRoom(code) {
    room = code;
    session.set(code);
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

  // TV remotes send Enter (keyCode 13) for OK. A focused button already handles it as a click.
  document.addEventListener('keydown', function (e) {
    if (e.keyCode !== 13 && e.key !== 'Enter') return;
    var focused = document.activeElement;
    if (!$('#title').hidden) { if (focused !== $('#start')) start(); return; }
    if (focused !== $('#next')) next();
  });

  var code = Game.roomFromUrl() || Game.cleanCode(session.get());
  if (code) enterRoom(code); else showTitle();
})();
