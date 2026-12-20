import * as THREE from 'three';
import { buildWorld, THEMES } from './world.js';
import { Effects } from './effects.js';
import { Fighter, makeAttack, resolveAttack, resolveArrow, zoneOfPart, BLEED_PER_LIMB, ARROW_SPEED } from './fighter.js';
import { WEAPONS, PICKABLE, buildArrow } from './weapons.js';
import { Bot, DIFFICULTY, BOT_NAMES } from './bot.js';
import { BodyHud, popup } from './hud.js';
import { initAudio, sfx } from './audio.js';

const V3 = THREE.Vector3;

// ---------------- renderer / scene ----------------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.domElement.className = 'three';
document.getElementById('app').prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 300);
camera.position.set(0, 3, 8);
const effects = new Effects(scene);

const ink = document.getElementById('ink');
const inkCtx = ink.getContext('2d');
const $ = (id) => document.getElementById(id);
const hudLocal = new BodyHud($('bodyLocal'));
const hudRemote = new BodyHud($('bodyRemote'));

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  ink.width = innerWidth * devicePixelRatio; ink.height = innerHeight * devicePixelRatio;
  inkCtx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
}
addEventListener('resize', resize);
resize();

// ---------------- teams ----------------
const TEAM = {
  red: {
    label: 'RED ARMY', css: '#ff5a6e', main: 0xe8304a, style: 'samurai',
    variants: [{ accent: 0xffffff, hakama: 0x3a2a4a }, { accent: 0xffd23f, hakama: 0x2b2b3a }, { accent: 0x2b1d1d, hakama: 0x5a2a3a }, { accent: 0xff9fb3, hakama: 0x3a2a2a }],
  },
  blue: {
    label: 'BLUE ARMY', css: '#6fa0ff', main: 0x3b6fe0, style: 'ronin',
    variants: [{ accent: 0xffd23f, hakama: 0x2a2f3f }, { accent: 0xffffff, hakama: 0x23324a }, { accent: 0x8fe07a, hakama: 0x2a2a3a }, { accent: 0xff7b4a, hakama: 0x1f2a3a }],
  },
};
const otherTeam = (t) => (t === 'red' ? 'blue' : 'red');

// ---------------- settings ----------------
const DEFAULTS = { name: '', weapon: 'katana', botWeapon: 'random', difficulty: 'medium', scenery: 'sakura' };
const settings = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem('akai.settings') || '{}')) };
if (!PICKABLE.includes(settings.weapon)) settings.weapon = 'katana';
if (!THEMES[settings.scenery]) settings.scenery = 'sakura';
const saveSettings = () => localStorage.setItem('akai.settings', JSON.stringify(settings));
const randomWeapon = () => PICKABLE[Math.floor(Math.random() * PICKABLE.length)];
const myName = () => (settings.name || '').trim() || 'Samurai';

// ---------------- game state ----------------
const G = {
  mode: 'menu', // menu | bot | duel | war
  myId: 'me', hostId: 'me',
  fighters: new Map(), roster: [],
  me: null, lock: null,
  paused: false, menuOpen: false,
  score: { red: 0, blue: 0 },
  round: 1, roundOver: false, roundTimer: 0, introT: 0, inGame: false,
  arrows: [], hitstop: 0, slowmo: 0, shake: 0, pending: null, sendT: 0,
  ws: null, room: null, arenaR: 8.5,
};

let world = null, worldKey = '';
function setWorld(theme, radius) {
  const key = theme + radius;
  if (key === worldKey) return;
  if (world) world.dispose();
  world = buildWorld(scene, theme, radius);
  worldKey = key;
  G.arenaR = radius;
}
setWorld(settings.scenery, 8.5);

const owned = (f) => !!f && f.owner === G.myId;
const isHost = () => G.myId === G.hostId;
const online = () => G.mode === 'duel' || G.mode === 'war';
const send = (msg) => { if (online() && G.ws && G.ws.readyState === 1) G.ws.send(JSON.stringify(msg)); };
const allFighters = () => [...G.fighters.values()];
const enemiesOf = (f) => allFighters().filter((o) => o.alive && o.team !== f.team);
function nearestEnemy(f) {
  let best = null, bd = Infinity;
  for (const o of enemiesOf(f)) { const d = o.pos.distanceToSquared(f.pos); if (d < bd) { bd = d; best = o; } }
  return best;
}

function toScreen(v) {
  const p = v.clone().project(camera);
  return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight, behind: p.z > 1 };
}
function popAt(pos, text, cls, size) {
  const s = toScreen(pos);
  if (!s.behind && s.x > -50 && s.x < innerWidth + 50) popup(text, s.x + (Math.random() - 0.5) * 40, s.y, cls, size);
}
function banner(html, ms = 0) {
  const b = $('banner');
  b.innerHTML = html; b.classList.remove('hidden');
  clearTimeout(banner.t);
  if (ms) banner.t = setTimeout(() => b.classList.add('hidden'), ms);
}
function feed(html) {
  const d = document.createElement('div');
  d.className = 'kf'; d.innerHTML = html;
  $('feed').prepend(d);
  setTimeout(() => d.remove(), 5000);
}
const tagName = (f) => (f ? `<span style="color:${TEAM[f.team].css}">${f === G.me ? 'You' : f.name}</span>` : '?');

// ---------------- roster ----------------
function spawnFor(team, i, n, war) {
  const dist = war ? 6 : 2.6;
  const x = (i - (n - 1) / 2) * 1.9;
  return team === 'red' ? [x, -dist, 0] : [-x, dist, Math.PI];
}

function buildRoster() {
  const out = [];
  const add = (e) => out.push(e);
  if (G.mode === 'bot' || G.mode === 'menu') {
    const bw = settings.botWeapon === 'random' ? randomWeapon() : settings.botWeapon;
    add({ id: 'me', name: myName(), team: 'red', variant: 0, weapon: settings.weapon, owner: G.myId });
    add({ id: 'bot', name: 'Ronin ' + BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)], team: 'blue', variant: 0, weapon: bw, owner: G.myId, bot: G.mode === 'bot' ? settings.difficulty : null });
  } else {
    const players = G.room.players;
    players.forEach((p, i) => add({ id: p.id, name: p.name, team: i % 2 ? 'blue' : 'red', weapon: p.weapon || 'katana', owner: p.id }));
    if (G.mode === 'war' && G.room.fillBots) {
      let n = 0;
      while (out.length < 8) {
        const reds = out.filter((e) => e.team === 'red').length;
        const team = reds <= out.length - reds ? 'red' : 'blue';
        add({ id: `${G.myId}-b${n}`, name: BOT_NAMES[n % BOT_NAMES.length], team, weapon: randomWeapon(), owner: G.myId, bot: G.room.difficulty || 'medium' });
        n++;
      }
    }
  }
  const war = G.mode === 'war';
  for (const team of ['red', 'blue']) {
    const members = out.filter((e) => e.team === team);
    members.forEach((e, i) => { e.variant = e.variant ?? i % 4; e.spawn = spawnFor(team, i, members.length, war); });
  }
  return out;
}

function makeFighter(e) {
  const T = TEAM[e.team];
  const f = new Fighter(scene, effects, { ...T.variants[e.variant % 4], main: T.main, style: T.style });
  f.key = e.team + e.variant;
  f.onImpact = (atk) => onImpact(f, atk);
  f.onThud = () => sfx.thud();
  return f;
}

