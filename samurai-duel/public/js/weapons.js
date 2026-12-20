import * as THREE from 'three';
import { mesh, bake } from './toon.js';

// kind: 'blade' (held on a grip/blade axis), 'fists', 'bow'
// hands: offsets along the weapon axis for [right hand, left hand] when two-handed
// cut: 'sever' cuts limbs off, 'break' cripples them, 'pierce' pins them (arrows)
export const WEAPONS = {
  katana: {
    name: 'Katana', jp: '刀', kind: 'blade', reach: 2.55, dur: 1.0, dmg: 1.0, cut: 'sever', twoHanded: true,
    hands: [0.05, -0.1], idle: { grip: [-0.02, -0.12, 0.34], blade: [0, 0.55, 1] },
    desc: 'Balanced. Clean cuts, sharp enough to take limbs.',
  },
  yari: {
    name: 'Yari', jp: '槍', kind: 'blade', reach: 3.35, dur: 1.08, dmg: 0.8, cut: 'sever', twoHanded: true,
    hands: [-0.12, 0.32], idle: { grip: [-0.1, -0.2, 0.18], blade: [0.04, 0.1, 1] },
    desc: 'Spear. Longest reach, keeps rivals at bay, lighter cuts.',
  },
  kama: {
    name: 'Ōgama', jp: '大鎌', kind: 'blade', reach: 2.95, dur: 1.32, dmg: 1.45, cut: 'sever', twoHanded: true,
    hands: [-0.1, 0.35], idle: { grip: [-0.12, -0.08, 0.22], blade: [0.12, 1, 0.3] },
    desc: 'Great scythe. Slow, wide, and it reaps limbs in one swing.',
  },
  yumi: {
    name: 'Yumi', jp: '弓', kind: 'bow', reach: 0, dur: 1.0, dmg: 1.0, cut: 'pierce', twoHanded: true,
    desc: 'Longbow. Hold LMB to draw, release to loose at the cursor. Needs both arms.',
  },
  fists: {
    name: 'Bare Hands', jp: '拳', kind: 'fists', reach: 1.5, dur: 0.6, dmg: 0.42, cut: 'break', twoHanded: false,
    desc: 'Fast jabs that break bones instead of cutting. Get close.',
  },
  waki: {
    name: 'Wakizashi', jp: '脇差', kind: 'blade', reach: 2.1, dur: 1.2, dmg: 0.75, cut: 'sever', twoHanded: false,
    hands: [0.03, -0.08], idle: { grip: [-0.02, -0.12, 0.34], blade: [0, 0.55, 1] },
    desc: 'Short sword. Your backup when the main weapon is lost.',
  },
};
export const PICKABLE = ['katana', 'yari', 'kama', 'yumi', 'fists'];

const STEEL = 0xeef4fb, INK = 0x2b1d1d, GOLD = 0xd4a72c, WOOD = 0x7a3b22, LACQUER = 0x8a1c2b;

function blade(len) {
  const g = new THREE.Group();
  const handle = mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.26, 8), INK, { outline: 0.01 });
  handle.position.y = -0.05;
  for (let i = 0; i < 4; i++) { // wrap diamonds
    const d = mesh(new THREE.BoxGeometry(0.03, 0.025, 0.03), 0xf1e3c8, { outline: 0 });
    d.position.y = -0.14 + i * 0.055; d.rotation.y = Math.PI / 4;
    g.add(d);
  }
  const kashira = mesh(new THREE.CylinderGeometry(0.026, 0.024, 0.025, 8), GOLD, { outline: 0.008 });
  kashira.position.y = -0.18;
  const tsuba = mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.016, 14), GOLD, { outline: 0.01 });
  tsuba.position.y = 0.09;
  const habaki = mesh(new THREE.BoxGeometry(0.02, 0.03, 0.04), GOLD, { outline: 0 });
  habaki.position.y = 0.11;
  // gently curved blade built from a few tilted segments
  const segs = 4, sl = len / segs;
  let y = 0.1, z = 0;
  for (let i = 0; i < segs; i++) {
    const b = mesh(new THREE.BoxGeometry(0.011, sl + 0.01, 0.034 - i * 0.004), STEEL, { outline: 0.007 });
    const a = -0.035 * (i + 0.5);
    b.position.set(0, y + (sl / 2) * Math.cos(a), z - (sl / 2) * Math.sin(a));
    b.rotation.x = a;
    y += sl * Math.cos(a); z -= sl * Math.sin(a);
    g.add(b);
  }
  const tip = mesh(new THREE.ConeGeometry(0.016, 0.06, 4), STEEL, { outline: 0.007 });
  tip.position.set(0, y + 0.025, z); tip.scale.set(0.4, 1, 1); tip.rotation.x = -0.16;
  g.add(handle, kashira, tsuba, habaki, tip);
  g.userData.trail = [0.3, y + 0.05];
  return g;
}

