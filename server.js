'use strict';
// my-game: a Slop Box game. Plain Node, no dependencies.
//
// The template's demo game is a buzzer: phones join with a name and race to buzz, and the TV shows the
// join QR code, the players and who buzzed first. Replace the game part; keep the plumbing.
//
// Slop Box contract (GAME_CONTRACT.md in slop-box/slopboxhub):
//   listens on $PORT · phones at / · TV at /tv (optional) · GET /healthz · URLs from location.origin
// Live updates use server-sent events (GET /events) and actions use POST /action. Both are "background
// requests", so the party gate never cuts them off mid-round.
//
// Rooms (GAME_CONTRACT.md, Rooms): the TV's title screen creates a room with a 4-letter code, and phones
// join it with that code (the TV's QR code fills it in). Each room is a separate game, so one server can
// run several at once. GET /rooms lists the open codes for the Slop Box page. A room closes when its TV
// presses "Leave room", or ROOM_GRACE_MS after its TV goes away (or, for a room a phone started, after
// everyone leaves).

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const QR = require('./qr');

const PORT = Number(process.env.PORT) || 3000;
// Optional: force the join address shown on the TV. By default the TV uses the address it opened.
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const PUBLIC_DIR = path.join(__dirname, 'public');
// Shared with the Slop Box hub, so the host can close a room from the admin page. Unset turns that off.
const ROOMS_TOKEN = process.env.SLOPBOX_ROOMS_TOKEN || '';

// ---------- game state (replace with your game) ----------

// Each phone keeps a secret key in localStorage. Other players only ever see a short public id
// derived from it, so nobody can act as someone else.
const publicId = (key) => crypto.createHash('sha256').update(key).digest('hex').slice(0, 10);

// A new room's game. Everything about one game lives in here, so rooms never share anything.
function newGame() {
  return {
    players: new Map(), // public id -> { name }
    buzzedBy: null,     // public id of the first buzz this round
    round: 1,
  };
}

// What every screen in the room sees. `online` is the set of player ids with a live connection.
function view(room, online) {
  const g = room.game;
  return {
    room: room.code,
    players: [...g.players].map(([id, p]) => ({ id, name: p.name, connected: online.has(id) })),
    buzzedBy: g.buzzedBy,
    round: g.round,
    publicUrl: PUBLIC_URL || null,
  };
}

function handleAction(room, a) {
  const g = room.game;
  const key = typeof a.key === 'string' && a.key.length >= 16 && a.key.length <= 64 ? a.key : null;
  switch (a.type) {
    case 'join': {
      if (!key) throw new Error('Missing player key');
      // 10 characters at most (GAME_CONTRACT.md, Players). Array.from keeps emoji whole.
      const name = Array.from(String(a.name || '').trim()).slice(0, 10).join('').trim();
      if (!name) throw new Error('Pick a name');
      const id = publicId(key);
      if (!g.players.has(id) && g.players.size >= 30) throw new Error('This room is full');
      g.players.set(id, { name });
      return { id };
    }
    case 'buzz': {
      if (!key) throw new Error('Missing player key');
      const id = publicId(key);
      if (!g.players.has(id)) throw new Error('Join first');
      if (!g.buzzedBy) g.buzzedBy = id;
      return {};
    }
    case 'leave': { // "Leave room" on a phone. The phone then goes back to the Slop Box page.
      if (!key) throw new Error('Missing player key');
      const id = publicId(key);
      g.players.delete(id);
      if (g.buzzedBy === id) g.buzzedBy = null;
      return {};
    }
    case 'next': // sent by the TV. A real game might check who's allowed to do this.
      g.buzzedBy = null;
      g.round++;
      return {};
    default:
      throw new Error('Unknown action');
  }
}

// ---------- rooms ----------

// How long a room waits for its TV to come back (a refresh, a TV that slept) before it closes.
const ROOM_GRACE_MS = (Number(process.env.ROOM_GRACE_SEC) || 600) * 1000;
const MAX_ROOMS = 50;
const CODE_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels, so a code never spells a word

const rooms = new Map(); // code -> { code, host, byTv, streams, idleSince, game }

const cleanCode = (c) => String(c || '').trim().toUpperCase();

// byTv: a TV created it (the usual way), so the room lives as long as a TV is watching it.
// A phone-only game's rooms are created by a phone, and live while anyone is connected.
function createRoom(byTv) {
  if (rooms.size >= MAX_ROOMS) throw new Error('Too many rooms are open. Try again in a few minutes.');
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)];
  } while (rooms.has(code));
  // host: a secret only the screen that created the room gets, so only it can close the room.
  const host = crypto.randomBytes(16).toString('hex');
  const room = { code, host, byTv, streams: new Set(), idleSince: Date.now(), game: newGame() };
  rooms.set(code, room);
  return room;
}

// Tells everyone in the room it's gone (phones go back to the join screen, TVs to the title screen).
function closeRoom(room, message) {
  rooms.delete(room.code);
  for (const s of room.streams) {
    sendEvent(s.res, 'gone', { message });
    s.res.end();
  }
  room.streams.clear();
}

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    const anchored = [...room.streams].some((s) => s.tv || !room.byTv);
    if (anchored) room.idleSince = 0;
    else if (!room.idleSince) room.idleSince = now;
    else if (now - room.idleSince > ROOM_GRACE_MS) {
      closeRoom(room, room.byTv ? 'The TV left this room.' : 'Everyone left this room.');
    }
  }
}, Math.min(30000, Math.max(250, ROOM_GRACE_MS / 4)));

