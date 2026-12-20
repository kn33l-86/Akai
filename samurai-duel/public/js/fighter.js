import * as THREE from 'three';
import { mesh as baseMesh, toon, bake } from './toon.js';
// faceted, flat-shaded parts for a crisper low-poly look
const mesh = (g, c, o = {}) => baseMesh(g, c, { flat: true, ...o });
import { WEAPONS, buildWeaponModel, buildArrow, BOW_TOP, BOW_BOT } from './weapons.js';

// ---------------- rules ----------------
export const PARTS = ['head', 'torso', 'armR', 'armL', 'legR', 'legL'];
export const MAX_HP = { head: 2.5, torso: 6, armR: 3, armL: 3, legR: 3.5, legL: 3.5 };
export const LIMBS = ['armR', 'armL', 'legR', 'legL'];
export const zoneOfPart = (p) => (p === 'head' ? 'high' : p === 'legR' || p === 'legL' ? 'low' : 'mid');
export const BLEED_PER_LIMB = 0.1; // torso hp per second per severed limb
export const ARROW_SPEED = 30;

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - (1 - t) * (1 - t);
const easeIn = (t) => t * t;

const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, 1);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _p = new THREE.Vector3();
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion();
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// Cylinder running from y=0 to y=len, so a limb segment can be placed at its root joint without scaling.
function segGeo(r1, r2, len, seg = 6) {
  const g = new THREE.CylinderGeometry(r2, r1, len, seg);
  g.translate(0, len / 2, 0);
  return g;
}
function placeSegment(m, a, b) {
  _a.subVectors(b, a);
  const len = _a.length();
  m.position.copy(a);
  if (len > 1e-5) m.quaternion.setFromUnitVectors(UP, _a.divideScalar(len));
}
function placeScaled(m, a, b) {
  _a.subVectors(b, a);
  const len = Math.max(_a.length(), 1e-4);
  m.position.copy(a).addScaledVector(_a, 0.5);
  m.scale.set(1, len, 1);
  m.quaternion.setFromUnitVectors(UP, _a.divideScalar(len));
}
function orient(obj, dir, edge) {
  const y = _a.copy(dir).normalize();
  const z = _b.copy(edge).addScaledVector(y, -edge.dot(y));
  if (z.lengthSq() < 1e-5) z.set(0, 0, 1).addScaledVector(y, -y.z);
  z.normalize();
  const x = _c.crossVectors(y, z);
  _m4.makeBasis(x, y, z);
  obj.quaternion.setFromRotationMatrix(_m4);
}

// Analytic two-bone IK: writes joint (elbow/knee) and end effector positions.
function solveIK(root, target, l1, l2, pole, outMid, outEnd) {
  const dir = _d.subVectors(target, root);
  let dist = dir.length();
  dist = clamp(dist, Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3);
  dir.normalize();
  const x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  _p.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (_p.lengthSq() < 1e-6) _p.set(0, 0, 1);
  _p.normalize();
  outMid.copy(root).addScaledVector(dir, x).addScaledVector(_p, h);
  outEnd.copy(root).addScaledVector(dir, dist);
}

// Attack timing depends on stroke speed, weapon and the state of the attacker's arms.
export function makeAttack(fighter, stroke) {
  const s = clamp(stroke.speed);
  const m = fighter.armSpeedMult();
  const W = fighter.heldDef();
  const windup = lerp(0.42, 0.22, s) * m;
  const strike = lerp(0.2, 0.08, s) * m;
  const recover = 0.32 * m;
  let hand = 'R';
  if (W.kind === 'fists') hand = fighter.severed.armR ? 'L' : fighter.severed.armL ? 'R' : (fighter.lastHand = fighter.lastHand === 'R' ? 'L' : 'R');
  return {
    id: Math.random().toString(36).slice(2, 9),
    dx: stroke.dx, dy: stroke.dy, speed: s,
    parts: stroke.parts, zone: stroke.zone,
    power: (0.6 + 3.4 * s) * fighter.damageMult(),
    cut: W.cut, hand,
    windup, strike, recover,
    impact: windup + strike * 0.55,
    total: windup + strike + recover,
    reach: fighter.reach(),
  };
}

function guardCheck(defender, zone, cost) {
  return defender.guard && defender.guard === zone && defender.canGuard() && defender.stamina >= cost;
}

function applyPower(defender, parts, power, mode) {
  const hits = [];
  for (const part of parts) {
    if (defender.severed[part]) continue;
    const before = defender.hp[part];
    const after = before - power;
    const severed = after <= 0;
    hits.push({ part, dmg: Math.min(power, before), hp: Math.max(0, after), severed, power, mode });
    if (!severed || mode !== 'sever' || part === 'head' || part === 'torso') break;
    power = -after * 0.7; // a severing blow carries on into the next part
    if (power < 0.3) break;
  }
  return hits;
}

// Resolve an incoming melee attack. Run only by whoever owns the defender.
export function resolveAttack(defender, attacker, atk) {
  if (!defender.alive) return { type: 'whiff' };
  const dist = Math.hypot(defender.pos.x - attacker.pos.x, defender.pos.z - attacker.pos.z);
  if (dist > atk.reach) return { type: 'whiff', why: 'range' };
  if (defender.dodgeT > 0.05) return { type: 'whiff', why: 'dodge' };
  const cost = 10 + 22 * atk.speed;
  if (guardCheck(defender, atk.zone, cost)) return { type: 'parry', cost };
  if (!atk.parts.length) return { type: 'whiff', why: 'miss' };
  let power = atk.power;
  if (defender.guard && defender.guard !== atk.zone) power *= 1.15; // caught guarding the wrong line
  return { type: 'hit', hits: applyPower(defender, atk.parts, power, atk.cut || 'sever') };
}

// Resolve an arrow when it reaches the spot it was aimed at.
export function resolveArrow(defender, arrow) {
  if (!defender.alive) return { type: 'whiff' };
  if (defender.dodgeT > 0.05) return { type: 'whiff', why: 'dodge' };
  const cost = 8 + arrow.power * 4;
  if (guardCheck(defender, arrow.zone, cost)) return { type: 'deflect', cost };
  if (!arrow.part || defender.severed[arrow.part]) return { type: 'whiff', why: 'miss' };
  const c = defender.partCenter(arrow.part);
  if (Math.hypot(c.x - arrow.target[0], c.z - arrow.target[2]) > 0.5) return { type: 'whiff', why: 'miss' };
  return { type: 'hit', hits: applyPower(defender, [arrow.part], arrow.power, 'pierce') };
}

// ---------------- the samurai ----------------
const SKIN = 0xffd9b8, INK = 0x2b1d1d, WHITE = 0xfff4e6;

