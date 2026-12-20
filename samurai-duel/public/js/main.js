import * as THREE from 'three';
import { buildWorld, ARENA_RADIUS } from './world.js';
import { Effects } from './effects.js';
import { Fighter, makeAttack, resolveAttack, resolveArrow, zoneOfPart, BLEED_PER_LIMB, ARROW_SPEED } from './fighter.js';
import { WEAPONS, PICKABLE, buildArrow } from './weapons.js';
import { Bot } from './bot.js';
import { BodyHud, popup } from './hud.js';
import { initAudio, sfx } from './audio.js';

// ---------------- setup ----------------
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
const world = buildWorld(scene);
const effects = new Effects(scene);

const COLORS = [
  { main: 0xe8304a, accent: 0xffffff, hakama: 0x3a2a4a, style: 'samurai' },
  { main: 0x3b6fe0, accent: 0xffd23f, hakama: 0x2a2f3f, style: 'ronin' },
];
const fighters = [new Fighter(scene, effects, COLORS[0]), new Fighter(scene, effects, COLORS[1])];
const SPAWN = [[new THREE.Vector3(0, 0, -2.6), 0], [new THREE.Vector3(0, 0, 2.6), Math.PI]];
const randomWeapon = () => PICKABLE[Math.floor(Math.random() * PICKABLE.length)];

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

// ---------------- game state ----------------
const G = {
  mode: 'menu', // menu | bot | lan
  slot: 0,
  me: null, opp: null,
  bot: null,
  ws: null,
  score: [0, 0],
  round: 1,
  roundOver: false, roundTimer: 0,
  hitstop: 0, slowmo: 0, shake: 0,
  netTarget: new THREE.Vector3(), netVel: new THREE.Vector3(), sendT: 0,
  pending: null,
  introT: 0,
  arrows: [],
  myWeapon: PICKABLE.includes(localStorage.getItem('akai.weapon')) ? localStorage.getItem('akai.weapon') : 'katana',
};
fighters[0].setWeapon(G.myWeapon);
fighters[1].setWeapon(randomWeapon());
for (let i = 0; i < 2; i++) fighters[i].reset(SPAWN[i][0], SPAWN[i][1]);

const owned = (f) => f === G.me || (G.mode === 'bot' && f === G.opp);
const send = (msg) => { if (G.mode === 'lan' && G.ws && G.ws.readyState === 1) G.ws.send(JSON.stringify(msg)); };
const other = (f) => (f === G.me ? G.opp : G.me);

function toScreen(v) {
  const p = v.clone().project(camera);
  return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight, behind: p.z > 1 };
}
function popAt(pos, text, cls, size) {
  const s = toScreen(pos);
  if (!s.behind) popup(text, s.x + (Math.random() - 0.5) * 40, s.y, cls, size);
}
function banner(html, ms = 0) {
  const b = $('banner');
  b.innerHTML = html; b.classList.remove('hidden');
  clearTimeout(banner.t);
  if (ms) banner.t = setTimeout(() => b.classList.add('hidden'), ms);
}

// ---------------- weapon select ----------------
function buildWeaponPicker() {
  const box = $('weapons');
  box.innerHTML = PICKABLE.map((id) => `<button class="weap-card" data-w="${id}"><span class="jp">${WEAPONS[id].jp}</span><span>${WEAPONS[id].name}</span></button>`).join('');
  const sync = () => {
    for (const b of box.children) b.classList.toggle('sel', b.dataset.w === G.myWeapon);
    $('weapDesc').textContent = WEAPONS[G.myWeapon].desc;
  };
  box.onclick = (e) => {
    const b = e.target.closest('.weap-card');
    if (!b) return;
    G.myWeapon = b.dataset.w;
    localStorage.setItem('akai.weapon', G.myWeapon);
    fighters[0].setWeapon(G.myWeapon);
    sync();
  };
  sync();
}
buildWeaponPicker();