function yari() {
  const g = new THREE.Group();
  const shaft = mesh(new THREE.CylinderGeometry(0.022, 0.026, 2.3, 8), LACQUER, { outline: 0.01 });
  shaft.position.y = 0.45;
  const butt = mesh(new THREE.CylinderGeometry(0.03, 0.025, 0.08, 8), GOLD, { outline: 0.008 });
  butt.position.y = -0.7;
  const collar = mesh(new THREE.CylinderGeometry(0.032, 0.03, 0.1, 8), GOLD, { outline: 0.008 });
  collar.position.y = 1.62;
  const tassel = mesh(new THREE.ConeGeometry(0.07, 0.14, 8), 0xffffff, { outline: 0.008 });
  tassel.position.y = 1.52; tassel.rotation.x = Math.PI;
  const head = mesh(new THREE.OctahedronGeometry(1, 0), STEEL, { outline: 0.008 });
  head.scale.set(0.012, 0.2, 0.04); head.position.y = 1.87;
  g.add(shaft, butt, collar, tassel, head);
  g.userData.trail = [1.3, 2.05];
  return g;
}

function kama() {
  const g = new THREE.Group();
  const shaft = mesh(new THREE.CylinderGeometry(0.026, 0.03, 1.9, 8), WOOD, { outline: 0.012 });
  shaft.position.y = 0.4;
  for (const y of [-0.3, 0.0, 1.2]) {
    const band = mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.05, 8), INK, { outline: 0 });
    band.position.y = y; g.add(band);
  }
  const cap = mesh(new THREE.BoxGeometry(0.07, 0.1, 0.08), INK, { outline: 0.008 });
  cap.position.y = 1.36;
  // crescent blade sweeping forward (+z) from the top of the shaft
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.quadraticCurveTo(0.45, 0.22, 0.95, -0.2);
  s.quadraticCurveTo(0.5, 0.06, 0, -0.1);
  s.lineTo(0, 0);
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: false });
  geo.translate(0, 0, -0.006);
  const bladeM = mesh(geo, STEEL, { outline: 0.008 });
  bladeM.rotation.y = -Math.PI / 2; // shape x -> +z
  bladeM.position.y = 1.36;
  g.add(shaft, cap, bladeM);
  g.userData.trail = [1.1, 1.45];
  return g;
}

// Bow is held at the origin (grip); +Y up, belly bulges toward +Z (the target), string sits at -Z.
export const BOW_TOP = new THREE.Vector3(0, 1.25, -0.06), BOW_BOT = new THREE.Vector3(0, -0.68, -0.06);
function bow() {
  const g = new THREE.Group();
  const curve = new THREE.CatmullRomCurve3([
    BOW_BOT.clone(), new THREE.Vector3(0, -0.4, 0.06), new THREE.Vector3(0, 0, 0.1),
    new THREE.Vector3(0, 0.6, 0.09), new THREE.Vector3(0, 1.05, 0.0), BOW_TOP.clone(),
  ]);
  const limb = mesh(new THREE.TubeGeometry(curve, 24, 0.018, 6), 0x3a2418, { outline: 0.01 });
  const grip = mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.16, 8), 0xe8304a, { outline: 0.008 });
  grip.position.set(0, 0.02, 0.1);
  g.add(limb, grip);
  // string: two segments meeting at the nock point (updated each frame)
  const sm = new THREE.MeshBasicMaterial({ color: 0xfff4e6 });
  const sg = new THREE.CylinderGeometry(0.004, 0.004, 1, 4);
  g.userData.strTop = new THREE.Mesh(sg, sm);
  g.userData.strBot = new THREE.Mesh(sg, sm);
  g.add(g.userData.strTop, g.userData.strBot);
  return g;
}

export function buildArrow() {
  const g = new THREE.Group();
  const shaft = mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.8, 5), 0xc9a06a, { outline: 0.006 });
  shaft.position.y = -0.4;
  const tip = mesh(new THREE.ConeGeometry(0.018, 0.07, 4), 0x9aa3ad, { outline: 0.005 });
  tip.position.y = 0.0;
  const flet = mesh(new THREE.BoxGeometry(0.004, 0.12, 0.05), 0xffffff, { outline: 0.004 });
  flet.position.y = -0.74;
  const flet2 = flet.clone(); flet2.rotation.y = Math.PI / 2;
  g.add(shaft, tip, flet, flet2);
  bake(g, { outline: 0.005 });
  return g;
}

export function buildWeaponModel(id) {
  const make = { katana: () => blade(0.78), waki: () => blade(0.48), yari, kama, yumi: bow }[id];
  if (!make) return null;
  const g = make();
  bake(g, { outline: 0.009 });
  return g;
}