export class Fighter {
  constructor(scene, effects, { main = 0xe8304a, accent = 0xffffff, hakama = 0x3a2a4a, style = 'samurai', weapon = 'katana' } = {}) {
    this.scene = scene;
    this.effects = effects;
    this.style = style;
    this.colors = { main, accent, hakama };
    this.weapon = weapon;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.root = new THREE.Group();
    this.root.rotation.order = 'YXZ';
    scene.add(this.root);
    this.parts = {};
    for (const p of PARTS) this.parts[p] = { objs: [] };
    this.hitboxes = [];
    this.hitMat = new THREE.MeshBasicMaterial({ visible: false });

    this.buildTorso();
    this.buildHead();
    this.buildLimbs();
    this.bakeModel();

    // stumps
    this.stumps = {};
    const stumpMat = toon(0xd81e3a);
    const boneMat = toon(0xfff1dc);
    for (const p of PARTS) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(p === 'torso' ? 0.2 : p === 'head' ? 0.075 : 0.085, 10, 8), stumpMat);
      s.scale.y = 0.45; s.visible = false;
      const bone = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.06, 6), boneMat);
      bone.position.y = 0.04; s.add(bone);
      this.root.add(s);
      this.stumps[p] = { mesh: s, bleed: 0 };
    }

    this.wakiModel = buildWeaponModel('waki');
    this.nockArrow = buildArrow();
    this.nockArrow.visible = false;
    this.root.add(this.nockArrow);
    this.trail = new Trail(scene);
    this.stuck = [];
    this.wounds = [];
    this.reset(new THREE.Vector3(), 0);
  }

  // ---------- model ----------
  buildTorso() {
    const { main, accent, hakama } = this.colors;
    const t = this.torso = new THREE.Group();
    t.rotation.order = 'YXZ';
    this.root.add(t);
    const chest = mesh(new THREE.CylinderGeometry(0.33, 0.27, 0.5, 4), main);
    chest.rotation.y = Math.PI / 4; chest.scale.set(1, 1, 0.62); chest.position.y = 0.3;
    const shoulders = mesh(new THREE.CylinderGeometry(0.22, 0.33, 0.08, 4), main);
    shoulders.rotation.y = Math.PI / 4; shoulders.scale.set(1.05, 1, 0.62); shoulders.position.y = 0.58;
    // crossed kimono lapels
    for (const s of [-1, 1]) {
      const lap = mesh(new THREE.BoxGeometry(0.05, 0.36, 0.015), WHITE, { outline: 0.008 });
      lap.position.set(0.04 * s, 0.4, 0.152); lap.rotation.set(-0.15, 0, 0.42 * s);
      t.add(lap);
    }
    const collar = mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.08, 6), WHITE, { outline: 0.01 });
    collar.position.y = 0.58;
    const obi = mesh(new THREE.CylinderGeometry(0.285, 0.285, 0.1, 4), accent === 0xffffff ? 0xffd23f : 0xffffff, { outline: 0.012 });
    obi.rotation.y = Math.PI / 4; obi.scale.z = 0.66; obi.position.y = 0.06;
    const knot = mesh(new THREE.BoxGeometry(0.16, 0.08, 0.05), accent === 0xffffff ? 0xffd23f : 0xffffff, { outline: 0.01 });
    knot.position.set(0, 0.07, -0.15);
    // hakama skirt flaring over the thighs
    const skirt = mesh(new THREE.CylinderGeometry(0.25, 0.4, 0.34, 8), hakama);
    skirt.rotation.y = Math.PI / 8; skirt.scale.z = 0.8; skirt.position.y = -0.15;
    for (const s of [-1, 0, 1]) { // pleats
      const pl = mesh(new THREE.BoxGeometry(0.012, 0.3, 0.02), 0x1e1626, { outline: 0 });
      pl.position.set(0.09 * s, -0.15, 0.255 - Math.abs(s) * 0.025); pl.rotation.x = -0.36;
      t.add(pl);
    }
    t.add(chest, shoulders, collar, obi, knot, skirt);

    if (this.style === 'samurai') {
      const lac = 0x2b2b3a;
      const dou = mesh(new THREE.CylinderGeometry(0.315, 0.29, 0.32, 4), lac);
      dou.rotation.y = Math.PI / 4; dou.scale.z = 0.66; dou.position.y = 0.29;
      t.add(dou);
      for (let i = 0; i < 3; i++) {
        const lace = mesh(new THREE.CylinderGeometry(0.3 + i * 0.006, 0.3 + i * 0.006, 0.022, 4), main, { outline: 0 });
        lace.rotation.y = Math.PI / 4; lace.scale.z = 0.68; lace.position.y = 0.17 + i * 0.1;
        t.add(lace);
      }
      const mon = new THREE.Mesh(new THREE.CircleGeometry(0.045, 16), toon(0xffd23f));
      mon.position.set(0, 0.34, 0.152); t.add(mon);
      for (const s of [-1, 1]) { // sode shoulder plates
        const sode = new THREE.Group();
        const plate = mesh(new THREE.BoxGeometry(0.05, 0.2, 0.2), lac);
        sode.add(plate);
        for (let i = 0; i < 3; i++) {
          const st = mesh(new THREE.BoxGeometry(0.055, 0.015, 0.205), main, { outline: 0 });
          st.position.y = -0.07 + i * 0.07; sode.add(st);
        }
        sode.position.set(0.27 * s, 0.45, 0); sode.rotation.z = 0.35 * s;
        t.add(sode);
      }
      for (const s of [-1, 0, 1]) { // kusazuri tassets
        const k = mesh(new THREE.BoxGeometry(0.13, 0.15, 0.03), lac, { outline: 0.012 });
        k.position.set(0.14 * s, -0.06, 0.2 - Math.abs(s) * 0.05); k.rotation.set(-0.25, -0.5 * s, 0);
        t.add(k);
      }
    } else {
      const sash = mesh(new THREE.TorusGeometry(0.11, 0.035, 4, 6), accent, { outline: 0.01 });
      sash.rotation.x = Math.PI / 2; sash.position.y = 0.58; t.add(sash);
      const patch = mesh(new THREE.BoxGeometry(0.08, 0.08, 0.01), 0xd4b483, { outline: 0.006 });
      patch.position.set(-0.12, 0.2, 0.142); patch.rotation.z = 0.3; t.add(patch);
    }
    this.addHitbox('torso', new THREE.BoxGeometry(0.58, 0.64, 0.44), t, V(0, 0.28, 0));
    this.parts.torso.objs.push(t);
    // sheaths / quiver live on the torso and are toggled by equip()
    this.saya = mesh(new THREE.CylinderGeometry(0.026, 0.022, 0.82, 8), 0x2b1d1d, { outline: 0.01 });
    this.saya.position.set(0.25, 0.0, 0.05); this.saya.rotation.set(1.25, 0, 0.3);
    this.wakiSaya = mesh(new THREE.CylinderGeometry(0.023, 0.02, 0.5, 8), 0x5a1d27, { outline: 0.01 });
    this.wakiSaya.position.set(0.22, 0.06, 0.12); this.wakiSaya.rotation.set(1.35, 0, 0.2);
    this.quiver = new THREE.Group();
    const qv = mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.55, 10), 0x6b3f2e);
    this.quiver.add(qv);
    for (let i = 0; i < 5; i++) {
      const f = mesh(new THREE.BoxGeometry(0.004, 0.1, 0.04), 0xffffff, { outline: 0.004 });
      f.position.set((i % 3 - 1) * 0.025, 0.32, (i < 3 ? 0.01 : -0.02)); f.rotation.y = i;
      this.quiver.add(f);
    }
    this.quiver.position.set(-0.08, 0.38, -0.22); this.quiver.rotation.z = -0.5;
    t.add(this.saya, this.wakiSaya, this.quiver);
  }

  buildHead() {
    const { accent } = this.colors;
    const h = this.head = new THREE.Group();
    h.position.set(0, 0.57, 0.02);
    this.torso.add(h);
    const neck = mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.14, 8), SKIN, { outline: 0 });
    neck.position.y = 0.04;
    const skull = mesh(new THREE.CylinderGeometry(0.18, 0.175, 0.22, 8), SKIN);
    skull.rotation.y = Math.PI / 8; skull.position.y = 0.27;
    const crown = mesh(new THREE.CylinderGeometry(0.12, 0.18, 0.07, 8), SKIN, { outline: 0.02 });
    crown.rotation.y = Math.PI / 8; crown.position.y = 0.415;
    const jaw = mesh(new THREE.CylinderGeometry(0.175, 0.1, 0.12, 8), SKIN);
    jaw.rotation.y = Math.PI / 8; jaw.position.y = 0.1;
    const nose = mesh(new THREE.ConeGeometry(0.022, 0.05, 4), 0xffc9a0, { outline: 0.006 });
    nose.rotation.x = Math.PI / 2; nose.position.set(0, 0.2, 0.18);
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.012, 0.01), toon(0x8a2a2a));
    mouth.position.set(0, 0.125, 0.15); mouth.rotation.x = -0.3;
    h.add(neck, skull, crown, jaw, nose, mouth);
    for (const s of [-1, 1]) {
      const ear = mesh(new THREE.BoxGeometry(0.03, 0.07, 0.05), SKIN, { outline: 0.008 });
      ear.position.set(0.18 * s, 0.22, -0.01); ear.rotation.y = 0.3 * s;
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), toon(INK));
      eye.scale.set(0.8, 1.25, 0.5); eye.position.set(0.068 * s, 0.25, 0.163);
      const shine = new THREE.Mesh(new THREE.SphereGeometry(0.009, 6, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      shine.position.set(0.068 * s + 0.008, 0.265, 0.178);
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.016, 0.012), toon(INK));
      brow.position.set(0.07 * s, 0.305, 0.165); brow.rotation.set(-0.2, 0, -0.38 * s);
      const blush = new THREE.Mesh(new THREE.CircleGeometry(0.03, 12), new THREE.MeshBasicMaterial({ color: 0xff9fb3, transparent: true, opacity: 0.75 }));
      blush.position.set(0.11 * s, 0.19, 0.142); blush.rotation.y = 0.75 * s;
      const burn = mesh(new THREE.BoxGeometry(0.025, 0.09, 0.05), INK, { outline: 0 });
      burn.position.set(0.17 * s, 0.27, 0.04);
      h.add(ear, eye, shine, brow, blush, burn);
    }
    // hair: back and sides, shaved pate, folded topknot
    const hair = new THREE.Group();
    const back = mesh(new THREE.BoxGeometry(0.36, 0.26, 0.1), INK, { outline: 0 });
    back.position.set(0, 0.27, -0.14);
    const top = mesh(new THREE.CylinderGeometry(0.13, 0.19, 0.08, 8, 1, false, Math.PI * 0.55, Math.PI * 0.9), INK, { outline: 0 });
    top.material = toon(INK, { flatShading: true, side: THREE.DoubleSide }); top.position.y = 0.42;
    const fringe = mesh(new THREE.BoxGeometry(0.38, 0.05, 0.3), INK, { outline: 0 });
    fringe.position.set(0, 0.385, -0.03);
    hair.add(back, top, fringe);
    const knot = mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.16, 8), INK, { outline: 0.01 });
    knot.position.set(0, 0.47, -0.01); knot.rotation.x = 1.35;
    const tie = mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.03, 8), WHITE, { outline: 0 });
    tie.position.set(0, 0.47, -0.07); tie.rotation.x = 1.35;
    h.add(hair, knot, tie);
    if (this.style === 'samurai') {
      const band = mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.05, 8), accent, { outline: 0.008 });
      band.position.y = 0.36; band.rotation.x = -0.1;
      const tails = mesh(new THREE.BoxGeometry(0.05, 0.22, 0.01), accent, { outline: 0.006 });
      tails.position.set(0.05, 0.27, -0.2); tails.rotation.set(0.35, 0, 0.35);
      const tails2 = tails.clone(); tails2.position.x = -0.02; tails2.rotation.z = -0.15;
      h.add(band, tails, tails2);
    } else {
      const kasa = mesh(new THREE.ConeGeometry(0.46, 0.2, 10), 0xd9b66f, { outline: 0.014 });
      kasa.position.y = 0.53; kasa.rotation.x = -0.1;
      const rim = mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.015, 20), 0xc49a52, { outline: 0 });
      rim.position.y = 0.43; rim.rotation.x = -0.1;
      const knob = mesh(new THREE.SphereGeometry(0.035, 8, 6), 0xc49a52, { outline: 0.008 });
      knob.position.set(0, 0.635, -0.01);
      const stache = mesh(new THREE.BoxGeometry(0.09, 0.02, 0.02), INK, { outline: 0 });
      stache.position.set(0, 0.155, 0.16);
      h.add(kasa, rim, knob, stache);
    }
    this.addHitbox('head', new THREE.SphereGeometry(0.25, 10, 8), h, V(0, 0.23, 0));
    this.parts.head.objs.push(h);
  }

  // merge rigid pieces so each body part is one draw call (+ outline)
  bakeModel() {
    const keep = new Set([this.head, this.saya, this.wakiSaya, this.quiver]);
    bake(this.torso, { skip: (o) => keep.has(o) });
    bake(this.head);
    bake(this.quiver);
    for (const L of Object.values(this.limbs)) {
      bake(L.upper.m, { includeRoot: true });
      bake(L.fore.m, { includeRoot: true });
      bake(L.hand);
    }
  }

  buildHand(side) {
    const g = new THREE.Group();
    const s = side === 'R' ? -1 : 1;
    const palm = mesh(new THREE.BoxGeometry(0.075, 0.075, 0.04), SKIN, { outline: 0.01 });
    palm.position.y = 0.035;
    const fingers = mesh(new THREE.BoxGeometry(0.076, 0.045, 0.06), SKIN, { outline: 0.01 });
    fingers.position.set(0, 0.08, 0.012);
    const thumb = mesh(new THREE.BoxGeometry(0.025, 0.055, 0.028), SKIN, { outline: 0.008 });
    thumb.position.set(-0.04 * s, 0.045, 0.025); thumb.rotation.z = 0.4 * s;
    g.add(palm, fingers, thumb);
    if (this.style === 'samurai') {
      const kote = mesh(new THREE.BoxGeometry(0.08, 0.02, 0.05), 0x2b2b3a, { outline: 0.006 });
      kote.position.set(0, 0.03, -0.018); g.add(kote);
    }
    return g;
  }

  buildLimbs() {
    const { main, hakama } = this.colors;
    this.limbs = {};
    const seg = (part, r1, r2, len, color, hitR) => {
      const m = mesh(segGeo(r1, r2, len), color);
      this.root.add(m);
      this.parts[part].objs.push(m);
      const hb = new THREE.Mesh(segGeo(hitR, hitR, len, 6), this.hitMat);
      hb.userData.part = part;
      this.root.add(hb);
      this.hitboxes.push(hb);
      return { m, hb };
    };
    for (const side of ['R', 'L']) {
      const arm = 'arm' + side, leg = 'leg' + side;
      const upper = seg(arm, 0.075, 0.1, 0.3, main, 0.12);
      const fore = seg(arm, 0.055, 0.048, 0.29, SKIN, 0.11);
      // sleeve cuff and armour bracer
      const cuff = mesh(segGeo(0.105, 0.11, 0.05), main, { outline: 0.012 });
      cuff.position.y = 0.26; upper.m.add(cuff);
      if (this.style === 'samurai') {
        const kote = mesh(segGeo(0.062, 0.056, 0.16), 0x2b2b3a, { outline: 0.01 });
        kote.position.y = 0.1; fore.m.add(kote);
      } else {
        const wrap = mesh(segGeo(0.06, 0.055, 0.1), WHITE, { outline: 0.008 });
        wrap.position.y = 0.17; fore.m.add(wrap);
      }
      const hand = this.buildHand(side);
      this.root.add(hand); this.parts[arm].objs.push(hand);

      const thigh = seg(leg, 0.13, 0.12, 0.43, hakama, 0.15);
      const shin = seg(leg, 0.13, 0.19, 0.4, hakama, 0.15);
      const ankle = mesh(segGeo(0.05, 0.05, 0.08), WHITE, { outline: 0.008 });
      ankle.position.y = 0.38; shin.m.add(ankle);
      const foot = new THREE.Group();
      const tabi = mesh(new THREE.BoxGeometry(0.09, 0.07, 0.2), WHITE, { outline: 0.012 });
      tabi.position.set(0, 0.045, 0.03);
      const sole = mesh(new THREE.BoxGeometry(0.1, 0.02, 0.24), 0xc49a52, { outline: 0.008 });
      sole.position.set(0, 0.01, 0.03);
      const strap = mesh(new THREE.BoxGeometry(0.095, 0.012, 0.03), 0x8a5a2a, { outline: 0 });
      strap.position.set(0, 0.07, 0.07); strap.rotation.x = 0.5;
      foot.add(tabi, sole, strap);
      this.root.add(foot); this.parts[leg].objs.push(foot);
      this.limbs[arm] = { upper, fore, hand, l1: 0.3, l2: 0.29, mid: V(0, 0, 0), end: V(0, 0, 0) };
      this.limbs[leg] = { upper: thigh, fore: shin, hand: foot, l1: 0.43, l2: 0.45, mid: V(0, 0, 0), end: V(0, 0, 0) };
    }
  }

  // floating name tag (used in war mode)
  setNameTag(text, color) {
    if (this.tag) { this.root.remove(this.tag); this.tag.material.map.dispose(); this.tag.material.dispose(); this.tag = null; }
    if (!text) return;
    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const g = c.getContext('2d');
    g.font = 'bold 34px Trebuchet MS, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 7; g.strokeStyle = '#2b1d1d'; g.strokeText(text, 128, 34);
    g.fillStyle = color; g.fillText(text, 128, 34);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    this.tag.scale.set(1.1, 0.275, 1);
    this.tag.position.y = 2.25;
    this.tag.renderOrder = 10;
    this.root.add(this.tag);
  }

  dispose() {
    this.setNameTag(null);
    this.scene.remove(this.root);
    this.scene.remove(this.trail.mesh);
  }

  addHitbox(part, geo, parent, offset) {
    const hb = new THREE.Mesh(geo, this.hitMat);
    hb.position.copy(offset);
    hb.userData.part = part;
    parent.add(hb);
    this.hitboxes.push(hb);
  }

  setWeapon(id) {
    if (!WEAPONS[id] || id === 'waki') id = 'katana';
    this.weapon = id;
    this.equip();
  }

  equip() {
    if (this.mainModelFor !== this.weapon) {
      if (this.mainModel && this.mainModel.parent) this.mainModel.parent.remove(this.mainModel);
      this.mainModel = buildWeaponModel(this.weapon);
      this.mainModelFor = this.weapon;
    }
    if (this.mainModel) { this.root.add(this.mainModel); this.mainModel.visible = true; }
    this.held = this.weapon;
    this.heldModel = this.mainModel;
    const W = WEAPONS[this.weapon];
    this.saya.visible = this.weapon === 'katana';
    this.quiver.visible = this.weapon === 'yumi';
    // everyone but the brawler carries a wakizashi
    this.hasWaki = this.weapon !== 'fists';
    this.torso.add(this.wakiModel);
    this.wakiModel.position.set(0.22, 0.06, 0.12);
    this.wakiModel.rotation.set(-1.79, 0, -0.2);
    this.wakiModel.visible = this.hasWaki;
    this.wakiSaya.visible = false;
    this.trail.color = W.kind === 'fists' ? 0xffe9a8 : 0xffffff;
  }

  reset(pos, yaw) {
    this.pos.copy(pos);
    this.yaw = yaw;
    this.hp = { ...MAX_HP };
    this.severed = {};
    this.broken = {};
    this.alive = true;
    this.deathCause = null;
    this.action = { type: 'idle', t: 0 };
    this.guard = null;
    this.stamina = 100;
    this.vel.set(0, 0, 0);
    this.dodgeT = 0; this.flinchT = 0; this.stunT = 0;
    this.deathT = 0; this.walkPhase = 0; this.thudded = false;
    this.drawing = false; this.draw = 0;
    this.pose = {
      grip: V(-0.02, -0.12, 0.34), blade: V(0, 0.55, 1).normalize(), edge: V(0, -1, 0.55).normalize(),
      handR: V(-0.13, 0.1, 0.28), handL: V(0.13, 0.12, 0.22), bowTilt: V(0.4, 0, -0.3),
      twist: 0, lean: 0, crouch: 0, headTilt: 0,
    };
    for (const p of PARTS) for (const o of this.parts[p].objs) o.visible = true;
    for (const s of Object.values(this.stumps)) { s.mesh.visible = false; s.bleed = 0; }
    this.root.rotation.set(0, yaw, 0);
    this.clearWounds();
    this.trail.clear();
    this.equip();
  }

  // ---------- capability queries ----------
  heldDef() { return this.held ? WEAPONS[this.held] : null; }
  hasArm() { return !this.severed.armR || !this.severed.armL; }
  bothArms() { return !this.severed.armR && !this.severed.armL; }
  canGuard() { return this.alive && !!this.held && this.stunT <= 0 && this.action.type !== 'attack' && !this.drawing; }
  canAct() {
    if (!this.alive || !this.held || this.stunT > 0 || this.flinchT > 0) return false;
    if (this.action.type === 'attack' || this.action.type === 'shoot') return false;
    return true;
  }
  isBow() { return this.held === 'yumi'; }
  frac(p) { return this.hp[p] / MAX_HP[p]; }
  oneHanded() { const W = this.heldDef(); return W && W.twoHanded && !this.bothArms(); }
  mainArm() { return this.severed.armR ? 'armL' : 'armR'; }
  armSpeedMult() {
    const W = this.heldDef();
    let m = (W ? W.dur : 1) * (1 + 0.35 * (1 - this.frac(this.mainArm())));
    if (this.oneHanded()) m *= 1.25;
    if (this.severed.armR && W && W.kind === 'blade') m *= 1.1; // off hand
    return m;
  }
  damageMult() {
    const W = this.heldDef();
    let m = W ? W.dmg : 0;
    if (this.oneHanded()) m *= 0.8;
    return m;
  }
  reach() { const W = this.heldDef(); return W ? W.reach : 0; }
  moveMult() {
    const legs = (this.severed.legR ? 0 : 1) + (this.severed.legL ? 0 : 1);
    let m = legs === 2 ? 1 : legs === 1 ? 0.35 : 0.16;
    for (const l of ['legR', 'legL']) if (!this.severed[l]) m *= 0.65 + 0.35 * this.frac(l);
    if (this.guard) m *= 0.55;
    if (this.drawing) m *= 0.45;
    if (this.action.type === 'attack') m *= 0.3;
    if (this.stunT > 0) m *= 0.2;
    return m;
  }
  severedLimbCount() { return LIMBS.filter((l) => this.severed[l] && !this.broken[l]).length; }

  // ---------- actions ----------
  startAttack(atk) {
    this.action = { type: 'attack', atk, t: 0 };
    this.guard = null;
    this.trail.clear();
  }
  startDraw() { if (this.isBow() && this.bothArms() && this.canAct()) { this.drawing = true; this.guard = null; } }
  release() {
    this.drawing = false;
    this.action = { type: 'shoot', t: 0, total: 0.35 };
    this.draw = 0;
  }
  cancelAttack() {
    if (this.action.type === 'attack') this.action = { type: 'idle', t: 0 };
    this.drawing = false;
  }
  flinch(d = 0.28) {
    if (this.action.type === 'attack' && this.action.t < this.action.atk.impact) this.cancelAttack();
    this.drawing = false;
    this.flinchT = Math.max(this.flinchT, d);
  }
  stun(d = 0.75) {
    this.cancelAttack();
    this.stunT = d;
    this.guard = null;
  }

  partCenter(part, out = new THREE.Vector3()) {
    const hb = this.hitboxes.find((h) => h.userData.part === part);
    if (!hb) return out.copy(this.pos).setY(1.2);
    this.root.updateMatrixWorld(true);
    if (hb.geometry.type === 'CylinderGeometry') return out.set(0, hb.geometry.parameters.height / 2, 0).applyMatrix4(hb.matrixWorld);
    return hb.getWorldPosition(out);
  }

  // Disables a part. 'sever' cuts it off as a flying gib; 'break'/'pierce' leave it hanging uselessly.
  disable(part, mode, dirWorld, power) {
    if (this.severed[part]) return;
    const holder = this.severed.armR ? 'L' : 'R';
    this.severed[part] = true;
    if (mode !== 'sever') this.broken[part] = mode;
    this.root.updateMatrixWorld(true);
    const W = this.heldDef();
    const side = part === 'armR' ? 'R' : part === 'armL' ? 'L' : null;
    let drop = null, withArm = false;
    if (side && W && this.heldModel) {
      if (W.kind === 'bow') { drop = this.heldModel; withArm = side === 'L' && mode === 'sever'; }
      else if (W.kind === 'blade' && side === holder) { drop = this.heldModel; withArm = mode === 'sever'; }
    }
    if (part === 'torso' && mode === 'sever' && this.heldModel && this.heldModel.visible) { drop = this.heldModel; withArm = true; }

    const vel = dirWorld.clone().multiplyScalar(1.5 + power * 1.2).add(V(0, 2.5 + power * 0.8, 0));
    if (part === 'head') vel.y += 2.5;
    if (mode === 'sever') {
      const objs = this.parts[part].objs.filter((o) => o.visible);
      if (withArm && drop) objs.push(drop);
      if (part === 'torso') {
        for (const a of ['armR', 'armL']) if (!this.severed[a] || this.broken[a]) objs.push(...this.parts[a].objs);
        if (this.heldModel && this.heldModel.visible && !objs.includes(this.heldModel)) objs.push(this.heldModel);
      }
      this.effects.spawnGib(objs, vel, part === 'torso' ? 0.6 : 1);
      for (const o of objs) o.visible = false;
      const st = this.stumps[part];
      st.mesh.visible = true; st.bleed = 1;
      if (part === 'torso') { this.severed.armR = this.severed.armL = true; delete this.broken.armR; delete this.broken.armL; }
    }
    if (drop && !withArm) { // weapon slips from a crippled hand
      this.effects.spawnGib([drop], V(dirWorld.x, 1.5, dirWorld.z), 0.4);
      drop.visible = false;
    }
    if (drop) {
      this.heldModel = null;
      if (!this.hasArm()) this.held = null;
      else if (this.hasWaki && this.held !== 'waki') {
        this.held = 'waki'; this.heldModel = this.wakiModel;
        this.root.add(this.wakiModel); this.wakiModel.visible = true;
        this.wakiSaya.visible = true;
      } else this.held = 'fists';
    }
    if (!this.hasArm()) { this.held = null; this.heldModel = null; }
    if (this.isBow() && !this.bothArms()) this.drawing = false;
    if (!this.held) this.guard = null;
  }

  die(cause) {
    if (!this.alive) return;
    this.alive = false;
    this.deathCause = cause;
    this.deathT = 0;
    this.guard = null;
    this.drawing = false;
    this.cancelAttack();
  }

  hostFor(part) {
    if (part === 'torso') return { obj: this.torso, center: V(0, 0.3, 0), r: 0.2 };
    if (part === 'head') return { obj: this.head, center: V(0, 0.23, 0), r: 0.18 };
    const L = this.limbs[part];
    const up = Math.random() < 0.5;
    const len = up ? L.l1 : L.l2;
    return { obj: up ? L.upper.m : L.fore.m, center: V(0, len * (0.3 + Math.random() * 0.5), 0), r: part.startsWith('leg') ? 0.15 : 0.07 };
  }

  // ---------- wounds and stuck arrows ----------
  addWound(part, angle) {
    const w = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.13, 0.012), toon(0xc4122e));
    const a = (Math.random() - 0.5) * 2.0;
    const host = this.hostFor(part);
    const r = host.r + 0.005;
    w.position.set(host.center.x + Math.sin(a) * r, host.center.y + (part === 'torso' ? (Math.random() - 0.5) * 0.35 : 0), host.center.z + Math.cos(a) * r);
    w.rotation.set(0, a, angle);
    if (part === 'head') w.scale.setScalar(0.8);
    host.obj.add(w);
    this.wounds.push(w);
  }
  stickArrow(part, dirWorld) {
    const host = this.hostFor(part);
    host.obj.updateWorldMatrix(true, false);
    host.obj.getWorldQuaternion(_q).invert();
    const ld = dirWorld.clone().applyQuaternion(_q).normalize();
    const a = buildArrow();
    a.position.copy(host.center).addScaledVector(ld, -host.r + 0.07)
      .add(V((Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.08, 0));
    a.quaternion.setFromUnitVectors(UP, ld);
    host.obj.add(a);
    this.wounds.push(a);
  }
  clearWounds() {
    for (const w of this.wounds) w.parent && w.parent.remove(w);
    this.wounds = [];
  }

  // ---------- per-frame ----------
  update(dt, opponent) {
    this.dodgeT = Math.max(0, this.dodgeT - dt);
    this.flinchT = Math.max(0, this.flinchT - dt);
    this.stunT = Math.max(0, this.stunT - dt);
    if (this.alive) {
      const regen = this.guard ? 8 : this.action.type === 'attack' || this.drawing ? 0 : 22;
      this.stamina = Math.min(100, this.stamina + regen * dt);
    }
    if (this.drawing) {
      if (!this.isBow() || !this.bothArms() || this.stunT > 0 || !this.alive) this.drawing = false;
      else this.draw = Math.min(1, this.draw + dt / (0.85 * this.armSpeedMult()));
    } else this.draw = Math.max(0, this.draw - dt * 4);

    if (this.alive && opponent) {
      const dx = opponent.pos.x - this.pos.x, dz = opponent.pos.z - this.pos.z;
      let diff = Math.atan2(dx, dz) - this.yaw;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.yaw += diff * Math.min(1, dt * 12);
    }

    if (this.action.type === 'attack') {
      const a = this.action;
      const prev = a.t;
      a.t += dt;
      if (prev < a.atk.impact && a.t >= a.atk.impact && this.onImpact) this.onImpact(a.atk);
      if (a.t >= a.atk.total) this.action = { type: 'idle', t: 0 };
    } else if (this.action.type === 'shoot') {
      this.action.t += dt;
      if (this.action.t >= this.action.total) this.action = { type: 'idle', t: 0 };
    }

    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw;
    this.updatePose(dt);
    this.updateRig(dt);
    this.updateBleeding(dt);
    this.updateDeath(dt);

    // weapon trail
    if (this.action.type === 'attack') {
      const a = this.action;
      const inStrike = a.t > a.atk.windup * 0.85 && a.t < a.atk.windup + a.atk.strike + 0.05;
      if (inStrike) {
        this.root.updateMatrixWorld(true);
        if (this.heldModel && this.heldModel.userData.trail) {
          const [b, t] = this.heldModel.userData.trail;
          this.trail.push(V(0, b, 0).applyMatrix4(this.heldModel.matrixWorld), V(0, t, 0).applyMatrix4(this.heldModel.matrixWorld));
        } else if (this.held === 'fists') {
          const hand = this.limbs[a.atk.hand === 'L' ? 'armL' : 'armR'].hand;
          const p = hand.getWorldPosition(V(0, 0, 0));
          this.trail.push(p.clone().add(V(0, -0.05, 0)), p.clone().add(V(0, 0.05, 0)));
        }
      }
    }
    this.trail.update(dt);
  }

  targetPose() {
    const W = this.heldDef();
    const kind = W ? W.kind : 'none';
    const P = {
      grip: V(-0.02, -0.12, 0.34), blade: V(0, 0.55, 1), edge: V(0, -1, 0.55),
      handR: V(-0.13, 0.1, 0.28), handL: V(0.13, 0.12, 0.22), bowTilt: V(0.4, 0, -0.3),
      twist: 0, lean: 0, crouch: 0, headTilt: 0, rate: 14,
    };
    if (!this.alive) {
      P.grip.set(-0.05, -0.3, 0.25); P.blade.set(0, -0.6, 1); P.rate = 4;
      P.handR.set(-0.2, -0.35, 0.15); P.handL.set(0.2, -0.35, 0.15);
      P.headTilt = this.broken.head ? 0.9 : 0.3;
      return P;
    }
    if (kind === 'blade') {
      if (this.action.type === 'attack') return this.attackPose(this.action.atk, this.action.t, P);
      P.grip.fromArray(W.idle.grip); P.blade.fromArray(W.idle.blade);
      P.edge.set(0, -1, 0.5);
      if (this.held === 'kama') P.edge.set(0, -0.3, 1);
      if (this.stunT > 0) { P.grip.set(-0.1, 0.38, -0.05); P.blade.set(0.2, 0.6, -1); P.lean = -0.3; P.rate = 18; }
      else switch (this.guard) {
        case 'high': P.grip.set(-0.04, 0.36, 0.22); P.blade.set(1, 0.14, 0.2); P.edge.set(0, 1, 0); P.rate = 22; break;
        case 'mid': P.grip.set(-0.12, -0.04, 0.32); P.blade.set(0.12, 1, 0.22); P.edge.set(0, 0, 1); P.rate = 22; break;
        case 'low': P.grip.set(-0.14, -0.3, 0.3); P.blade.set(0.25, -1, 0.5); P.edge.set(0, 0, 1); P.crouch = 0.1; P.rate = 22; break;
      }
    } else if (kind === 'fists') {
      if (this.action.type === 'attack') return this.punchPose(this.action.atk, this.action.t, P);
      if (this.stunT > 0) { P.handR.set(-0.3, 0.15, 0.0); P.handL.set(0.3, 0.15, 0.0); P.lean = -0.3; }
      else switch (this.guard) {
        case 'high': P.handR.set(-0.08, 0.36, 0.2); P.handL.set(0.08, 0.36, 0.2); P.rate = 24; break;
        case 'mid': P.handR.set(-0.05, 0.08, 0.3); P.handL.set(0.06, 0.13, 0.28); P.rate = 24; break;
        case 'low': P.handR.set(-0.14, -0.24, 0.3); P.handL.set(0.14, -0.24, 0.3); P.crouch = 0.1; P.rate = 24; break;
        default: { const b = Math.sin(performance.now() / 180) * 0.015; P.handR.y += b; P.handL.y -= b; }
      }
    } else if (kind === 'bow') {
      if (this.guard) {
        const z = this.guard;
        P.handL.set(0.04, z === 'high' ? 0.38 : z === 'mid' ? 0.06 : -0.24, 0.38);
        P.bowTilt.set(0, 0, z === 'high' ? 1.45 : z === 'mid' ? 0 : 0.9);
        P.handR.copy(P.handL).add(V(-0.12, -0.04, -0.04));
        P.rate = 22;
      } else if (this.drawing || this.action.type === 'shoot') {
        P.handL.set(0.07, 0.1, 0.5);
        P.bowTilt.set(0, 0, -0.12);
        const d = this.action.type === 'shoot' ? 1.15 : easeOut(this.draw);
        P.handR.set(lerp(0.0, -0.12, d), lerp(0.1, 0.2, d), lerp(0.4, -0.04, d));
        P.twist = -0.1 * d; P.rate = this.action.type === 'shoot' ? 30 : 16;
      } else {
        P.handL.set(0.13, -0.2, 0.3); P.handR.set(-0.12, -0.15, 0.18); P.bowTilt.set(0.5, 0, -0.35);
      }
      if (this.stunT > 0) { P.handL.set(0.25, 0.25, 0.05); P.lean = -0.3; }
    }
    if (this.flinchT > 0) P.lean = -0.35;
    return P;
  }

  attackPose(atk, t, P) {
    P.rate = 30;
    const d = _c.set(-atk.dx, atk.dy, 0);
    if (d.lengthSq() < 1e-4) d.set(0, -1, 0);
    d.normalize();
    let alpha, lift = 0;
    if (t < atk.windup) {
      const k = easeOut(t / atk.windup);
      alpha = lerp(-0.3, -1.95, k); lift = 0.3 * k; P.rate = 18;
    } else if (t < atk.windup + atk.strike) {
      const k = (t - atk.windup) / atk.strike;
      alpha = lerp(-1.95, 1.25, easeIn(k)); lift = 0.3 * (1 - k); P.rate = 60;
      P.lean = 0.25 * Math.sin(k * Math.PI);
      if (atk.zone === 'low') P.crouch = 0.15 * k;
    } else {
      alpha = 1.25; P.rate = 10; P.lean = 0.1;
      if (atk.zone === 'low') P.crouch = 0.15;
    }
    P.blade.copy(FWD).multiplyScalar(Math.cos(alpha)).addScaledVector(d, Math.sin(alpha)).addScaledVector(UP, lift).normalize();
    P.edge.copy(FWD).multiplyScalar(-Math.sin(alpha)).addScaledVector(d, Math.cos(alpha));
    P.grip.copy(P.blade).multiplyScalar(0.36).add(_b.set(-0.02, -0.04, 0.06));
    P.twist = d.x * Math.sin(alpha) * 0.5;
    return P;
  }

  punchPose(atk, t, P) {
    const s = atk.hand === 'L' ? 1 : -1;
    const ty = atk.zone === 'high' ? 0.3 : atk.zone === 'low' ? -0.3 : 0.05;
    const hand = atk.hand === 'L' ? P.handL : P.handR;
    if (t < atk.windup) {
      const k = easeOut(t / atk.windup);
      hand.set(lerp(hand.x, s * 0.2, k), lerp(hand.y, ty * 0.4 + 0.05, k), lerp(hand.z, 0.02, k));
      P.twist = s * 0.25 * k; P.rate = 18; // coil the punching shoulder back
    } else if (t < atk.windup + atk.strike) {
      const k = (t - atk.windup) / atk.strike;
      hand.set(s * lerp(0.2, 0.02, k), lerp(ty * 0.4 + 0.05, ty, k), lerp(0.02, 0.62, easeOut(k)));
      P.twist = -s * lerp(-0.25, 0.4, k); P.lean = 0.2; P.rate = 60;
      if (atk.zone === 'low') P.crouch = 0.15 * k;
    } else {
      hand.set(s * 0.02, ty, 0.6); P.twist = -s * 0.4; P.lean = 0.12; P.rate = 10;
    }
    return P;
  }

  updatePose(dt) {
    const T = this.targetPose();
    const k = 1 - Math.exp(-T.rate * dt);
    const p = this.pose;
    p.grip.lerp(T.grip, k);
    p.blade.lerp(T.blade.normalize(), k).normalize();
    p.edge.lerp(T.edge.normalize(), k).normalize();
    p.handR.lerp(T.handR, k);
    p.handL.lerp(T.handL, k);
    p.bowTilt.lerp(T.bowTilt, k);
    p.twist = lerp(p.twist, T.twist, k);
    p.lean = lerp(p.lean, T.lean, k);
    p.crouch = lerp(p.crouch, T.crouch, k);
    p.headTilt = lerp(p.headTilt, T.headTilt, k);
  }

  updateRig(dt) {
    const sev = this.severed, brk = this.broken;
    const legs = (sev.legR ? 0 : 1) + (sev.legL ? 0 : 1);
    const lv = _a.copy(this.vel).applyAxisAngle(UP, -this.yaw);
    lv.y = 0;
    const speed = lv.length();
    this.walkPhase += dt * Math.min(speed, 6) * 5.5;
    const sf = Math.min(1, speed / 2.5);
    const baseHip = legs === 2 ? 0.9 : legs === 1 ? 0.52 : 0.26;
    const bob = legs === 2 ? -Math.abs(Math.sin(this.walkPhase)) * 0.04 * sf : Math.abs(Math.sin(this.walkPhase)) * 0.05 * sf;
    const hipY = baseHip + bob - this.pose.crouch;
    const moveDir = speed > 0.05 ? _b.copy(lv).normalize().clone() : V(0, 0, 0);
    this.torso.position.set(0, hipY, 0);
    this.torso.rotation.set(this.pose.lean + (legs < 2 ? 0.15 : 0.05), this.pose.twist, legs === 1 ? (sev.legR ? -0.12 : 0.12) : 0);
    this.torso.updateMatrix();
    const t = performance.now() / 1000;
    this.head.rotation.set(Math.sin(t * 2) * 0.03 - this.pose.lean * 0.5 + this.pose.headTilt, 0, this.broken.head ? 0.4 : 0);

    // --- legs ---
    for (const side of ['R', 'L']) {
      const leg = 'leg' + side;
      const L = this.limbs[leg];
      const sx = side === 'R' ? -1 : 1;
      if (sev[leg] && !brk[leg]) { this.hideLimb(L); this.placeStump(leg, V(sx * 0.12, hipY - 0.02, 0)); continue; }
      const hip = V(sx * 0.12, -0.02, 0).applyMatrix4(this.torso.matrix);
      const ph = this.walkPhase + (side === 'R' ? 0 : Math.PI);
      const foot = V(sx * 0.15, 0.0, side === 'R' ? 0.14 : -0.12);
      if (brk[leg]) foot.set(sx * 0.32, 0, -0.3); // crippled leg drags behind
      else if (legs === 1) foot.set(sx * 0.18, 0, 0.32);
      else if (legs === 0) foot.set(sx * 0.3, 0, 0.35);
      else {
        foot.addScaledVector(moveDir, Math.sin(ph) * 0.2 * sf);
        foot.y += Math.max(0, Math.cos(ph)) * 0.12 * sf;
      }
      solveIK(hip, foot, L.l1, L.l2, V(sx * 0.15, 0, 1), L.mid, L.end);
      this.placeLimb(L, hip);
      L.hand.position.copy(L.end).setY(Math.max(0, L.end.y - 0.04));
      L.hand.rotation.set(0, brk[leg] ? sx * 0.8 : sx * -0.15, brk[leg] ? sx * 1.2 : 0);
    }

    // --- arms & weapon ---
    const chest = V(0, 0.38, 0.05).applyMatrix4(this.torso.matrix);
    const shR = V(-0.23, 0.47, 0).applyMatrix4(this.torso.matrix);
    const shL = V(0.23, 0.47, 0).applyMatrix4(this.torso.matrix);
    const armR = !sev.armR, armL = !sev.armL;
    const W = this.heldDef();
    const targets = { R: null, L: null };
    let place = null;
    if (W && W.kind === 'blade' && this.heldModel) {
      const grip = chest.clone().add(this.pose.grip);
      const blade = this.pose.blade;
      const two = armR && armL;
      const off = { R: two ? W.hands[0] : 0, L: two ? W.hands[1] : 0 };
      for (let i = 0; i < 3; i++) {
        for (const [ok, sh, o] of [[armR, shR, off.R], [armL, shL, off.L]]) {
          if (!ok) continue;
          const v = _a.copy(grip).addScaledVector(blade, o).sub(sh);
          const len = v.length();
          if (len > 0.57) grip.addScaledVector(v.normalize(), -(len - 0.57));
        }
      }
      if (armR) targets.R = grip.clone().addScaledVector(blade, off.R);
      if (armL) targets.L = grip.clone().addScaledVector(blade, off.L);
      place = { pos: grip, dir: blade, edge: this.pose.edge };
    } else if (W && W.kind === 'fists') {
      if (armR) targets.R = chest.clone().add(this.pose.handR);
      if (armL) targets.L = chest.clone().add(this.pose.handL);
    } else if (W && W.kind === 'bow') {
      targets.L = chest.clone().add(this.pose.handL);
      targets.R = chest.clone().add(this.pose.handR);
    }
    for (const [side, ok, sh] of [['R', armR, shR], ['L', armL, shL]]) {
      const arm = 'arm' + side;
      const L = this.limbs[arm];
      const sx = side === 'R' ? -1 : 1;
      if (!ok && !brk[arm]) { this.hideLimb(L); if (!sev.torso) this.placeStump(arm, sh); continue; }
      let target = targets[side];
      if (!target || brk[arm]) target = sh.clone().add(V(sx * 0.12, -0.6, 0.05)); // limp
      solveIK(sh, target, L.l1, L.l2, V(sx * 0.6, -1, -0.4), L.mid, L.end);
      this.placeLimb(L, sh);
      L.hand.position.copy(L.end);
      L.hand.quaternion.copy(L.fore.m.quaternion);
    }
    if (place) {
      this.heldModel.position.copy(place.pos);
      orient(this.heldModel, place.dir, place.edge);
    }
    if (W && W.kind === 'bow' && this.heldModel) this.placeBow();
    else this.nockArrow.visible = false;
    if (sev.head && !brk.head && !sev.torso) this.placeStump('head', V(0, 0.6, 0.02).applyMatrix4(this.torso.matrix));
    if (sev.torso && !brk.torso) this.placeStump('torso', V(0, hipY + 0.02, 0));
  }

  placeBow() {
    const bow = this.heldModel;
    const handL = this.limbs.armL.end, handR = this.limbs.armR.end;
    bow.position.copy(handL).add(V(0, 0.02, 0));
    bow.rotation.set(this.pose.bowTilt.x, 0, this.pose.bowTilt.z);
    bow.updateMatrix();
    const inv = _m4.copy(bow.matrix).invert();
    const pulling = this.draw > 0.02 || this.drawing;
    const nock = pulling ? handR.clone().applyMatrix4(inv) : V(0, 0.03, -0.06);
    if (!pulling) nock.z = -0.06;
    const { strTop, strBot } = bow.userData;
    placeScaled(strTop, BOW_TOP, nock);
    placeScaled(strBot, BOW_BOT, nock);
    this.nockArrow.visible = this.drawing && this.alive;
    if (this.nockArrow.visible) {
      const tip = handL.clone().add(V(0, 0.03, 0.14));
      this.nockArrow.position.copy(tip);
      this.nockArrow.quaternion.setFromUnitVectors(UP, _a.subVectors(tip, handR).normalize());
    }
  }

  // world-space spot arrows leave from
  bowMuzzle() {
    this.root.updateMatrixWorld(true);
    return this.limbs.armL.end.clone().add(V(0, 0.05, 0.25)).applyMatrix4(this.root.matrixWorld);
  }

  placeLimb(L, root) {
    placeSegment(L.upper.m, root, L.mid);
    placeSegment(L.upper.hb, root, L.mid);
    placeSegment(L.fore.m, L.mid, L.end);
    placeSegment(L.fore.hb, L.mid, L.end);
  }
  hideLimb(L) {
    L.upper.hb.position.set(0, -50, 0);
    L.fore.hb.position.set(0, -50, 0);
  }
  placeStump(part, pos) { this.stumps[part].mesh.position.copy(pos); }

  updateBleeding(dt) {
    this.root.updateMatrixWorld(true);
    for (const [part, st] of Object.entries(this.stumps)) {
      if (!st.mesh.visible || st.bleed <= 0) continue;
      st.bleed = Math.max(0.12, st.bleed - dt * 0.18);
      const pos = st.mesh.getWorldPosition(_a);
      const n = st.bleed * (part === 'head' || part === 'torso' ? 70 : 34) * dt;
      const count = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
      if (count > 0) {
        const dir = _b.set(0, 1, 0);
        if (part.startsWith('arm')) dir.set(part === 'armR' ? -1 : 1, 0.4, 0).applyAxisAngle(UP, this.yaw);
        if (part.startsWith('leg')) dir.set(0, 0.2, 0.6).applyAxisAngle(UP, this.yaw);
        this.effects.blood(pos, dir, count, 2.2 + st.bleed * 3.5, 0.5);
      }
    }
  }

  updateDeath(dt) {
    if (this.alive) { this.root.rotation.x = 0; if (this.tag) this.tag.visible = true; return; }
    this.deathT += dt;
    if (this.tag) this.tag.visible = false;
    const delay = this.severed.torso && !this.broken.torso ? 1.4 : this.severed.head && !this.broken.head ? 1.1 : 0.3;
    const k = clamp((this.deathT - delay) / 0.55);
    this.root.rotation.x = easeIn(k) * 1.5;
    if (k > 0.98 && !this.thudded) { this.thudded = true; this.onThud && this.onThud(); }
  }
}