// ---------------- input ----------------
const keys = {};
addEventListener('keydown', (e) => { keys[e.code] = true; if (e.code === 'Space') e.preventDefault(); });
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; G.rmb = false; G.stroke = null; if (G.me) G.me.drawing = false; });
const mouse = { x: innerWidth / 2, y: innerHeight / 2 };
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (G.mode === 'menu') return;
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
  if (G.me && G.me.drawing) playerLoose();
  if (G.stroke) {
    G.stroke.pts.push({ x: e.clientX, y: e.clientY, t: performance.now() });
    finishStroke(G.stroke);
    G.stroke = null;
  }
});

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
function pickPart(x, y) {
  const hits = rayAt(x, y).intersectObjects(G.opp.hitboxes, false);
  for (const h of hits) if (!G.opp.severed[h.object.userData.part]) return { part: h.object.userData.part, point: h.point };
  return null;
}

function strokeToParts(pts) {
  const out = [];
  const segs = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); segs.push(l); total += l; }
  const N = 40;
  for (let k = 0; k <= N; k++) {
    let d = (k / N) * total, i = 0;
    while (i < segs.length - 1 && d > segs[i]) { d -= segs[i]; i++; }
    const f = segs[i] ? d / segs[i] : 0;
    const hit = pickPart(pts[i].x + (pts[i + 1].x - pts[i].x) * f, pts[i].y + (pts[i + 1].y - pts[i].y) * f);
    if (hit && !out.includes(hit.part)) out.push(hit.part);
  }
  return out;
}

function zoneOfHeight(y) { return y > 1.45 ? 'high' : y < 0.75 ? 'low' : 'mid'; }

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
  const parts = strokeToParts(pts);
  let zone;
  if (parts.length) zone = zoneOfPart(parts[0]);
  else {
    const avgY = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    const hi = toScreen(G.opp.pos.clone().setY(1.45)).y, lo = toScreen(G.opp.pos.clone().setY(0.75)).y;
    zone = avgY < hi ? 'high' : avgY > lo ? 'low' : 'mid';
  }
  const atk = makeAttack(me, { dx: (b.x - a.x) / L, dy: -(b.y - a.y) / L, speed, parts, zone });
  me.stamina -= 12 + 22 * speed;
  beginAttack(me, atk);
  send({ type: 'attack', atk });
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
    const d = camera.position.distanceTo(G.opp.pos.clone().setY(1.2));
    target = r.ray.origin.clone().addScaledVector(r.ray.direction, d);
  }
  fireArrow(me, hit ? hit.part : null, target);
}

function fireArrow(f, part, target) {
  const from = f.bowMuzzle();
  const dir = target.clone().sub(from).normalize();
  const a = {
    id: Math.random().toString(36).slice(2, 9), arrow: true,
    from: from.toArray(), target: target.toArray(), dir: dir.toArray(),
    part, zone: part ? zoneOfPart(part) : zoneOfHeight(target.y),
    power: (0.7 + 2.1 * f.draw) * f.damageMult(),
  };
  f.stamina -= 8;
  f.release();
  spawnArrow(f, a);
  send({ type: 'arrow', a });
}

function spawnArrow(shooter, a) {
  const mesh = buildArrow();
  scene.add(mesh);
  const pos = new THREE.Vector3().fromArray(a.from);
  const dir = new THREE.Vector3().fromArray(a.dir);
  const dist = pos.distanceTo(new THREE.Vector3().fromArray(a.target));
  G.arrows.push({ a, shooter, mesh, pos, vel: dir.multiplyScalar(ARROW_SPEED), t: 0, arrive: dist / ARROW_SPEED, resolved: false, stuck: false });
  sfx.twang();
}

function removeArrow(id) {
  const i = G.arrows.findIndex((x) => x.a.id === id);
  if (i >= 0) { scene.remove(G.arrows[i].mesh); G.arrows.splice(i, 1); }
}

