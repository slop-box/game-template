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

  // The room closed (its TV left, or everyone did). Back to the join screen. The next room is a new
  // one, so the name box starts empty.
  function left(info) {
    room = myId = latest = es = null;
    Game.store.set('room', '');
    Game.clearRoomFromUrl();
    $('#code').value = '';
    $('#name').value = '';
    showCodeBox();
    $('#join-error').textContent = (info && info.message ? info.message + ' ' : '') + 'Enter a new room code to play again.';
    render();
  }

  function setOnline(up) { $('#offline').hidden = up; }

  // Leave room: out of this room, and back to the Slop Box page.
  $('#leave').addEventListener('click', function () {
    var go = function () { Game.store.set('room', ''); location.href = Game.hubUrl(); };
    if (es) es.close();
    Game.act('leave', { room: room, key: key }).then(go, go);
  });
  function showError(err) { $('#join-error').textContent = err.message; }

  $('#code').addEventListener('input', function () {
    var v = this.value.toUpperCase().replace(/[^A-Z]/g, '');
    if (v !== this.value) this.value = v;
  });

  $('#join-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (startingNew) return startRoom(); // set below, for Slop Box's "Start New Room"
    var code = Game.cleanCode($('#code').value);
    if (!code) return showError(new Error('Enter the 4-letter room code'));
    $('#join-error').textContent = '';
    enter(code, $('#name').value).catch(showError);
  });

  $('#new-room').hidden = !PHONE_CAN_START;
  function startRoom() {
    var name = $('#name').value.trim();
    if (!name) return showError(new Error('Pick a name first'));
    $('#join-error').textContent = '';
    Game.act('create').then(function (out) {
      Game.clearFromUrl('new');
      if (startingNew) { // later visits to the join screen are the normal one again
        startingNew = false;
        $('#code-label').hidden = $('#code').hidden = $('#join-btn').hidden = false;
      }
      return enter(out.room, name);
    }).catch(showError);
  }
  $('#new-room').addEventListener('click', startRoom);

  // Slop Box's "Start New Room" (?new=1) on a phone-only game: only the name is needed, so the code
  // box and Join step aside.
  var startingNew = PHONE_CAN_START && Game.wantsNewRoom();
  if (startingNew) {
    $('#code-label').hidden = $('#code').hidden = $('#join-btn').hidden = true;
  }

  $('#buzz').addEventListener('click', function () {
    Game.act('buzz', { room: room, key: key }).catch(function () {});
  });

  // A code from a link (the TV's QR code, or Slop Box's Join Room) needs no typing: the code box
  // steps aside for "Joining room ABCD", and only the name is asked for.
  function showCodeFromLink(code) {
    $('#code').value = code;
    $('#link-code').textContent = code;
    $('#room-from-link').hidden = false;
    $('#code-label').hidden = $('#code').hidden = true;
  }
  function showCodeBox() {
    $('#room-from-link').hidden = true;
    $('#code-label').hidden = $('#code').hidden = false;
  }
  $('#other-room').addEventListener('click', function () {
    $('#code').value = '';
    showCodeBox();
    $('#code').focus();
  });

  // The code comes from the link (?room=), or else the room this phone was in last.
  // Slop Box's join form adds the name (?player=), used once and then dropped from the address.
  var urlCode = Game.roomFromUrl();
  var urlPlayer = urlCode ? Game.playerFromUrl() : '';
  Game.clearFromUrl('player');
  var savedCode = Game.cleanCode(Game.store.get('room'));
  var autoCode = urlCode || savedCode;
  // The saved name belongs to the saved room. A room this phone hasn't been in starts with an empty
  // name box, so a borrowed phone or a new party doesn't carry over someone's old name.
  var savedName = savedCode && autoCode === savedCode && !startingNew ? Game.store.get('name') || '' : '';
  $('#code').value = autoCode;
  $('#name').value = savedName || urlPlayer;
  if (urlCode && !startingNew) showCodeFromLink(urlCode);

  // Back into the room this phone was already in (a reload, or the same link again) joins straight away
  // under the saved name, even if the link has another one. A new room joins under the link's name, or
  // waits on an empty name box: type a name and press Join (or Start).
  if (startingNew) {
    $('#name').focus();
  } else if (savedName) {
    enter(autoCode, savedName).catch(function (err) {
      Game.store.set('room', '');
      $('#code').value = '';
      showCodeBox();
      if (urlPlayer) $('#name').value = urlPlayer;
      if (urlCode) showError(err); // a link to a room that has closed
      render();
    });
  } else if (urlPlayer && !startingNew) {
    enter(urlCode, urlPlayer).catch(showError); // the form is already filled in, to fix and retry
  } else if (urlCode) {
    $('#name').focus();
  }
  render();
})();