function applyRoster(roster) {
  const keep = new Set();
  for (const e of roster) {
    let f = G.fighters.get(e.id);
    if (f && f.key !== e.team + e.variant) { f.dispose(); f = null; }
    if (!f) { f = makeFighter(e); G.fighters.set(e.id, f); }
    Object.assign(f, { id: e.id, name: e.name, team: e.team, owner: e.owner, isBot: !!e.bot });
    f.brain = e.bot && e.owner === G.myId ? new Bot(DIFFICULTY[e.bot] || 0.55) : null;
    f.setWeapon(e.weapon);
    f.reset(new V3(e.spawn[0], 0, e.spawn[1]), e.spawn[2]);
    f.net = { pos: f.pos.clone(), vel: new V3(), yaw: e.spawn[2] };
    f.setNameTag(G.mode === 'war' && e.id !== G.myId ? e.name : null, TEAM[e.team].css);
    keep.add(e.id);
  }
  for (const [id, f] of G.fighters) if (!keep.has(id)) { f.dispose(); G.fighters.delete(id); }
  G.roster = roster;
  G.me = G.fighters.get(G.myId) || null;
  G.lock = null;
}

function removeOwner(ownerId) {
  for (const [id, f] of G.fighters) if (f.owner === ownerId) { f.dispose(); G.fighters.delete(id); }
  G.roster = G.roster.filter((e) => e.owner !== ownerId);
  if (G.lock && !G.fighters.has(G.lock.id)) G.lock = null;
}

// ---------------- menu pickers ----------------
function picker(el, items, get, set, cls = '') {
  el.innerHTML = items.map((it) => `<button class="chip ${cls}" data-v="${it.id}">${it.jp ? `<span class="jp">${it.jp}</span>` : ''}<span>${it.label}</span></button>`).join('');
  const sync = () => { for (const b of el.children) b.classList.toggle('sel', b.dataset.v === get()); };
  el.onclick = (e) => { const b = e.target.closest('.chip'); if (b) { set(b.dataset.v); sync(); } };
  sync();
  return sync;
}
const weaponItems = PICKABLE.map((id) => ({ id, label: WEAPONS[id].name, jp: WEAPONS[id].jp }));
const syncDesc = () => { $('weapDesc').textContent = WEAPONS[settings.weapon].desc; };
let syncLobbyWeapons = () => {};
const syncWeapons = picker($('weapons'), weaponItems, () => settings.weapon, (v) => {
  settings.weapon = v; saveSettings(); syncDesc(); syncLobbyWeapons();
  if (G.mode === 'menu') menuPreview();
});
syncLobbyWeapons = picker($('lobbyWeapons'), weaponItems, () => settings.weapon, (v) => {
  settings.weapon = v; saveSettings(); syncDesc(); syncWeapons();
  if (G.ws) G.ws.send(JSON.stringify({ type: 'loadout', weapon: v }));
});
syncDesc();
picker($('botWeapons'), [{ id: 'random', label: 'Random', jp: '？' }, ...weaponItems], () => settings.botWeapon, (v) => {
  settings.botWeapon = v; saveSettings(); if (G.mode === 'menu') menuPreview();
});
picker($('diffs'), [{ id: 'easy', label: 'Easy', jp: '易' }, { id: 'medium', label: 'Medium', jp: '中' }, { id: 'hard', label: 'Hard', jp: '難' }], () => settings.difficulty, (v) => { settings.difficulty = v; saveSettings(); });
picker($('themes'), Object.entries(THEMES).map(([id, t]) => ({ id, label: t.name, jp: t.jp })), () => settings.scenery, (v) => {
  settings.scenery = v; saveSettings(); setWorld(v, 8.5);
});
$('nameInput').value = settings.name;
$('nameInput').oninput = (e) => { settings.name = e.target.value; saveSettings(); };

function menuPreview() {
  G.mode = 'menu';
  G.myId = 'me';
  effects.clear();
  applyRoster(buildRoster());
}

// ---------------- input ----------------
const keys = {};
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  keys[e.code] = true;
  if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
  if (e.code === 'Escape' && G.inGame) togglePause();
  if (e.code === 'Tab' && G.inGame && G.me) cycleLock();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; G.rmb = false; G.stroke = null; if (G.me) G.me.drawing = false; });
const mouse = { x: innerWidth / 2, y: innerHeight / 2 };
const inputBlocked = () => !G.inGame || G.paused || G.menuOpen || !G.me;
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (inputBlocked()) return;
  initAudio();
  mouse.x = e.clientX; mouse.y = e.clientY;
  if (e.button === 0) {
    if (G.me.isBow()) {
      if (!G.roundOver && G.introT <= 0) { G.me.startDraw(); if (G.me.drawing) sfx.creak(); }
    } else G.stroke = { pts: [{ x: e.clientX, y: e.clientY, t: performance.now() }] };
  }
  if (e.button === 2) G.rmb = true;
});
addEventListener('pointermove', (e) => {
  mouse.x = e.clientX; mouse.y = e.clientY;
  if (G.stroke) G.stroke.pts.push({ x: e.clientX, y: e.clientY, t: performance.now() });
});
addEventListener('pointerup', (e) => {
  if (e.button === 2) G.rmb = false;
  if (e.button !== 0) return;
  if (G.me && G.me.drawing && !inputBlocked()) playerLoose();
  if (G.stroke) {
    G.stroke.pts.push({ x: e.clientX, y: e.clientY, t: performance.now() });
    if (!inputBlocked()) finishStroke(G.stroke);
    G.stroke = null;
  }
});

function cycleLock() {
  const list = enemiesOf(G.me).sort((a, b) => a.pos.distanceTo(G.me.pos) - b.pos.distanceTo(G.me.pos));
  if (!list.length) return;
  const i = list.indexOf(G.lock);
  G.lock = list[(i + 1) % list.length];
}

const inkStrokes = [];
function finishStroke(st) {
  const pts = st.pts;
  if (pts.length < 2) return;
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  const H = innerHeight;
  if (len < H * 0.06) return;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const avg = len / H / Math.max(0.04, (t1 - t0) / 1000);
  const speed = Math.min(1, Math.max(0, (avg - 0.6) / 4.2));
  inkStrokes.push({ pts, life: 0.5, speed });
  tryAttack(pts, speed);
}

const ray = new THREE.Raycaster();
function rayAt(x, y) {
  ray.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1), camera);
  return ray;
}
// Raycast against enemies; optionally restricted to one fighter.
function pickPart(x, y, only = null) {
  const targets = only ? [only] : enemiesOf(G.me);
  const boxes = targets.flatMap((f) => f.hitboxes);
  const hits = rayAt(x, y).intersectObjects(boxes, false);
  for (const h of hits) {
    const f = targets.find((t) => t.hitboxes.includes(h.object));
    const part = h.object.userData.part;
    if (f && !f.severed[part]) return { fighter: f, part, point: h.point };
  }
  return null;
}

function strokeToParts(pts) {
  const parts = [];
  let target = null;
  const segs = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); segs.push(l); total += l; }
  const N = 40;
  for (let k = 0; k <= N; k++) {
    let d = (k / N) * total, i = 0;
    while (i < segs.length - 1 && d > segs[i]) { d -= segs[i]; i++; }
    const f = segs[i] ? d / segs[i] : 0;
    const hit = pickPart(pts[i].x + (pts[i + 1].x - pts[i].x) * f, pts[i].y + (pts[i + 1].y - pts[i].y) * f, target);
    if (!hit) continue;
    target = hit.fighter;
    if (!parts.includes(hit.part)) parts.push(hit.part);
  }
  return { parts, target };
}

