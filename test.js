'use strict';
// Plays a quick game against a real server: the TV opens a room, two phones join it with the code,
// both buzz, the first one wins, the TV moves to the next round. Also checks that rooms are kept apart
// and close when their TV leaves. Runs before every publish (the workflow's test-command). Run: npm test

const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const assert = require('assert');

const PORT = 3987;
const ROOMS_TOKEN = 'test-rooms-token';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function get(p) {
  return new Promise((resolve, reject) => {
    http.get(BASE + p, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body }));
    }).on('error', reject);
  });
}

function act(type, data = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(BASE + '/action', { method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve(JSON.parse(body)));
    });
    req.on('error', reject);
    req.end(JSON.stringify(Object.assign({ type }, data)));
  });
}

// POST with no body, as the Slop Box hub closes a room. Resolves with the status code.
function post(p, auth) {
  return new Promise((resolve, reject) => {
    const req = http.request(BASE + p, { method: 'POST', headers: auth ? { Authorization: auth } : {} }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode }));
    });
    req.on('error', reject);
    req.end();
  });
}

// Opens /events and keeps the latest state it received, and the "gone" message if the room closes.
function watch(query = '') {
  const w = { latest: null, gone: null, close: () => {} };
  http.get(BASE + '/events' + query, (res) => {
    let buf = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const lines = buf.slice(0, i).split('\n');
        buf = buf.slice(i + 2);
        const data = lines.find((l) => l.startsWith('data: '));
        if (!data) continue;
        if (lines.includes('event: gone')) w.gone = JSON.parse(data.slice(6));
        else w.latest = JSON.parse(data.slice(6));
      }
    });
    w.close = () => res.destroy();
  });
  return w;
}

async function until(fn, what) {
  for (let i = 0; i < 80; i++) { if (fn()) return; await sleep(50); }
  throw new Error('Timed out waiting for ' + what);
}