// Ribbon smear behind the weapon during a strike.
class Trail {
  constructor(scene) {
    this.max = 18;
    this.pts = [];
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(this.max * 2 * 3);
    this.col = new Float32Array(this.max * 2 * 4);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4));
    const idx = [];
    for (let i = 0; i < this.max - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, b, c, b, d, c);
    }
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }
  clear() { this.pts = []; }
  push(base, tip) {
    this.pts.unshift({ base: base.clone(), tip: tip.clone(), age: 0 });
    if (this.pts.length > this.max) this.pts.pop();
  }
  update(dt) {
    for (const p of this.pts) p.age += dt;
    this.pts = this.pts.filter((p) => p.age < 0.22);
    const n = this.pts.length;
    for (let i = 0; i < this.max; i++) {
      const p = this.pts[Math.min(i, n - 1)];
      const o = i * 6;
      if (!p) { this.pos.fill(0, o, o + 6); continue; }
      this.pos.set([p.base.x, p.base.y, p.base.z, p.tip.x, p.tip.y, p.tip.z], o);
      const a = i < n ? (1 - p.age / 0.22) * (1 - i / this.max) * 0.85 : 0;
      this.col.set([1, 1, 1, a * 0.2, 1, 1, 1, a], i * 8);
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.color.needsUpdate = true;
  }
}