const zoneOfHeight = (y) => (y > 1.45 ? 'high' : y < 0.75 ? 'low' : 'mid');

function tryAttack(pts, speed) {
  const me = G.me;
  if (!me.canAct() || me.isBow() || G.roundOver || G.introT > 0) {
    if (me.action.type === 'attack' && me.action.atk.total - me.action.t < 0.25) G.pending = { pts, speed, t: 0.3 };
    return;
  }
  if (me.stamina < 12) { popAt(me.pos.clone().setY(2.1), 'WINDED', 'blue', 26); return; }
  speed = Math.min(speed, (me.stamina - 12) / 22);
  const a = pts[0], b = pts[pts.length - 1];
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  let { parts, target } = strokeToParts(pts);
  let zone;
  if (parts.length) zone = zoneOfPart(parts[0]);
  else {
    target = G.lock;
    const avgY = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    if (target) {
      const hi = toScreen(target.pos.clone().setY(1.45)).y, lo = toScreen(target.pos.clone().setY(0.75)).y;
      zone = avgY < hi ? 'high' : avgY > lo ? 'low' : 'mid';
    } else zone = 'mid';
  }
  const atk = makeAttack(me, { dx: (b.x - a.x) / L, dy: -(b.y - a.y) / L, speed, parts, zone });
  atk.target = target ? target.id : null;
  me.stamina -= 12 + 22 * speed;
  beginAttack(me, atk);
  send({ type: 'attack', id: me.id, atk });
}

function beginAttack(f, atk) {
  f.startAttack(atk);
  setTimeout(() => (f.held === 'fists' ? sfx.jab() : sfx.swish(atk.speed)), atk.windup * 1000);
}

// ---------------- archery ----------------
function playerLoose() {
  const me = G.me;
  if (me.draw < 0.3 || me.stamina < 8 || !me.canAct()) { me.drawing = false; return; }
  const hit = pickPart(mouse.x, mouse.y);
  let target;
  if (hit) target = hit.point;
  else {
    const r = rayAt(mouse.x, mouse.y);
    const ref = G.lock ? G.lock.pos.clone().setY(1.2) : me.pos.clone().add(new V3(0, 1.2, 6));
    target = r.ray.origin.clone().addScaledVector(r.ray.direction, camera.position.distanceTo(ref));
  }
  fireArrow(me, hit ? hit.fighter : null, hit ? hit.part : null, target);
}

function fireArrow(f, victim, part, target) {
  const from = f.bowMuzzle();
  const dir = target.clone().sub(from).normalize();
  const a = {
    id: Math.random().toString(36).slice(2, 9), arrow: true, targetId: victim ? victim.id : null,
    from: from.toArray(), target: target.toArray(), dir: dir.toArray(),
    part, zone: part ? zoneOfPart(part) : zoneOfHeight(target.y),
    power: (0.7 + 2.1 * f.draw) * f.damageMult(),
  };
  f.stamina -= 8;
  f.release();
  spawnArrow(f, a);
  send({ type: 'arrow', id: f.id, a });
}

function spawnArrow(shooter, a) {
  const mesh = buildArrow();
  scene.add(mesh);
  const pos = new V3().fromArray(a.from);
  const dir = new V3().fromArray(a.dir);
  const dist = pos.distanceTo(new V3().fromArray(a.target));
  G.arrows.push({ a, shooter, mesh, pos, vel: dir.multiplyScalar(ARROW_SPEED), t: 0, arrive: dist / ARROW_SPEED, resolved: false, stuck: false });
  sfx.twang();
}

function removeArrow(id) {
  const i = G.arrows.findIndex((x) => x.a.id === id);
  if (i >= 0) { scene.remove(G.arrows[i].mesh); G.arrows.splice(i, 1); }
}
function clearArrows() { for (const a of G.arrows) scene.remove(a.mesh); G.arrows = []; }

function updateArrows(dt) {
  for (const ar of [...G.arrows]) {
    if (ar.stuck) continue;
    ar.t += dt;
    if (ar.resolved) ar.vel.y -= 9 * dt;
    ar.pos.addScaledVector(ar.vel, dt);
    ar.mesh.position.copy(ar.pos);
    ar.mesh.quaternion.setFromUnitVectors(new V3(0, 1, 0), ar.vel.clone().normalize());
    if (!ar.resolved && ar.t >= ar.arrive) {
      ar.resolved = true;
      const defender = G.fighters.get(ar.a.targetId);
      if (owned(defender) && !G.roundOver) {
        const r = resolveArrow(defender, ar.a);
        applyResult(defender, ar.shooter, ar.a, r);
        send({ type: 'result', a: ar.shooter.id, d: defender.id, atk: ar.a, r });
      }
    }
    if (ar.pos.y <= 0.05) { ar.stuck = true; ar.mesh.position.y = 0.05; }
    if (ar.t > 4 || Math.hypot(ar.pos.x, ar.pos.z) > 45) removeArrow(ar.a.id);
  }
}

// ---------------- combat resolution ----------------
function onImpact(attacker, atk) {
  const defender = G.fighters.get(atk.target);
  if (!owned(defender) || G.roundOver) return;
  const r = resolveAttack(defender, attacker, atk);
  applyResult(defender, attacker, atk, r);
  send({ type: 'result', a: attacker.id, d: defender.id, atk, r });
}

const WORDS = {
  sever: ['ZASH!', 'SHING!', 'ザシュ!', 'SLASH!', 'SHUNK!'],
  break: ['POW!', 'BONK!', 'WHAM!', 'ドン!', 'THWACK!'],
  pierce: ['THUNK!', 'THWIP!', 'ズドン!'],
};
const DOWN_LABEL = {
  sever: { head: 'HEAD OFF!!', armR: 'ARM OFF!', armL: 'ARM OFF!', legR: 'LEG OFF!', legL: 'LEG OFF!' },
  break: { head: 'K.O.!!', armR: 'ARM BROKEN!', armL: 'ARM BROKEN!', legR: 'LEG SNAPPED!', legL: 'LEG SNAPPED!', torso: 'RIBS CAVED!' },
  pierce: { head: 'HEADSHOT!!', armR: 'ARM PINNED!', armL: 'ARM PINNED!', legR: 'LEG PINNED!', legL: 'LEG PINNED!', torso: 'HEART SHOT!' },
};
const DEATH = {
  sever: { head: 'decapitated', torso: 'cut down' },
  break: { head: 'knocked out cold', torso: 'beaten to a pulp' },
  pierce: { head: 'shot through the head', torso: 'shot through the heart' },
};