function updateArrows(dt) {
  for (const ar of [...G.arrows]) {
    if (ar.stuck) continue;
    ar.t += dt;
    if (ar.resolved) ar.vel.y -= 9 * dt; // drops once past its mark
    ar.pos.addScaledVector(ar.vel, dt);
    ar.mesh.position.copy(ar.pos);
    ar.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), ar.vel.clone().normalize());
    if (!ar.resolved && ar.t >= ar.arrive) {
      ar.resolved = true;
      const defender = other(ar.shooter);
      if (owned(defender) && !G.roundOver) {
        const r = resolveArrow(defender, ar.a);
        applyResult(defender, ar.shooter, ar.a, r);
        send({ type: 'result', atk: ar.a, r });
      }
    }
    if (ar.pos.y <= 0.05) { ar.stuck = true; ar.mesh.position.y = 0.05; }
    if (ar.t > 4 || Math.hypot(ar.pos.x, ar.pos.z) > 40) removeArrow(ar.a.id);
  }
}

// ---------------- combat resolution ----------------
function onImpact(attacker, atk) {
  const defender = other(attacker);
  if (!owned(defender) || G.roundOver) return;
  const r = resolveAttack(defender, attacker, atk);
  applyResult(defender, attacker, atk, r);
  send({ type: 'result', atk, r });
}
fighters.forEach((f) => { f.onImpact = (atk) => onImpact(f, atk); f.onThud = () => sfx.thud(); });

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
  const head = defender.pos.clone().setY(1.9);
  if (atk.arrow && r.type !== 'whiff') removeArrow(atk.id);
  if (r.type === 'whiff') {
    sfx.whiff();
    popAt(head, r.why === 'dodge' ? 'DODGED!' : r.why === 'range' ? 'TOO FAR' : 'MISS', 'blue', 26);
    return;
  }
  if (r.type === 'parry' || r.type === 'deflect') {
    if (r.type === 'parry') attacker.stun(0.75);
    defender.stamina = Math.max(0, defender.stamina - r.cost);
    const p = defender.pos.clone().lerp(attacker.pos, r.type === 'parry' ? 0.3 : 0.12).setY(atk.zone === 'high' ? 1.75 : atk.zone === 'low' ? 0.75 : 1.25);
    effects.spark(p, 30);
    if (attacker.held === 'fists' && r.type === 'parry') sfx.thud(); else sfx.clang();
    G.hitstop = 0.09; G.shake = 0.15;
    popAt(p, r.type === 'parry' ? 'PARRY!' : 'DEFLECT!', 'gold', 40);
    return;
  }
  const dir = atk.arrow
    ? new THREE.Vector3().fromArray(atk.dir)
    : new THREE.Vector3(-atk.dx, atk.dy, 0.4).applyAxisAngle(new THREE.Vector3(0, 1, 0), attacker.yaw).normalize();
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
        const label = h.part === 'torso' && mode === 'sever' ? 'CLEAVED!!' : DOWN_LABEL[mode][h.part];
        popAt(c, label, 'red', 46);
      }
    } else {
      if (mode === 'sever') defender.addWound(h.part, Math.atan2(atk.dy, atk.dx) + Math.PI / 2);
      const w = WORDS[mode];
      popAt(c, h.power > 2.4 ? (mode === 'break' ? 'CRUNCH!' : 'DEEP CUT!') : w[Math.floor(Math.random() * w.length)], h.power > 2.4 ? 'red' : '', 22 + h.power * 6);
    }
  }
  const firstMode = r.hits[0] ? r.hits[0].mode : 'sever';
  if (cutOff) sfx.sever();
  else if (firstMode === 'break') sfx.punch(biggest);
  else sfx.slice(biggest);
  defender.flinch(0.3);
  G.hitstop = 0.05 + Math.min(0.12, biggest * 0.03) + (severedAny ? 0.06 : 0);
  G.shake = 0.12 + biggest * 0.06;
  if (defender.severed.head) killFighter(defender, DEATH[killMode].head);
  else if (defender.hp.torso <= 0) killFighter(defender, defender.severed.torso && !defender.broken.torso && killMode === 'sever' ? 'cleaved in two' : DEATH[killMode].torso);
}

