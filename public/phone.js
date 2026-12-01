// Phone page: join a room with its code and a name, then buzz. Replace the buzzer with your game's phone UI.
(function () {
  'use strict';
  var $ = Game.$;

  // Phone-only game (no TV page)? Set this to true. The join screen then offers "Start a new room",
  // and everyone else joins with the code shown at the top of that phone.
  var PHONE_CAN_START = false;

  // The key identifies this phone across reloads and reconnects. Keep it secret: it's the player.
  var key = Game.store.get('key');
  if (!key) { key = Game.randomKey(); Game.store.set('key', key); }
  var room = null;   // code of the room this phone is in
  var es = null;     // its live-update stream
  var myId = null;
  var latest = null;

  function render() {
    var s = latest;
    var me = s && myId && s.players.filter(function (p) { return p.id === myId; })[0];
    $('#join').hidden = !!me;
    $('#play').hidden = !me;
    if (!me) return;

    $('#room').textContent = s.room;
    $('#round').textContent = s.round;
    $('#me').textContent = me.name;
    var winner = s.buzzedBy && s.players.filter(function (p) { return p.id === s.buzzedBy; })[0];
    $('#buzz').disabled = !!s.buzzedBy;
    $('#result').textContent = !s.buzzedBy ? '' : s.buzzedBy === myId ? 'You buzzed first!' : (winner ? winner.name : 'Someone') + ' buzzed first';
  }

  function enter(code, name) {
    return Game.act('join', { room: code, key: key, name: name }).then(function (out) {
      myId = out.id;
      room = code;
      Game.store.set('room', code);
      Game.store.set('name', name);
      if (es) es.close();
      latest = null;
      es = Game.listen('?room=' + code + '&key=' + encodeURIComponent(key), function (s) { latest = s; render(); }, setOnline, left);
    });
  }

  // The room closed (its TV left, or everyone did). Back to the join screen, keeping the name.
  function left(info) {
    room = myId = latest = es = null;
    Game.store.set('room', '');
    Game.clearRoomFromUrl();
    $('#code').value = '';
    $('#join-error').textContent = (info && info.message ? info.message + ' ' : '') + 'Enter a new room code to play again.';
    render();
  }

  function setOnline(up) { $('#offline').hidden = up; }
  function showError(err) { $('#join-error').textContent = err.message; }

  $('#code').addEventListener('input', function () {
    var v = this.value.toUpperCase().replace(/[^A-Z]/g, '');
    if (v !== this.value) this.value = v;
  });

  $('#join-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var code = Game.cleanCode($('#code').value);
    if (!code) return showError(new Error('Enter the 4-letter room code'));
    $('#join-error').textContent = '';
    enter(code, $('#name').value).catch(showError);
  });

  $('#new-room').hidden = !PHONE_CAN_START;
  $('#new-room').addEventListener('click', function () {
    var name = $('#name').value.trim();
    if (!name) return showError(new Error('Pick a name first'));
    $('#join-error').textContent = '';
    Game.act('create').then(function (out) { return enter(out.room, name); }).catch(showError);
  });

  $('#buzz').addEventListener('click', function () {
    Game.act('buzz', { room: room, key: key }).catch(function () {});
  });

  // The code comes from the TV's QR link (?room=), or else the room this phone was in last.
  var urlCode = Game.roomFromUrl();
  var savedCode = Game.cleanCode(Game.store.get('room'));
  var savedName = Game.store.get('name') || '';
  $('#code').value = urlCode || savedCode;
  $('#name').value = savedName;

  // After a reload (or scanning the same room again), rejoin straight away with the saved name.
  // A different room waits for a tap on Join, so the name can be changed first.
  if (savedName && savedCode && (!urlCode || urlCode === savedCode)) {
    enter(savedCode, savedName).catch(function () {
      Game.store.set('room', '');
      $('#code').value = urlCode;
      render();
    });
  }
  render();
})();