function applyResult(defender, attacker, atk, r) {
  if (!defender) return;
  if (atk.arrow && r.type !== 'whiff') removeArrow(atk.id);
  const near = !G.me || defender === G.me || attacker === G.me || defender.pos.distanceTo(camera.position) < 9;
  const head = defender.pos.clone().setY(1.9);
  if (r.type === 'whiff') {
    if (near) { sfx.whiff(); popAt(head, r.why === 'dodge' ? 'DODGED!' : r.why === 'range' ? 'TOO FAR' : 'MISS', 'blue', 26); }
    return;
  }
  if (r.type === 'parry' || r.type === 'deflect') {
    if (r.type === 'parry' && attacker) attacker.stun(0.75);
    defender.stamina = Math.max(0, defender.stamina - r.cost);
    const from = attacker ? attacker.pos : defender.pos;
    const p = defender.pos.clone().lerp(from, r.type === 'parry' ? 0.3 : 0.12).setY(atk.zone === 'high' ? 1.75 : atk.zone === 'low' ? 0.75 : 1.25);
    effects.spark(p, 30);
    if (attacker && attacker.held === 'fists' && r.type === 'parry') sfx.thud(); else sfx.clang();
    if (near) { G.hitstop = 0.09; G.shake = 0.15; }
    popAt(p, r.type === 'parry' ? 'PARRY!' : 'DEFLECT!', 'gold', 40);
    return;
  }
  const dir = atk.arrow
    ? new V3().fromArray(atk.dir)
    : new V3(-atk.dx, atk.dy, 0.4).applyAxisAngle(new V3(0, 1, 0), attacker ? attacker.yaw : 0).normalize();
  let biggest = 0, severedAny = false, killMode = 'sever', cutOff = false;
  for (const h of r.hits) {
    const mode = h.mode || 'sever';
    defender.hp[h.part] = h.hp;
    const c = defender.partCenter(h.part);
    biggest = Math.max(biggest, h.power);
    const gore = mode === 'break' ? 0.35 : mode === 'pierce' ? 0.6 : 1;
    effects.blood(c, dir, Math.round((14 + h.power * 22) * gore), 3 + h.power * 1.5, 0.55);
    if (mode === 'pierce') defender.stickArrow(h.part, dir);
    if (h.severed) {
      severedAny = true;
      if (h.part === 'head' || h.part === 'torso') killMode = mode;
      if (h.part === 'torso' && mode === 'sever' && h.power < 2.5) {
        defender.addWound('torso', Math.atan2(atk.dy, atk.dx));
        popAt(c, 'CUT DOWN!', 'red', 46);
      } else {
        if (mode === 'sever') cutOff = true;
        defender.disable(h.part, mode, dir, h.power);
        popAt(c, h.part === 'torso' && mode === 'sever' ? 'CLEAVED!!' : DOWN_LABEL[mode][h.part], 'red', 46);
      }
    } else {
      if (mode === 'sever') defender.addWound(h.part, Math.atan2(atk.dy, atk.dx) + Math.PI / 2);
      const w = WORDS[mode];
      popAt(c, h.power > 2.4 ? (mode === 'break' ? 'CRUNCH!' : 'DEEP CUT!') : w[Math.floor(Math.random() * w.length)], h.power > 2.4 ? 'red' : '', 22 + h.power * 6);
    }
  }
  const firstMode = r.hits[0] ? r.hits[0].mode : 'sever';
  if (cutOff) sfx.sever(); else if (firstMode === 'break') sfx.punch(biggest); else sfx.slice(biggest);
  defender.flinch(0.3);
  if (near) {
    G.hitstop = 0.05 + Math.min(0.12, biggest * 0.03) + (severedAny ? 0.06 : 0);
    G.shake = 0.12 + biggest * 0.06;
  }
  if (defender.severed.head) killFighter(defender, DEATH[killMode].head, attacker);
  else if (defender.hp.torso <= 0) killFighter(defender, defender.severed.torso && !defender.broken.torso && killMode === 'sever' ? 'cleaved in two' : DEATH[killMode].torso, attacker);
}

function killFighter(f, cause, killer) {
  if (!f.alive) return;
  f.die(cause);
  if (!G.me || f === G.me || killer === G.me || G.mode !== 'war') G.slowmo = 1.3;
  popAt(f.pos.clone().setY(2.3), '斬', 'red', 90);
  if (G.mode === 'war') feed(killer && killer !== f ? `${tagName(killer)} 斬 ${tagName(f)}` : `${tagName(f)} ${cause}`);
}

// ---------------- movement ----------------
function moveFighter(f, dir, dodge, dt) {
  if (!f.alive) { f.vel.multiplyScalar(Math.exp(-8 * dt)); f.pos.addScaledVector(f.vel, dt); return; }
  if (dodge && f.dodgeT <= 0 && f.stamina >= 20 && f.stunT <= 0 && f.action.type !== 'attack') {
    const legs = (f.severed.legR ? 0 : 1) + (f.severed.legL ? 0 : 1);
    if (legs > 0) {
      const foe = f === G.me ? G.lock : f.brainTarget;
      const back = foe ? new V3().subVectors(f.pos, foe.pos).setY(0).normalize() : new V3(0, 0, -1);
      const d = dir.lengthSq() > 0.01 ? dir.clone().normalize() : back;
      f.dodgeT = 0.28; f.dodgeVel = d.multiplyScalar(legs === 2 ? 8.5 : 4); f.stamina -= 20;
      sfx.step();
    }
  }
  const v = dir.clone();
  if (v.lengthSq() > 1) v.normalize();
  v.multiplyScalar(3.2 * f.moveMult());
  if (f.dodgeT > 0 && f.dodgeVel) v.addScaledVector(f.dodgeVel, f.dodgeT / 0.28);
  f.vel.lerp(v, 1 - Math.exp(-14 * dt));
  f.pos.addScaledVector(f.vel, dt);
  const r = Math.hypot(f.pos.x, f.pos.z);
  if (r > G.arenaR) f.pos.multiplyScalar(G.arenaR / r);
  f.pos.y = 0;
}

function separate() {
  const list = allFighters().filter((f) => f.alive);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (!owned(a) && !owned(b)) continue;
      const d = new V3(a.pos.x - b.pos.x, 0, a.pos.z - b.pos.z);
      const len = d.length();
      if (len < 0.95 && len > 1e-4) {
        d.multiplyScalar((0.95 - len) / len);
        if (owned(a) && owned(b)) { a.pos.addScaledVector(d, 0.5); b.pos.addScaledVector(d, -0.5); }
        else if (owned(a)) a.pos.add(d);
        else b.pos.sub(d);
      }
    }
  }
}

const frozen = () => G.roundOver || G.introT > 0;

function controlLocal(dt) {
  const me = G.me;
  if (!me) return;
  if (!G.lock || !G.lock.alive || !G.fighters.has(G.lock.id)) G.lock = nearestEnemy(me);
  const lock = G.lock;
  const f = lock ? new V3(lock.pos.x - me.pos.x, 0, lock.pos.z - me.pos.z).normalize()
    : new V3().subVectors(camLook, camPos).setY(0).normalize();
  const right = new V3(-f.z, 0, f.x);
  const dir = new V3();
  const block = frozen() || G.menuOpen;
  if (!block) {
    if (keys.KeyW) dir.add(f);
    if (keys.KeyS) dir.sub(f);
    if (keys.KeyD) dir.add(right);
    if (keys.KeyA) dir.sub(right);
  }
  const dodge = !block && keys.Space && !G.spaceHeld;
  G.spaceHeld = keys.Space;
  moveFighter(me, dir, dodge, dt);
  const zone = mouse.y < innerHeight / 3 ? 'high' : mouse.y > (innerHeight * 2) / 3 ? 'low' : 'mid';
  me.guard = G.rmb && me.canGuard() && !block ? zone : null;
  if (G.pending) {
    G.pending.t -= dt;
    if (me.canAct()) { const p = G.pending; G.pending = null; tryAttack(p.pts, p.speed); }
    else if (G.pending.t <= 0) G.pending = null;
  }
}

