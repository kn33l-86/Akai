// AKAI — LAN duel server. Serves the game and relays messages between two players.
// Run: node server.js   then open the printed LAN address on both machines.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const ROOT = path.join(__dirname, 'public');
const THREE_DIR = path.join(__dirname, 'node_modules', 'three');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
};

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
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

// --- Relay: first two sockets are the duelists (slot 0 and 1) ---
const wss = new WebSocketServer({ server });
const slots = [null, null];

function send(ws, obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }

wss.on('connection', (ws) => {
  const slot = slots[0] === null ? 0 : slots[1] === null ? 1 : -1;
  if (slot < 0) { send(ws, { type: 'full' }); ws.close(); return; }
  slots[slot] = ws;
  ws.slot = slot;
  console.log(`player ${slot + 1} joined`);
  send(ws, { type: 'welcome', slot });
  if (slots[0] && slots[1]) {
    send(slots[0], { type: 'start', slot: 0 });
    send(slots[1], { type: 'start', slot: 1 });
  }
  ws.on('message', (data) => {
    const other = slots[1 - slot];
    if (other && other.readyState === 1) other.send(data.toString());
  });
  ws.on('close', () => {
    if (slots[slot] === ws) slots[slot] = null;
    console.log(`player ${slot + 1} left`);
    send(slots[1 - slot], { type: 'opponentLeft' });
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  赤い AKAI — samurai duel server running\n');
  console.log(`  This machine:   http://localhost:${PORT}`);
  for (const a of lanAddresses()) console.log(`  Same Wi-Fi:     http://${a}:${PORT}`);
  console.log('\n  Both players open the Same Wi-Fi address and press "Duel over LAN".\n');
});