function act(a) {
  if (a.type === 'create') {
    const room = createRoom(a.tv === true);
    return { room: room.code, host: room.host };
  }
  const room = rooms.get(cleanCode(a.room));
  if (!room) throw new Error('No room with that code. Check the code on the TV.');
  if (a.type === 'close') { // "Leave room" on the TV: the room ends for everyone, right away
    if (a.host !== room.host) throw new Error('Only the screen that opened this room can close it');
    closeRoom(room, 'The host closed this room.');
    return {};
  }
  const out = handleAction(room, a);
  broadcast(room);
  return out;
}

// POST /rooms/<code>/close: the Slop Box host closes a room from the hub's admin page.
// Needs "Authorization: Bearer <SLOPBOX_ROOMS_TOKEN>". With the variable unset, it always refuses.
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest();
const roomsTokenOk = (header) => !!ROOMS_TOKEN &&
  crypto.timingSafeEqual(sha256(String(header || '').replace(/^Bearer\s+/i, '')), sha256(ROOMS_TOKEN));
function hostCloseRoom(req, res, code) {
  req.resume();
  const reply = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    .end(JSON.stringify(body));
  if (!roomsTokenOk(req.headers.authorization)) return reply(403, { ok: false, error: 'Not allowed' });
  const room = rooms.get(cleanCode(code));
  if (!room) return reply(404, { ok: false, error: 'No room with that code' });
  closeRoom(room, 'The Slop Box host closed this room.');
  reply(200, { ok: true });
}

// ---------- live updates (server-sent events) ----------

function sendEvent(res, event, data) {
  res.write((event ? `event: ${event}\n` : '') + `data: ${JSON.stringify(data)}\n\n`);
}

function broadcast(room) {
  const online = new Set();
  for (const s of room.streams) if (s.playerId) online.add(s.playerId);
  const v = view(room, online);
  for (const s of room.streams) sendEvent(s.res, null, v);
}

// GET /events?room=CODE&key=<player key> (phones) or ?room=CODE&tv=1 (TVs)
function openStream(req, res, url) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no', // tell proxies not to hold events back
    Connection: 'keep-alive',
  });
  res.write('retry: 2000\n\n');
  const room = rooms.get(cleanCode(url.searchParams.get('room')));
  if (!room) {
    // The page stops reconnecting when it sees this, and goes back to its join or title screen.
    sendEvent(res, 'gone', { message: 'That room has closed.' });
    return res.end();
  }
  const key = url.searchParams.get('key');
  const s = { res, playerId: key ? publicId(key) : null, tv: url.searchParams.get('tv') === '1' };
  room.streams.add(s);
  broadcast(room);
  req.on('close', () => {
    room.streams.delete(s);
    if (rooms.get(room.code) === room) broadcast(room);
  });
}

// Comment lines every 15 s keep idle connections open through Cloudflare and Caddy.
setInterval(() => {
  for (const room of rooms.values()) for (const s of room.streams) s.res.write(':\n\n');
}, 15000);

// ---------- HTTP ----------

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};
const ROUTES = { '/': 'index.html', '/tv': 'tv.html' }; // delete '/tv' for a phone-only game

function serveStatic(res, pathname) {
  const rel = ROUTES[pathname] || pathname.slice(1);
  const file = path.join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return res.writeHead(404).end('Not found');
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

function readJson(req, cb) {
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (c) => { body += c; if (body.length > 10000) req.destroy(); });
  req.on('end', () => { try { cb(null, JSON.parse(body)); } catch (e) { cb(e); } });
}

const qrCache = new Map();
function serveQr(res, text) {
  if (!/^https?:\/\//.test(text) || text.length > 200) return res.writeHead(400).end('Bad QR text');
  if (!qrCache.has(text)) {
    if (qrCache.size > 20) qrCache.clear();
    qrCache.set(text, QR.toSvg(text));
  }
  res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=3600' }).end(qrCache.get(text));
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const hostClose = /^\/rooms\/([A-Za-z]{4})\/close$/.exec(url.pathname);
  if (req.method === 'POST' && hostClose) return hostCloseRoom(req, res, hostClose[1]);
  if (req.method === 'POST' && url.pathname === '/action') {
    return readJson(req, (err, a) => {
      let out;
      try {
        if (err || !a || typeof a !== 'object') throw new Error('Bad request');
        out = Object.assign({ ok: true }, act(a));
      } catch (e) {
        out = { ok: false, error: e.message };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
    });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  // Slop Box lets /healthz through even while games are closed, so you can check which commit is live.
  if (url.pathname === '/healthz') {
    return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      .end(JSON.stringify({ ok: true, version: process.env.GIT_SHA || 'dev' }));
  }
  if (url.pathname === '/events') return openStream(req, res, url);
  // The open room codes, for the Slop Box page's "Join Room" button and the host's admin page.
  if (url.pathname === '/rooms') {
    return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      .end(JSON.stringify({ rooms: [...rooms.keys()] }));
  }
  if (url.pathname === '/qr.svg') return serveQr(res, url.searchParams.get('u') || '');
  let p;
  try { p = decodeURIComponent(url.pathname); } catch { return res.writeHead(400).end('Bad request'); }
  serveStatic(res, p);
});

server.listen(PORT, () => {
  console.log(`my-game is running on :${PORT}`);
  console.log(`  Phones: http://localhost:${PORT}/   TV: http://localhost:${PORT}/tv`);
});

// Node as PID 1 ignores SIGTERM by default, which makes `docker stop` wait 10 s.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    for (const room of rooms.values()) for (const s of room.streams) s.res.end();
    server.close(() => process.exit(0));
  });
}