function controlBots(dt) {
  for (const bot of allFighters()) {
    if (!bot.brain || !owned(bot)) continue;
    const foe = nearestEnemy(bot);
    bot.brainTarget = foe;
    if (!foe || frozen()) { bot.guard = null; moveFighter(bot, new V3(), false, dt); continue; }
    const incoming = G.arrows.filter((a) => a.a.targetId === bot.id && !a.resolved);
    const out = bot.brain.update(dt, bot, foe, incoming);
    bot.guard = out.guard && bot.canGuard() ? out.guard : null;
    moveFighter(bot, out.move, out.dodge, dt);
    if (out.stroke && bot.canAct() && !bot.isBow()) {
      const atk = makeAttack(bot, out.stroke);
      atk.target = foe.id;
      bot.stamina -= 12 + 22 * atk.speed;
      beginAttack(bot, atk);
      send({ type: 'attack', id: bot.id, atk });
    }
    if (out.draw) bot.startDraw();
    if (out.loose && bot.drawing && bot.draw > 0.3) {
      const target = foe.partCenter(out.loose);
      const err = (1 - bot.brain.skill) * 0.6;
      target.add(new V3((Math.random() - 0.5) * err, (Math.random() - 0.5) * err, (Math.random() - 0.5) * err));
      fireArrow(bot, foe, out.loose, target);
    }
  }
}

function bleed(dt) {
  for (const f of allFighters()) {
    if (!owned(f) || !f.alive) continue;
    const n = f.severedLimbCount();
    if (!n) continue;
    f.hp.torso -= BLEED_PER_LIMB * n * dt;
    if (f.hp.torso <= 0) {
      f.hp.torso = 0;
      killFighter(f, 'bled out', null);
      send({ type: 'bleedout', id: f.id });
    }
  }
}

// ---------------- rounds ----------------
function enterGame() {
  G.inGame = true;
  $('menu').classList.add('hidden');
  $('hud').classList.remove('hidden');
  $('btnPause').classList.remove('hidden');
}

function startRound(roster) {
  effects.clear();
  clearArrows();
  applyRoster(roster);
  G.roundOver = false;
  G.introT = 1.4;
  G.pending = null;
  G.paused = false; G.menuOpen = false;
  $('pauseMenu').classList.add('hidden');
  enterGame();
  const me = G.me;
  if (G.mode === 'war') {
    banner(`ROUND ${G.round}<small>${me ? `You fight for the ${TEAM[me.team].label}` : 'Spectating — you join next round'} — 始め!</small>`, 1600);
  } else {
    const opp = allFighters().find((f) => f !== me);
    banner(`ROUND ${G.round}<small>${WEAPONS[me.weapon].name} vs ${opp ? WEAPONS[opp.weapon].name : '?'} — 始め!</small>`, 1400);
  }
  $('hint').innerHTML = me && me.isBow()
    ? 'Hold <b>LMB</b> to draw, release to loose at the cursor · <b>RMB</b> guard · <b>WASD</b> move · <b>Space</b> sidestep · <b>Esc</b> pause'
    : 'Drag <b>LMB</b> across a rival to strike · <b>RMB</b> guard (mouse height = high/mid/low) · <b>WASD</b> move · <b>Space</b> sidestep' + (G.mode === 'war' ? ' · <b>Tab</b> switch target' : '') + ' · <b>Esc</b> pause';
  if (G.round === 1) { $('hint').classList.remove('hidden'); clearTimeout(startRound.h); startRound.h = setTimeout(() => $('hint').classList.add('hidden'), 12000); }
  sfx.gong();
}

function hostStartRound() {
  const roster = buildRoster();
  const scenery = online() ? G.room.scenery : settings.scenery;
  setWorld(scenery, G.mode === 'war' ? 13 : 8.5);
  send({ type: 'round', round: G.round, roster, scenery, score: G.score });
  startRound(roster);
}

function checkRoundEnd(dt) {
  if (!G.roundOver) {
    const teams = new Set(G.roster.map((e) => e.team));
    if (teams.size < 2) return;
    const alive = new Set(allFighters().filter((f) => f.alive).map((f) => f.team));
    if (alive.size > 1) return;
    G.roundOver = true;
    G.roundTimer = 5;
    setTimeout(() => {
      const stillAlive = [...new Set(allFighters().filter((f) => f.alive).map((f) => f.team))];
      const winner = stillAlive.length === 1 ? stillAlive[0] : null;
      if (winner) G.score[winner]++;
      const me = G.me;
      let html;
      if (!winner) html = `相打ち<small>Everyone fell</small>`;
      else if (G.mode === 'war') {
        html = `<span style="color:${TEAM[winner].css}">${TEAM[winner].label}</span> WINS<small>${me ? (me.team === winner ? (me.alive ? 'You survived the battle!' : 'Your army avenged you') : 'Your army has fallen') : ''}</small>`;
      } else if (me && me.team === winner) {
        const opp = allFighters().find((f) => f !== me);
        html = `勝利! VICTORY<small>${opp ? `${opp.name} was ${opp.deathCause}` : ''}</small>`;
      } else html = `DEFEAT<small>You were ${me ? me.deathCause : 'defeated'}</small>`;
      if (winner && me) sfx.jingle(me.team === winner); else sfx.gong();
      banner(html, 3600);
    }, 350);
    return;
  }
  G.roundTimer -= dt;
  if (G.roundTimer <= 0 && isHost() && G.mode !== 'menu') { G.roundTimer = 99; G.round++; hostStartRound(); }
}

// ---------------- pause ----------------
function togglePause(force) {
  const want = typeof force === 'boolean' ? force : !(G.paused || G.menuOpen);
  if (G.mode === 'war') {
    G.menuOpen = want;
    $('pauseNote').textContent = 'War keeps raging while this menu is open!';
  } else {
    G.paused = want;
    $('pauseNote').textContent = G.mode === 'duel' ? 'The duel is paused for both players.' : '';
    send({ type: 'pause', paused: want });
  }
  G.stroke = null; G.rmb = false;
  if (G.me) G.me.drawing = false;
  $('pauseMenu').classList.toggle('hidden', !want);
}
$('btnPause').onclick = () => togglePause();
$('btnResume').onclick = () => togglePause(false);
$('btnQuit').onclick = () => toMenu('');

// ---------------- menu / lobby flow ----------------
function toMenu(msg) {
  if (G.ws) { G.ws.onclose = null; try { G.ws.send(JSON.stringify({ type: 'leave' })); } catch {} G.ws.close(); G.ws = null; }
  G.inGame = false; G.room = null; G.paused = false; G.menuOpen = false;
  for (const id of ['hud', 'hint', 'banner', 'pauseMenu', 'btnPause', 'lobbyCard']) $(id).classList.add('hidden');
  $('menu').classList.remove('hidden');
  $('mainCard').classList.remove('hidden');
  $('status').innerHTML = msg || '';
  clearArrows();
  setWorld(settings.scenery, 8.5);
  menuPreview();
}

function startBotGame() {
  initAudio();
  G.mode = 'bot'; G.myId = 'me'; G.hostId = 'me';
  G.score = { red: 0, blue: 0 }; G.round = 1;
  setWorld(settings.scenery, 8.5);
  hostStartRound();
}