async function main() {
  const server = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    // A short grace period, so the test can see a room close when its TV leaves.
    env: Object.assign({}, process.env, { PORT: String(PORT), ROOM_GRACE_SEC: '1', SLOPBOX_ROOMS_TOKEN: ROOMS_TOKEN }),
    stdio: 'ignore',
  });
  const watchers = [];
  try {
    for (let i = 0; i < 50; i++) { try { if ((await get('/healthz')).status === 200) break; } catch {} await sleep(100); }
    assert.deepEqual(JSON.parse((await get('/healthz')).body), { ok: true, version: 'dev' });

    for (const [p, type] of [['/', 'text/html'], ['/tv', 'text/html'], ['/style.css', 'text/css'], ['/tv-remote.js', 'text/javascript']]) {
      const r = await get(p);
      assert.equal(r.status, 200, p);
      assert.ok(r.type.startsWith(type), p);
    }
    assert.ok((await get('/qr.svg?u=' + encodeURIComponent('https://game.example.com/?room=ABCD'))).body.startsWith('<svg'));
    assert.equal((await get('/qr.svg?u=javascript:alert(1)')).status, 400);

    // The TV's START creates a room.
    const created = await act('create', { tv: true });
    assert.ok(created.ok && /^[A-Z]{4}$/.test(created.room), 'room code is 4 letters');
    const room = created.room;
    const tv = watch(`?room=${room}&tv=1`);
    const ann = { room, key: 'a'.repeat(32) }, bob = { room, key: 'b'.repeat(32) };
    watchers.push(tv);

    assert.equal((await act('join', { room: 'ZZZZ', key: ann.key, name: 'Ann' })).ok, false, 'unknown room is refused');
    assert.equal((await act('join', { key: ann.key, name: 'Ann' })).ok, false, 'no room is refused');
    assert.equal((await act('join', Object.assign({ name: '' }, ann))).ok, false, 'empty name is refused');
    const a = await act('join', Object.assign({ name: 'Ann' }, ann, { room: room.toLowerCase() })); // codes ignore case
    const b = await act('join', Object.assign({ name: 'Bob' }, bob));
    assert.ok(a.ok && b.ok && a.id !== b.id);

    // Names are cut to 10 characters on the server too, without splitting an emoji.
    const long = { room, key: 'e'.repeat(32) };
    const nameOf = (id) => ((tv.latest && tv.latest.players.find((p) => p.id === id)) || {}).name;
    const l = await act('join', Object.assign({ name: '  WWWWWWWWWWWW ' }, long));
    await until(() => nameOf(l.id) === 'W'.repeat(10), 'a long name cut to 10');
    await act('join', Object.assign({ name: '🐷'.repeat(12) }, long));
    await until(() => nameOf(l.id) === '🐷'.repeat(10), 'an emoji name cut to 10 whole emoji');
    await act('leave', long);
    watchers.push(watch(`?room=${room}&key=${ann.key}`), watch(`?room=${room}&key=${bob.key}`));
    await until(() => tv.latest && tv.latest.players.length === 2 && tv.latest.players.every((p) => p.connected), 'both players connected');
    assert.equal(tv.latest.room, room);
    assert.ok(!JSON.stringify(tv.latest).includes(ann.key), 'player keys are never broadcast');

    await act('buzz', bob);
    await act('buzz', ann);
    await until(() => tv.latest.buzzedBy === b.id, 'Bob to win the buzz');

    await act('next', { room });
    await until(() => tv.latest.round === 2 && tv.latest.buzzedBy === null, 'round 2');

    watchers[2].close();
    await until(() => !tv.latest.players.find((p) => p.id === b.id).connected, 'Bob shown as away after disconnecting');

    // A second room is a separate game: same phone keys, nothing shared.
    const other = (await act('create', { tv: true })).room;
    assert.notEqual(other, room);
    const tv2 = watch(`?room=${other}&tv=1`);
    watchers.push(tv2);
    await act('join', { room: other, key: ann.key, name: 'Ann again' });
    await until(() => tv2.latest && tv2.latest.players.length === 1 && tv2.latest.round === 1, 'second room has its own state');
    assert.equal(tv.latest.players.length, 2, 'first room unchanged');

    // A stream for a room that doesn't exist is told it's gone, so the page stops reconnecting.
    const nowhere = watch('?room=QQQQ&tv=1');
    watchers.push(nowhere);
    await until(() => nowhere.gone, '"gone" for an unknown room');

    // When the TV leaves for good, the room closes and its phones are told.
    const phone = watchers[1];
    tv.close();
    await until(() => phone.gone, 'phones told the room closed after its TV left');
    assert.equal((await act('buzz', ann)).ok, false, 'closed room refuses actions');
    assert.ok(tv2.latest && !tv2.gone, 'the other room stays open');

    // GET /rooms lists the open codes, for the Slop Box page.
    let listed = JSON.parse((await get('/rooms')).body);
    assert.deepEqual(listed, { rooms: [other] }, '/rooms lists only the open room');

    // "Leave room" on a phone takes that player out of the room.
    const carl = { room: other, key: 'c'.repeat(32) };
    await act('join', Object.assign({ name: 'Carl' }, carl));
    await until(() => tv2.latest.players.length === 2, 'Carl joined');
    assert.ok((await act('leave', carl)).ok);
    await until(() => tv2.latest.players.length === 1, 'Carl gone from the room after leaving');

    // "Leave room" on the TV closes the room right away, but only with the host secret from 'create'.
    const third = await act('create', { tv: true });
    assert.ok(/^[0-9a-f]{32}$/.test(third.host), 'create returns a host secret');
    const tv3 = watch(`?room=${third.room}&tv=1`);
    const dana = watch(`?room=${third.room}&key=${'d'.repeat(32)}`);
    watchers.push(tv3, dana);
    await act('join', { room: third.room, key: 'd'.repeat(32), name: 'Dana' });
    assert.equal((await act('close', { room: third.room })).ok, false, 'closing needs the host secret');
    assert.equal((await act('close', { room: third.room, host: 'f'.repeat(32) })).ok, false, 'and the right one');
    assert.ok((await act('close', { room: third.room, host: third.host })).ok);
    await until(() => dana.gone && tv3.gone, 'everyone in the room told it closed');
    listed = JSON.parse((await get('/rooms')).body);
    assert.deepEqual(listed, { rooms: [other] }, 'a closed room leaves /rooms straight away');

    // The Slop Box host can close any room from the hub, with the shared rooms token.
    const fourth = (await act('create', { tv: true })).room;
    const tv4 = watch(`?room=${fourth}&tv=1`);
    watchers.push(tv4);
    await until(() => tv4.latest, 'TV of the fourth room connected');
    assert.equal((await post(`/rooms/${fourth}/close`)).status, 403, 'host close needs the token');
    assert.equal((await post(`/rooms/${fourth}/close`, 'Bearer wrong')).status, 403, 'and the right one');
    assert.equal((await post('/rooms/QQQQ/close', `Bearer ${ROOMS_TOKEN}`)).status, 404, 'unknown room');
    assert.equal((await post(`/rooms/${fourth.toLowerCase()}/close`, `Bearer ${ROOMS_TOKEN}`)).status, 200);
    await until(() => tv4.gone, 'the room told the host closed it');
    listed = JSON.parse((await get('/rooms')).body);
    assert.deepEqual(listed, { rooms: [other] }, 'a room the host closed leaves /rooms');

    // A phone-only game: a phone starts the room, and it stays open while anyone is connected.
    const phoneRoom = (await act('create')).room;
    await act('join', { room: phoneRoom, key: bob.key, name: 'Bob' });
    const host = watch(`?room=${phoneRoom}&key=${bob.key}`);
    watchers.push(host);
    await sleep(1600);
    assert.ok(!host.gone, 'a phone-started room stays open while someone is connected');
    host.close();
    await sleep(1600);
    assert.equal((await act('join', { room: phoneRoom, key: ann.key, name: 'Ann' })).ok, false, 'and closes once everyone has left');

    console.log('PASS');
  } catch (e) {
    console.error('FAIL:', e.message);
    process.exitCode = 1;
  } finally {
    watchers.forEach((w) => w.close());
    server.kill();
  }
}

main();