function killFighter(f, cause) {
  if (!f.alive) return;
  f.die(cause);
  G.slowmo = 1.3;
  popAt(f.pos.clone().setY(2.3), '斬', 'red', 90);
}

// ---------------- movement ----------------
function moveFighter(f, dir, dodge, dt) {
  if (!f.alive) { f.vel.multiplyScalar(Math.exp(-8 * dt)); f.pos.addScaledVector(f.vel, dt); return; }
  if (dodge && f.dodgeT <= 0 && f.stamina >= 20 && f.stunT <= 0 && f.action.type !== 'attack') {
    const legs = (f.severed.legR ? 0 : 1) + (f.severed.legL ? 0 : 1);
    if (legs > 0) {
      const toOpp = new THREE.Vector3().subVectors(other(f).pos, f.pos).setY(0).normalize();
      const d = dir.lengthSq() > 0.01 ? dir.clone().normalize() : toOpp.clone().negate();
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
  if (r > ARENA_RADIUS) f.pos.multiplyScalar(ARENA_RADIUS / r);
  f.pos.y = 0;
}

function separate() {
  const a = G.me, b = G.opp;
  const d = new THREE.Vector3(a.pos.x - b.pos.x, 0, a.pos.z - b.pos.z);
  const len = d.length();
  const min = 0.95;
  if (len < min && len > 1e-4) {
    d.multiplyScalar((min - len) / len);
    if (G.mode === 'bot') { a.pos.addScaledVector(d, 0.5); b.pos.addScaledVector(d, -0.5); }
    else a.pos.add(d);
  }
}

function controlLocal(dt) {
  const me = G.me, opp = G.opp;
  const f = new THREE.Vector3(opp.pos.x - me.pos.x, 0, opp.pos.z - me.pos.z).normalize();
  const right = new THREE.Vector3(-f.z, 0, f.x);
  const dir = new THREE.Vector3();
  const frozen = G.roundOver || G.introT > 0;
  if (!frozen) {
    if (keys.KeyW) dir.add(f);
    if (keys.KeyS) dir.sub(f);
    if (keys.KeyD) dir.add(right);
    if (keys.KeyA) dir.sub(right);
  }
  const dodge = !frozen && keys.Space && !G.spaceHeld;
  G.spaceHeld = keys.Space;
  moveFighter(me, dir, dodge, dt);
  const zone = mouse.y < innerHeight / 3 ? 'high' : mouse.y > (innerHeight * 2) / 3 ? 'low' : 'mid';
  me.guard = G.rmb && me.canGuard() && !frozen ? zone : null;
  if (G.pending) {
    G.pending.t -= dt;
    if (me.canAct()) { const p = G.pending; G.pending = null; tryAttack(p.pts, p.speed); }
    else if (G.pending.t <= 0) G.pending = null;
  }
}

function controlBot(dt) {
  const bot = G.opp;
  const frozen = G.roundOver || G.introT > 0;
  const incoming = G.arrows.filter((a) => a.shooter === G.me && !a.resolved);
  const out = frozen ? { move: new THREE.Vector3() } : G.bot.update(dt, bot, G.me, incoming);
  bot.guard = out.guard && bot.canGuard() ? out.guard : null;
  moveFighter(bot, out.move, out.dodge, dt);
  if (out.stroke && bot.canAct() && !bot.isBow()) {
    const atk = makeAttack(bot, out.stroke);
    bot.stamina -= 12 + 22 * atk.speed;
    beginAttack(bot, atk);
  }
  if (out.draw) bot.startDraw();
  if (out.loose && bot.drawing && bot.draw > 0.3) {
    const target = G.me.partCenter(out.loose);
    const err = (1 - G.bot.skill) * 0.6;
    target.add(new THREE.Vector3((Math.random() - 0.5) * err, (Math.random() - 0.5) * err, (Math.random() - 0.5) * err));
    fireArrow(bot, out.loose, target);
  }
}

function bleed(dt) {
  for (const f of [G.me, G.opp]) {
    if (!owned(f) || !f.alive) continue;
    const n = f.severedLimbCount();
    if (!n) continue;
    f.hp.torso -= BLEED_PER_LIMB * n * dt;
    if (f.hp.torso <= 0) {
      f.hp.torso = 0;
      killFighter(f, 'bled out');
      send({ type: 'bleedout' });
    }
  }
}

// ---------------- rounds ----------------
function roundBanner(ms) {
  banner(`ROUND ${G.round}<small>${WEAPONS[G.me.weapon].name} vs ${WEAPONS[G.opp.weapon].name} — 始め!</small>`, ms);
}

function startRound() {
  effects.clear();
  for (const a of G.arrows) scene.remove(a.mesh);
  G.arrows = [];
  const [mySpawn, oppSpawn] = G.slot === 0 ? [SPAWN[0], SPAWN[1]] : [SPAWN[1], SPAWN[0]];
  G.me.reset(mySpawn[0], mySpawn[1]);
  G.opp.reset(oppSpawn[0], oppSpawn[1]);
  G.netTarget.copy(G.opp.pos);
  if (G.bot) G.bot.reset();
  G.roundOver = false;
  G.introT = 1.4;
  G.pending = null;
  roundBanner(1400);
  sfx.gong();
}

function checkRoundEnd(dt) {
  if (!G.roundOver) {
    if (G.me.alive && G.opp.alive) return;
    G.roundOver = true;
    G.roundTimer = 4.5;
    setTimeout(() => {
      const meDead = !G.me.alive, oppDead = !G.opp.alive;
      let html;
      if (meDead && oppDead) html = `相打ち<small>Mutual kill</small>`;
      else if (oppDead) { G.score[0]++; html = `勝利! VICTORY<small>Rival ${G.opp.deathCause}</small>`; sfx.jingle(true); }
      else { G.score[1]++; html = `DEFEAT<small>You were ${G.me.deathCause}</small>`; sfx.jingle(false); }
      banner(html, 3200);
      $('score').textContent = `${G.score[0]} — ${G.score[1]}`;
    }, 350);
    return;
  }
  G.roundTimer -= dt;
  if (G.roundTimer <= 0) { G.round++; startRound(); }
}

// ---------------- networking ----------------
function startGame(mode, slot) {
  G.mode = mode;
  G.slot = slot;
  G.me = fighters[slot];
  G.opp = fighters[1 - slot];
  G.me.setWeapon(G.myWeapon);
  G.opp.setWeapon(mode === 'bot' ? randomWeapon() : 'katana');
  G.bot = mode === 'bot' ? new Bot(0.55) : null;
  G.score = [0, 0]; G.round = 1;
  $('score').textContent = '0 — 0';
  $('nameLocal').textContent = 'YOU';
  $('nameRemote').textContent = mode === 'bot' ? 'RONIN BOT' : 'RIVAL';
  $('nameLocal').style.color = '#' + COLORS[slot].main.toString(16).padStart(6, '0');
  $('nameRemote').style.color = '#' + COLORS[1 - slot].main.toString(16).padStart(6, '0');
  $('menu').classList.add('hidden');
  $('hud').classList.remove('hidden');
  $('hint').innerHTML = G.me.isBow()
    ? 'Hold <b>LMB</b> to draw, release to loose at the cursor · hold <b>RMB</b> to guard · <b>WASD</b> move · <b>Space</b> sidestep'
    : 'Drag with <b>LMB</b> to strike · hold <b>RMB</b> to guard (mouse height = high/mid/low) · <b>WASD</b> move · <b>Space</b> sidestep';
  $('hint').classList.remove('hidden');
  setTimeout(() => $('hint').classList.add('hidden'), 12000);
  if (mode === 'lan') send({ type: 'loadout', weapon: G.myWeapon });
  startRound();
}

function toMenu(msg) {
  G.mode = 'menu';
  if (G.ws) { G.ws.onclose = null; G.ws.close(); G.ws = null; }
  $('menu').classList.remove('hidden');
  $('hud').classList.add('hidden');
  $('hint').classList.add('hidden');
  $('banner').classList.add('hidden');
  $('status').innerHTML = msg || '';
  effects.clear();
  for (const a of G.arrows) scene.remove(a.mesh);
  G.arrows = [];
  fighters[0].setWeapon(G.myWeapon);
  for (let i = 0; i < 2; i++) fighters[i].reset(SPAWN[i][0], SPAWN[i][1]);
}

function connectLan() {
  if (location.protocol === 'file:') {
    $('status').innerHTML = 'Run <code>node server.js</code> and open the address it prints.';
    return;
  }
  if (G.ws) return;
  $('status').textContent = 'Connecting…';
  const ws = new WebSocket(`ws://${location.host}`);
  G.ws = ws;
  ws.onmessage = (ev) => onNet(JSON.parse(ev.data));
  ws.onerror = () => { $('status').textContent = 'Could not reach the duel server.'; };
  ws.onclose = () => { G.ws = null; if (G.mode === 'lan') toMenu('Connection lost.'); };
}

async function showShareAddress() {
  try {
    const info = await (await fetch('/info')).json();
    const addr = info.addresses.map((a) => `<code>http://${a}:${info.port}</code>`).join(' or ');
    $('status').innerHTML = `Waiting for a rival… on the same Wi-Fi they should open ${addr || location.href} and press Duel.`;
  } catch {
    $('status').textContent = 'Waiting for a rival…';
  }
}

function onNet(m) {
  switch (m.type) {
    case 'welcome': showShareAddress(); break;
    case 'full': $('status').textContent = 'Two warriors are already dueling on this server.'; break;
    case 'start': startGame('lan', m.slot); break;
    case 'opponentLeft': toMenu('Your rival left the duel.'); break;
    case 'loadout':
      G.opp.setWeapon(m.weapon);
      if (G.introT > 0) roundBanner(1200);
      break;
    case 'state': {
      G.netTarget.set(m.p[0], 0, m.p[1]);
      G.netVel.set(m.v[0], 0, m.v[1]);
      G.opp.guard = m.g;
      G.opp.stamina = m.st;
      for (const k in m.hp) if (!G.opp.severed[k]) G.opp.hp[k] = m.hp[k];
      if (m.dodge > 0) G.opp.dodgeT = m.dodge;
      if (G.opp.isBow()) { G.opp.drawing = m.dr > 0 && G.opp.action.type !== 'shoot'; G.opp.draw = m.dr; }
      break;
    }
    case 'attack':
      if (G.opp.alive && !G.roundOver) beginAttack(G.opp, m.atk);
      break;
    case 'arrow':
      if (G.opp.alive && !G.roundOver) { G.opp.release(); spawnArrow(G.opp, m.a); }
      break;
    case 'result':
      applyResult(G.opp, G.me, m.atk, m.r);
      break;
    case 'bleedout':
      G.opp.hp.torso = 0;
      killFighter(G.opp, 'bled out');
      break;
  }
}

function netTick(dt) {
  const opp = G.opp;
  G.netTarget.addScaledVector(G.netVel, dt);
  opp.pos.lerp(G.netTarget, 1 - Math.exp(-15 * dt));
  opp.vel.copy(G.netVel);
  G.sendT -= dt;
  if (G.sendT <= 0) {
    G.sendT = 1 / 20;
    const me = G.me;
    const r = (x) => Math.round(x * 1000) / 1000;
    send({ type: 'state', p: [r(me.pos.x), r(me.pos.z)], v: [r(me.vel.x), r(me.vel.z)], g: me.guard, st: Math.round(me.stamina), hp: me.hp, dodge: me.dodgeT, dr: me.drawing ? Math.max(0.01, r(me.draw)) : 0 });
  }
}

$('btnBot').onclick = () => { initAudio(); startGame('bot', 0); };
$('btnLan').onclick = () => { initAudio(); connectLan(); };

// ---------------- camera ----------------
const camPos = new THREE.Vector3(0, 3, 8), camLook = new THREE.Vector3(0, 1, 0);
function updateCamera(dt, t) {
  let pos, look;
  if (G.mode === 'menu') {
    const a = t * 0.15;
    pos = new THREE.Vector3(Math.sin(a) * 6, 2.3, Math.cos(a) * 6);
    look = new THREE.Vector3(0, 1.1, 0);
  } else {
    const me = G.me, opp = G.opp;
    const f = new THREE.Vector3(opp.pos.x - me.pos.x, 0, opp.pos.z - me.pos.z);
    const dist = f.length();
    f.normalize();
    const right = new THREE.Vector3(-f.z, 0, f.x);
    const back = 2.6 + Math.min(1.5, dist * 0.25);
    pos = me.pos.clone().addScaledVector(f, -back).addScaledVector(right, 0.75).setY(me.alive ? 1.95 : 2.6);
    look = me.pos.clone().lerp(opp.pos, dist > 5 ? 0.75 : 0.62).setY(1.15);
  }
  const k = 1 - Math.exp(-8 * dt);
  camPos.lerp(pos, k);
  camLook.lerp(look, k);
  camera.position.copy(camPos);
  if (G.shake > 0) {
    G.shake = Math.max(0, G.shake - dt);
    const s = G.shake * 0.35;
    camera.position.add(new THREE.Vector3((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s));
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
  if (G.mode !== 'menu' && G.me) {
    if (G.me.isBow() && G.me.alive) { // bow reticle with draw meter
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
}

function weaponLabel(f) {
  if (!f.held) return 'Unarmed';
  const w = WEAPONS[f.held].name;
  return f.held !== f.weapon ? `${w} (fallback)` : w;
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

  if (G.mode === 'menu') {
    fighters[0].update(raw, fighters[1]);
    fighters[1].update(raw, fighters[0]);
  } else {
    G.introT = Math.max(0, G.introT - raw);
    controlLocal(dt);
    if (G.mode === 'bot') controlBot(dt);
    else netTick(dt);
    separate();
    G.me.update(dt, G.opp);
    G.opp.update(dt, G.me);
    updateArrows(dt);
    bleed(dt);
    checkRoundEnd(raw);
    hudLocal.update(G.me);
    hudRemote.update(G.opp);
    $('stamLocal').style.width = Math.max(0, G.me.stamina) + '%';
    $('stamRemote').style.width = Math.max(0, G.opp.stamina) + '%';
    $('weapLocal').textContent = weaponLabel(G.me);
    $('weapRemote').textContent = weaponLabel(G.opp);
    const me = G.me;
    let gi = me.guard ? `🛡 GUARD ${me.guard.toUpperCase()}` : '';
    if (me.stunT > 0) gi = '💫 STAGGERED';
    else if (me.severedLimbCount() > 0 && me.alive) gi += (gi ? ' · ' : '') + '🩸 BLEEDING';
    if (me.held && me.held !== me.weapon && me.alive) gi += (gi ? ' · ' : '') + (me.held === 'fists' ? 'DISARMED: fists!' : 'off-hand wakizashi');
    if (!me.held && me.alive) gi = 'NO ARMS. RUN.';
    $('guardInd').textContent = gi;
  }
  effects.update(dt);
  world.petals.update(raw, time);
  updateCamera(raw, time);
  drawInk(raw);
  renderer.render(scene, camera);
}
frame();

window.__G = G; window.__cam = camera; window.__fighters = fighters;