// Rooms are hosted on one player's computer (`node server.js`) over Wi-Fi.
// A copy of the page on a website (Vercel, https) can't open ws:// to a LAN address,
// so there the menu asks for the host's Wi-Fi IP and hands off to http://IP:3000.
const hostedPage = location.protocol === 'https:' || /vercel\.app|github\.io|netlify\.app|pages\.dev/.test(location.hostname);
const qs = new URLSearchParams(location.search);
if (qs.get('name')) { settings.name = qs.get('name').slice(0, 16); $('nameInput').value = settings.name; }
if (qs.get('weapon') && WEAPONS[qs.get('weapon')]) settings.weapon = qs.get('weapon');
if (qs.get('scenery') && THEMES[qs.get('scenery')]) settings.scenery = qs.get('scenery');
if ([...qs.keys()].length) { saveSettings(); history.replaceState(null, '', location.pathname); }
$('serverRow').classList.toggle('hidden', !hostedPage);
$('serverInput').value = settings.hostIp || '';
$('serverInput').onchange = () => { settings.hostIp = $('serverInput').value.trim(); saveSettings(); };
// Invite links (http://host:3000/?join=CODE) join the room straight away; ?make=duel|war creates one.
const autoJoin = (qs.get('join') || qs.get('code') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
const autoMake = ['duel', 'war'].includes(qs.get('make')) ? qs.get('make') : '';
if (!hostedPage && (autoJoin.length === 4 || autoMake)) {
  if (autoJoin) $('codeInput').value = autoJoin;
  setTimeout(() => (autoJoin.length === 4 ? joinRoom() : createRoom(autoMake)), 0);
}
// Title screen: just the name and Play. Invite links skip straight to the menu.
function enterMenu() {
  if ($('titleScreen').classList.contains('hidden')) return;
  initAudio(); sfx.gong();
  $('titleScreen').classList.add('hidden');
  $('menu').classList.remove('hidden');
  $('mainCard').classList.add('pop-in');
}
$('btnPlay').onclick = enterMenu;
addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !$('titleScreen').classList.contains('hidden')) { e.preventDefault(); enterMenu(); } });
if (!hostedPage && (autoJoin.length === 4 || autoMake)) { $('titleScreen').classList.add('hidden'); $('menu').classList.remove('hidden'); }

// Browsers keep audio muted until the first click; unlock it on any interaction.
addEventListener('pointerdown', () => initAudio(), { once: true });
addEventListener('keydown', () => initAudio(), { once: true });

function goToHost(extra) {
  let ip = ($('serverInput').value || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
  if (!ip) {
    $('status').innerHTML = 'Wi-Fi play runs on the host’s computer: the host runs <code>node server.js</code>, then everyone types the host’s Wi-Fi IP (it prints it) into <b>Host’s Wi-Fi IP</b>.';
    $('serverInput').focus(); return;
  }
  if (!/:\d+$/.test(ip)) ip += ':3000';
  settings.hostIp = $('serverInput').value.trim(); saveSettings();
  const q = new URLSearchParams({ name: myName(), weapon: settings.weapon, scenery: settings.scenery, ...extra });
  location.href = `http://${ip}/?${q}`;
}

function connect(onOpen) {
  if (location.protocol === 'file:') { $('status').innerHTML = 'Run <code>node server.js</code> and open the address it prints.'; return; }
  if (G.ws) { G.ws.onclose = null; G.ws.close(); }
  $('status').textContent = 'Connecting…';
  const ws = new WebSocket(`ws://${location.host}`);
  G.ws = ws;
  ws.onopen = () => onOpen(ws);
  ws.onmessage = (ev) => onNet(JSON.parse(ev.data));
  ws.onerror = () => { $('status').innerHTML = 'Could not reach the duel server. Is <code>node server.js</code> still running on the host?'; };
  ws.onclose = () => { G.ws = null; if (online() || G.room) toMenu('Connection to the server was lost.'); };
}

function createRoom(mode) {
  if (hostedPage) return goToHost({ make: mode });
  initAudio();
  connect((ws) => ws.send(JSON.stringify({
    type: 'create', mode, name: myName(), weapon: settings.weapon, scenery: settings.scenery,
    fillBots: $('fillBots').checked, difficulty: settings.difficulty,
  })));
}
function joinRoom() {
  const code = $('codeInput').value.trim().toUpperCase();
  if (code.length !== 4) { $('status').textContent = 'Enter the 4-letter room code.'; return; }
  if (hostedPage) return goToHost({ join: code });
  initAudio();
  connect((ws) => ws.send(JSON.stringify({ type: 'join', code, name: myName(), weapon: settings.weapon })));
}
$('btnBot').onclick = startBotGame;
$('btnDuel').onclick = () => createRoom('duel');
$('btnWar').onclick = () => createRoom('war');
$('btnJoin').onclick = joinRoom;
$('codeInput').onkeydown = (e) => { if (e.key === 'Enter') joinRoom(); };
$('btnLeave').onclick = () => toMenu('');
$('btnStart').onclick = () => {
  if (!isHost() || !G.room) return;
  const humans = G.room.players.length;
  if (humans < 2 && !(G.mode === 'war' && G.room.fillBots)) { $('lobbyHint').textContent = 'Need at least one more warrior (or turn on bot fill).'; return; }
  G.score = { red: 0, blue: 0 }; G.round = 1;
  hostStartRound();
};

// Share the host's Wi-Fi address: shown in the menu and lobby with copy buttons.
let shareAddr = '', shareIp = '', sharePort = 3000;
function copyText(text, btn) {
  // execCommand works on plain-http LAN pages where navigator.clipboard is unavailable.
  const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
  document.body.appendChild(t); t.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch {} t.remove();
  if (!ok) navigator.clipboard?.writeText(text).catch(() => {});
  const old = btn.dataset.label || (btn.dataset.label = btn.textContent);
  btn.textContent = 'Copied!'; clearTimeout(btn._t); btn._t = setTimeout(() => { btn.textContent = old; }, 1200);
  $('status').textContent = ''; window.__lastCopy = text;
}
const ipLabel = () => (String(sharePort) === '3000' ? shareIp : `${shareIp}:${sharePort}`);
const inviteLink = () => `${shareAddr}/${G.room ? `?join=${G.room.code}` : ''}`;
function setShareIp(ip) {
  shareIp = ip; shareAddr = `http://${ip}:${sharePort}`;
  $('ipText').textContent = ipLabel();
  if (G.room) renderLobby();
}
if (!hostedPage && location.protocol !== 'file:') {
  fetch('/info').then((r) => r.json()).then((info) => {
    if (!info.addresses.length) return;
    sharePort = info.port;
    setShareIp(info.addresses[0]);
    $('ipBox').classList.remove('hidden');
    if (info.addresses.length > 1) {
      $('ipAlt').innerHTML = 'Not working? Try: ' + info.addresses.slice(1).map((a) => `<a href="#" data-ip="${a}">${a}</a>`).join(' · ');
      $('ipAlt').onclick = (e) => { const ip = e.target.dataset?.ip; if (!ip) return; e.preventDefault(); const cur = shareIp; setShareIp(ip); e.target.dataset.ip = cur; e.target.textContent = cur; };
    }
  }).catch(() => {});
}
$('btnCopyIp').onclick = (e) => copyText(ipLabel(), e.target);
$('btnInvite').onclick = async (e) => {
  const url = inviteLink();
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title: 'Akai — join my room', text: `Join my ${G.room?.mode || 'duel'} room in Akai`, url }); return; } catch {}
  }
  copyText(url, e.target);
};

