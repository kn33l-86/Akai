// AKAI — LAN duel server. Serves the game and runs room-coded lobbies for
// 2-player duels and up-to-8-player war battles. Game traffic is relayed
// between clients; each client simulates its own warrior.
// Run: node server.js   then open the printed LAN address on every machine.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const ROOT = path.join(__dirname, 'public');
const THREE_DIR = path.join(__dirname, 'node_modules', 'three');
const MAX = { duel: 2, war: 8 };

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
};

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  const rank = (ip) => (/^192\.168\.(56|99)\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : /^(192\.168|10)\./.test(ip) ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b));
}

function safeJoin(base, rel) {
  const p = path.normalize(path.join(base, rel));
  return p.startsWith(base) ? p : null;
}

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/info') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ port: PORT, addresses: lanAddresses() }));
  }
  let file;
  if (url.startsWith('/three/')) file = safeJoin(THREE_DIR, url.slice('/three/'.length));
  else file = safeJoin(ROOT, url === '/' ? 'index.html' : url.slice(1));
  if (!file) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

// ---------------- rooms ----------------
const rooms = new Map();
let nextId = 1;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function newCode() {
  let c;
  do { c = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join(''); } while (rooms.has(c));
  return c;
}
const clean = (s, n = 16) => String(s || '').replace(/[<>&"]/g, '').trim().slice(0, n);

function roomView(r) {
  return {
    code: r.code, mode: r.mode, hostId: r.hostId, scenery: r.scenery,
    fillBots: r.fillBots, difficulty: r.difficulty, started: r.started,
    players: [...r.players.values()].map((p) => ({ id: p.id, name: p.name, weapon: p.weapon })),
  };
}
function send(ws, obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function broadcast(r, obj, except) {
  const s = JSON.stringify(obj);
  for (const p of r.players.values()) if (p.ws !== except && p.ws.readyState === 1) p.ws.send(s);
}
function lobby(r) { broadcast(r, { type: 'lobby', room: roomView(r) }); }

function leave(ws) {
  const r = ws.room;
  if (!r) return;
  r.players.delete(ws.id);
  ws.room = null;
  console.log(`  ${ws.name} left room ${r.code}`);
  if (!r.players.size) { rooms.delete(r.code); return; }
  if (r.hostId === ws.id) r.hostId = r.players.keys().next().value;
  if (r.mode === 'duel' || r.players.size < 2) r.started = false; // a broken-up duel is back to waiting
  broadcast(r, { type: 'left', id: ws.id, hostId: r.hostId });
  lobby(r);
}

const wss = new WebSocketServer({ server });
wss.on('connection', (ws) => {
  ws.id = 'p' + nextId++;
  ws.name = 'Samurai';
  ws.on('message', (data) => {
    let m;
    try { m = JSON.parse(data.toString()); } catch { return; }
    const r = ws.room;
    switch (m.type) {
      case 'create': {
        leave(ws);
        const mode = m.mode === 'war' ? 'war' : 'duel';
        const room = {
          code: newCode(), mode, hostId: ws.id, players: new Map(), started: false,
          scenery: clean(m.scenery, 12) || 'sakura', fillBots: !!m.fillBots, difficulty: clean(m.difficulty, 8) || 'medium',
        };
        rooms.set(room.code, room);
        ws.name = clean(m.name) || 'Samurai';
        room.players.set(ws.id, { id: ws.id, ws, name: ws.name, weapon: clean(m.weapon, 8) });
        ws.room = room;
        console.log(`  ${ws.name} created ${mode} room ${room.code}`);
        send(ws, { type: 'joined', you: ws.id, room: roomView(room) });
        return;
      }
      case 'join': {
        const room = rooms.get(clean(m.code, 4).toUpperCase());
        if (!room) return send(ws, { type: 'error', msg: 'No room with that code.' });
        if (room.players.size >= MAX[room.mode]) return send(ws, { type: 'error', msg: 'That room is full.' });
        leave(ws);
        ws.name = clean(m.name) || 'Samurai';
        room.players.set(ws.id, { id: ws.id, ws, name: ws.name, weapon: clean(m.weapon, 8) });
        ws.room = room;
        console.log(`  ${ws.name} joined room ${room.code}`);
        send(ws, { type: 'joined', you: ws.id, room: roomView(room) });
        lobby(room);
        return;
      }
      case 'loadout':
        if (r && r.players.has(ws.id)) { r.players.get(ws.id).weapon = clean(m.weapon, 8); lobby(r); }
        return;
      case 'leave':
        leave(ws);
        return;
      default:
        if (!r) return;
        if (m.type === 'round' && ws.id === r.hostId) r.started = true;
        m.from = ws.id;
        broadcast(r, m, ws);
    }
  });
  ws.on('close', () => leave(ws));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  赤い AKAI — samurai duel server running\n');
  console.log(`  This machine:   http://localhost:${PORT}`);
  for (const a of lanAddresses()) console.log(`  Same Wi-Fi:     http://${a}:${PORT}`);
  console.log('\n  Everyone opens the Same Wi-Fi address. One player creates a room, the rest join with its code.\n');
});