function renderLobby() {
  const r = G.room;
  if (!r) return;
  $('lobbyMode').textContent = r.mode === 'war' ? `WAR ROOM · ${THEMES[r.scenery]?.name || ''}` : `DUEL ROOM · ${THEMES[r.scenery]?.name || ''}`;
  $('lobbyCode').textContent = r.code;
  const max = r.mode === 'war' ? 8 : 2;
  const slots = [];
  r.players.forEach((p, i) => {
    const team = i % 2 ? 'blue' : 'red';
    slots.push(`<div class="lp ${team}">${p.id === G.myId ? '⭐ ' : ''}${p.name}${p.id === r.hostId ? ' 👑' : ''}<br><small>${WEAPONS[p.weapon]?.name || 'Katana'}</small></div>`);
  });
  for (let i = r.players.length; i < max; i++) {
    const team = i % 2 ? 'blue' : 'red';
    slots.push(`<div class="lp ${team} open">${r.mode === 'war' && r.fillBots ? '🤖 Bot' : 'Open slot'}<br><small>waiting…</small></div>`);
  }
  $('lobbyPlayers').innerHTML = slots.join('');
  const host = isHost();
  $('btnStart').classList.toggle('hidden', !host || r.mode === 'duel');
  const invite = shareIp ? 'Send the invite link to friends on the same Wi-Fi — opening it puts them straight in this room.' : `Friends join with code <b>${r.code}</b>.`;
  $('lobbyShare').classList.toggle('hidden', !shareIp);
  $('inviteUrl').textContent = shareIp ? inviteLink() : '';
  $('lobbyHint').innerHTML = r.started && !G.inGame
    ? 'Battle in progress — you will join next round.'
    : r.mode === 'duel'
      ? `${invite} The duel starts as soon as they arrive.`
      : `${invite} ${host ? 'Press Start when everyone is in.' : 'Waiting for the host to start.'}`;
}

function showLobby() {
  $('mainCard').classList.add('hidden');
  $('lobbyCard').classList.remove('hidden');
  $('menu').classList.remove('hidden');
  $('status').textContent = '';
  renderLobby();
}

function onNet(m) {
  switch (m.type) {
    case 'joined':
      G.myId = m.you; G.room = m.room; G.hostId = m.room.hostId; G.mode = m.room.mode;
      G.score = { red: 0, blue: 0 }; G.round = 1;
      effects.clear();
      applyRoster([]);
      setWorld(m.room.scenery, m.room.mode === 'war' ? 13 : 8.5);
      showLobby();
      break;
    case 'error': $('status').textContent = m.msg; break;
    case 'lobby':
      G.room = m.room; G.hostId = m.room.hostId;
      renderLobby();
      if (G.mode === 'duel' && isHost() && !G.inGame && m.room.players.length === 2) { G.score = { red: 0, blue: 0 }; G.round = 1; hostStartRound(); }
      break;
    case 'left': {
      G.hostId = m.hostId;
      const f = G.fighters.get(m.from || m.id);
      const name = f ? f.name : 'A warrior';
      removeOwner(m.id);
      if (G.mode === 'duel' && G.inGame) {
        G.inGame = false;
        for (const id of ['hud', 'hint', 'banner', 'pauseMenu', 'btnPause']) $(id).classList.add('hidden');
        showLobby();
        $('lobbyHint').textContent = `${name} left the duel. Share the code to find a new rival.`;
      } else if (G.inGame) feed(`${name} left the battle`);
      break;
    }
    case 'round':
      G.round = m.round; G.score = m.score;
      setWorld(m.scenery, G.mode === 'war' ? 13 : 8.5);
      startRound(m.roster);
      break;
    case 'pause':
      if (G.mode === 'duel') {
        G.paused = m.paused;
        $('pauseNote').textContent = m.paused ? 'Your rival paused the duel.' : '';
        $('pauseMenu').classList.toggle('hidden', !m.paused);
      }
      break;
    case 'st':
      for (const s of m.list) {
        const f = G.fighters.get(s.id);
        if (!f || owned(f)) continue;
        f.net.pos.set(s.p[0], 0, s.p[1]);
        f.net.vel.set(s.v[0], 0, s.v[1]);
        f.net.yaw = s.y;
        f.guard = s.g;
        f.stamina = s.st;
        for (const k in s.hp) if (!f.severed[k]) f.hp[k] = s.hp[k];
        if (s.dg > 0) f.dodgeT = s.dg;
        if (f.isBow()) { f.drawing = s.dr > 0 && f.action.type !== 'shoot'; f.draw = s.dr; }
      }
      break;
    case 'attack': {
      const f = G.fighters.get(m.id);
      if (f && f.alive && !G.roundOver) beginAttack(f, m.atk);
      break;
    }
    case 'arrow': {
      const f = G.fighters.get(m.id);
      if (f && f.alive && !G.roundOver) { f.release(); spawnArrow(f, m.a); }
      break;
    }
    case 'result':
      applyResult(G.fighters.get(m.d), G.fighters.get(m.a), m.atk, m.r);
      break;
    case 'bleedout': {
      const f = G.fighters.get(m.id);
      if (f) { f.hp.torso = 0; killFighter(f, 'bled out', null); }
      break;
    }
  }
}

function netTick(dt) {
  for (const f of allFighters()) {
    if (owned(f)) continue;
    f.net.pos.addScaledVector(f.net.vel, dt);
    f.pos.lerp(f.net.pos, 1 - Math.exp(-15 * dt));
    f.vel.copy(f.net.vel);
    let d = f.net.yaw - f.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    f.yaw += d * Math.min(1, dt * 12);
  }
  G.sendT -= dt;
  if (G.sendT <= 0) {
    G.sendT = 1 / 20;
    const r = (x) => Math.round(x * 1000) / 1000;
    const list = allFighters().filter(owned).map((f) => ({
      id: f.id, p: [r(f.pos.x), r(f.pos.z)], v: [r(f.vel.x), r(f.vel.z)], y: r(f.yaw),
      g: f.guard, st: Math.round(f.stamina), hp: f.hp, dg: f.dodgeT, dr: f.drawing ? Math.max(0.01, r(f.draw)) : 0,
    }));
    if (list.length) send({ type: 'st', list });
  }
}

// ---------------- camera ----------------
const camPos = new V3(0, 3, 8), camLook = new V3(0, 1, 0);
function updateCamera(dt, t) {
  let pos, look;
  const me = G.me;
  const spectate = !G.inGame || !me || (G.mode === 'war' && !me.alive && me.deathT > 2.5);
  if (spectate) {
    const a = t * (G.inGame ? 0.08 : 0.15);
    const R = G.inGame ? G.arenaR * 1.25 : 6;
    pos = new V3(Math.sin(a) * R, G.inGame ? G.arenaR * 0.75 : 2.3, Math.cos(a) * R);
    look = new V3(0, 1.1, 0);
  } else {
    const lock = G.lock;
    const f = lock ? new V3(lock.pos.x - me.pos.x, 0, lock.pos.z - me.pos.z) : new V3(Math.sin(me.yaw), 0, Math.cos(me.yaw));
    const dist = lock ? f.length() : 3;
    f.normalize();
    const right = new V3(-f.z, 0, f.x);
    const back = 2.6 + Math.min(1.5, dist * 0.25);
    pos = me.pos.clone().addScaledVector(f, -back).addScaledVector(right, 0.75).setY(me.alive ? 1.95 : 2.6);
    look = lock ? me.pos.clone().lerp(lock.pos, dist > 5 ? 0.75 : 0.62).setY(1.15) : me.pos.clone().addScaledVector(f, 3).setY(1.15);
  }
  const k = 1 - Math.exp(-8 * dt);
  camPos.lerp(pos, k);
  camLook.lerp(look, k);
  camera.position.copy(camPos);
  if (G.shake > 0) {
    G.shake = Math.max(0, G.shake - dt);
    const s = G.shake * 0.35;
    camera.position.add(new V3((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s));
  }
  camera.lookAt(camLook);
}

// ---------------- ink overlay ----------------
function drawInk(dt) {
  inkCtx.clearRect(0, 0, innerWidth, innerHeight);
  const drawPts = (pts, alpha, width, color) => {
    if (pts.length < 2) return;
    inkCtx.strokeStyle = color; inkCtx.globalAlpha = alpha;
    inkCtx.lineCap = 'round'; inkCtx.lineJoin = 'round';
    for (let i = 1; i < pts.length; i++) {
      const f = i / pts.length;
      inkCtx.lineWidth = width * (0.35 + Math.sin(f * Math.PI) * 0.9);
      inkCtx.beginPath(); inkCtx.moveTo(pts[i - 1].x, pts[i - 1].y); inkCtx.lineTo(pts[i].x, pts[i].y); inkCtx.stroke();
    }
    inkCtx.globalAlpha = 1;
  };
  for (const s of inkStrokes) s.life -= dt;
  while (inkStrokes.length && inkStrokes[0].life <= 0) inkStrokes.shift();
  for (const s of inkStrokes) drawPts(s.pts, s.life * 2, 10 + s.speed * 8, s.speed > 0.6 ? '#d81e3a' : '#2b1d1d');
  if (G.stroke) drawPts(G.stroke.pts, 0.75, 9, '#2b1d1d');
  if (!G.inGame || !G.me) return;
  // lock-on marker over the current target
  if (G.lock && G.lock.alive && G.mode === 'war') {
    const s = toScreen(G.lock.pos.clone().setY(2.45));
    if (!s.behind) {
      inkCtx.fillStyle = '#ffd23f'; inkCtx.strokeStyle = '#2b1d1d'; inkCtx.lineWidth = 3;
      inkCtx.beginPath(); inkCtx.moveTo(s.x - 9, s.y - 12); inkCtx.lineTo(s.x + 9, s.y - 12); inkCtx.lineTo(s.x, s.y); inkCtx.closePath();
      inkCtx.fill(); inkCtx.stroke();
    }
  }
  if (G.me.isBow() && G.me.alive) {
    const d = G.me.drawing ? G.me.draw : 0;
    const r = 22 - d * 10;
    inkCtx.lineWidth = 3; inkCtx.strokeStyle = '#2b1d1d'; inkCtx.globalAlpha = 0.8;
    inkCtx.beginPath(); inkCtx.arc(mouse.x, mouse.y, r, 0, Math.PI * 2); inkCtx.stroke();
    if (d > 0) {
      inkCtx.strokeStyle = d >= 1 ? '#d81e3a' : '#ffd23f'; inkCtx.lineWidth = 5;
      inkCtx.beginPath(); inkCtx.arc(mouse.x, mouse.y, r + 7, -Math.PI / 2, -Math.PI / 2 + d * Math.PI * 2); inkCtx.stroke();
    }
    inkCtx.globalAlpha = 1;
  }
  if (G.rmb && G.me.guard) {
    const z = G.me.guard, h = innerHeight / 3, y = z === 'high' ? 0 : z === 'mid' ? h : 2 * h;
    inkCtx.fillStyle = 'rgba(255,210,63,0.08)';
    inkCtx.fillRect(0, y, innerWidth, h);
  }
}

function weaponLabel(f) {
  if (!f.held) return 'Unarmed';
  const w = WEAPONS[f.held].name;
  return f.held !== f.weapon ? `${w} (fallback)` : w;
}

function updateHud() {
  const me = G.me;
  const target = G.lock || allFighters().find((f) => f !== me) || null;
  $('hud').querySelector('.panel.left').classList.toggle('hidden', !me);
  $('hud').querySelector('.panel.right').classList.toggle('hidden', !target);
  if (me) {
    hudLocal.update(me);
    $('nameLocal').textContent = me.name.toUpperCase();
    $('nameLocal').style.color = TEAM[me.team].css;
    $('stamLocal').style.width = Math.max(0, me.stamina) + '%';
    $('weapLocal').textContent = weaponLabel(me);
  }
  if (target) {
    hudRemote.update(target);
    $('nameRemote').textContent = target.name.toUpperCase();
    $('nameRemote').style.color = TEAM[target.team].css;
    $('stamRemote').style.width = Math.max(0, target.stamina) + '%';
    $('weapRemote').textContent = weaponLabel(target);
  }
  if (G.mode === 'war') {
    const alive = (t) => allFighters().filter((f) => f.team === t && f.alive).length;
    $('score').innerHTML = `<span style="color:${TEAM.red.css}">${G.score.red}</span> — <span style="color:${TEAM.blue.css}">${G.score.blue}</span>`;
    $('teamInfo').innerHTML = `<span style="color:${TEAM.red.css}">紅 ${alive('red')} alive</span> · <span style="color:${TEAM.blue.css}">${alive('blue')} alive 青</span>`;
  } else {
    const mine = me ? me.team : 'red';
    $('score').textContent = `${G.score[mine]} — ${G.score[otherTeam(mine)]}`;
    $('teamInfo').textContent = G.mode === 'bot' ? `vs bot · ${settings.difficulty}` : '';
  }
  let gi = '';
  if (me) {
    gi = me.guard ? `🛡 GUARD ${me.guard.toUpperCase()}` : '';
    if (me.stunT > 0) gi = '💫 STAGGERED';
    else if (me.severedLimbCount() > 0 && me.alive) gi += (gi ? ' · ' : '') + '🩸 BLEEDING';
    if (me.held && me.held !== me.weapon && me.alive) gi += (gi ? ' · ' : '') + (me.held === 'fists' ? 'DISARMED: fists!' : 'off-hand wakizashi');
    if (!me.held && me.alive) gi = 'NO ARMS. RUN.';
    if (!me.alive && G.mode === 'war') gi = '💀 Fallen — watching the battle';
  } else if (G.mode === 'war') gi = '👀 Spectating — you join next round';
  if (G.paused) gi = '❚❚ PAUSED';
  $('guardInd').textContent = gi;
}

// ---------------- main loop ----------------
const clock = new THREE.Clock();
let time = 0;
function frame() {
  requestAnimationFrame(frame);
  const raw = Math.min(clock.getDelta(), 0.05);
  time += raw;
  let dt = raw;
  if (G.slowmo > 0) { G.slowmo -= raw; dt *= 0.3; }
  if (G.hitstop > 0) { G.hitstop -= raw; dt = 0; }
  if (G.paused) dt = 0;

  if (!G.inGame) {
    const fs = allFighters();
    for (const f of fs) f.update(raw, fs.find((o) => o !== f));
  } else {
    if (!G.paused) {
      G.introT = Math.max(0, G.introT - raw);
      controlLocal(dt);
      controlBots(dt);
      if (online()) netTick(dt);
      separate();
      for (const f of allFighters()) {
        const target = f === G.me ? G.lock : f.brain ? f.brainTarget : null;
        f.update(dt, owned(f) ? target : null);
      }
      updateArrows(dt);
      bleed(dt);
      checkRoundEnd(raw);
    }
    updateHud();
  }
  if (!G.paused) effects.update(dt);
  world.particles.update(raw, time);
  updateCamera(raw, time);
  drawInk(raw);
  renderer.render(scene, camera);
}
menuPreview();
frame();

window.__G = G; window.__cam = camera;
