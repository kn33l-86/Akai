import * as THREE from 'three';
import { mesh, toon } from './toon.js';

export const ARENA_RADIUS = 8.5;

function skyTexture() {
  const c = document.createElement('canvas');
  c.width = 8; c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0, '#7ec8ff');
  grd.addColorStop(0.45, '#bfe4ff');
  grd.addColorStop(0.7, '#ffe0ec');
  grd.addColorStop(1, '#ffd2b8');
  g.fillStyle = grd; g.fillRect(0, 0, 8, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function sakuraTree(x, z, s = 1) {
  const tree = new THREE.Group();
  const trunk = mesh(new THREE.CylinderGeometry(0.18 * s, 0.32 * s, 2.6 * s, 7), 0x6b3f2e);
  trunk.position.y = 1.3 * s; trunk.rotation.z = 0.08;
  tree.add(trunk);
  const branch = mesh(new THREE.CylinderGeometry(0.08 * s, 0.14 * s, 1.6 * s, 6), 0x6b3f2e);
  branch.position.set(0.5 * s, 2.5 * s, 0); branch.rotation.z = -0.9;
  tree.add(branch);
  const pinks = [0xffb7cf, 0xffc8da, 0xff9fc0, 0xffd6e5];
  for (let i = 0; i < 9; i++) {
    const r = (0.7 + Math.random() * 0.6) * s;
    const blob = mesh(new THREE.IcosahedronGeometry(r, 1), pinks[i % pinks.length], { outline: 0.06 });
    blob.position.set((Math.random() - 0.5) * 2.6 * s + 0.3 * s, (2.8 + Math.random() * 1.3) * s, (Math.random() - 0.5) * 2.2 * s);
    tree.add(blob);
  }
  tree.position.set(x, 0, z);
  tree.rotation.y = Math.random() * Math.PI * 2;
  return tree;
}

function torii(x, z, rotY) {
  const g = new THREE.Group();
  const red = 0xe8304a;
  for (const sx of [-1.6, 1.6]) {
    const p = mesh(new THREE.CylinderGeometry(0.18, 0.22, 4, 10), red);
    p.position.set(sx, 2, 0); g.add(p);
    const base = mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.4, 10), 0x2b1d1d);
    base.position.set(sx, 0.2, 0); g.add(base);
  }
  const top = mesh(new THREE.BoxGeometry(4.8, 0.3, 0.45), 0x2b1d1d);
  top.position.y = 4.15; g.add(top);
  const top2 = mesh(new THREE.BoxGeometry(4.4, 0.25, 0.4), red);
  top2.position.y = 3.9; g.add(top2);
  const tie = mesh(new THREE.BoxGeometry(3.8, 0.22, 0.3), red);
  tie.position.y = 3.25; g.add(tie);
  g.position.set(x, 0, z); g.rotation.y = rotY;
  return g;
}

function lantern(x, z) {
  const g = new THREE.Group();
  const stone = 0xb8b3a8;
  const parts = [
    [new THREE.CylinderGeometry(0.35, 0.45, 0.25, 6), 0.12],
    [new THREE.CylinderGeometry(0.12, 0.15, 0.8, 6), 0.65],
    [new THREE.BoxGeometry(0.5, 0.4, 0.5), 1.25],
    [new THREE.ConeGeometry(0.55, 0.35, 4), 1.62],
  ];
  for (const [geo, y] of parts) { const m = mesh(geo, stone); m.position.y = y; g.add(m); }
  const glow = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.25, 0.52), new THREE.MeshBasicMaterial({ color: 0xffe27a }));
  glow.position.y = 1.25; g.add(glow);
  g.children[3].rotation.y = Math.PI / 4;
  g.position.set(x, 0, z);
  return g;
}

export function buildWorld(scene) {
  scene.background = skyTexture();
  scene.fog = new THREE.Fog(0xffe4ec, 30, 90);

  const hemi = new THREE.HemisphereLight(0xfff4f8, 0xc9a88f, 1.6);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(8, 14, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -14; sc.right = 14; sc.top = 14; sc.bottom = -14; sc.near = 1; sc.far = 40;
  sun.shadow.bias = -0.0008;
  scene.add(sun);

  // grass field
  const grass = new THREE.Mesh(new THREE.CircleGeometry(90, 48), toon(0x9ad37a));
  grass.rotation.x = -Math.PI / 2; grass.receiveShadow = true;
  scene.add(grass);
  // sand dueling circle with raked rings
  const sand = new THREE.Mesh(new THREE.CircleGeometry(ARENA_RADIUS + 0.6, 64), toon(0xf3e2c0));
  sand.rotation.x = -Math.PI / 2; sand.position.y = 0.01; sand.receiveShadow = true;
  scene.add(sand);
  for (let r = 2; r < ARENA_RADIUS; r += 1.6) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.05, 64), new THREE.MeshBasicMaterial({ color: 0xdcc79f }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.015;
    scene.add(ring);
  }
  // rope border stones
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    const st = mesh(new THREE.DodecahedronGeometry(0.28 + Math.random() * 0.1, 0), 0x9c968c);
    st.position.set(Math.cos(a) * (ARENA_RADIUS + 0.7), 0.15, Math.sin(a) * (ARENA_RADIUS + 0.7));
    st.rotation.set(Math.random(), Math.random(), Math.random());
    scene.add(st);
  }

  scene.add(torii(0, -14, 0));
  scene.add(lantern(-3.5, -12)); scene.add(lantern(3.5, -12));
  scene.add(lantern(-11, 3)); scene.add(lantern(11, -3));
  const treeSpots = [[-12, -8, 1.2], [12, -9, 1.3], [-14, 6, 1.1], [13, 7, 1.25], [-6, 14, 1.0], [7, 15, 1.15], [0, 19, 1.4], [-18, -2, 1.3], [18, 1, 1.2]];
  for (const [x, z, s] of treeSpots) scene.add(sakuraTree(x, z, s));

  // distant mountains, one snow-capped
  const mtn = (x, z, h, r, col, snow) => {
    const m = mesh(new THREE.ConeGeometry(r, h, 7), col, { outline: 0.15, shadow: false });
    m.position.set(x, h / 2 - 0.5, z); scene.add(m);
    if (snow) {
      const cap = mesh(new THREE.ConeGeometry(r * 0.32, h * 0.32, 7), 0xffffff, { outline: 0, shadow: false });
      cap.position.set(x, h - 0.5 - h * 0.16 + 0.05, z); scene.add(cap);
    }
  };
  mtn(0, -70, 30, 26, 0x8fa7e0, true);
  mtn(-40, -60, 18, 18, 0xa7b9ea, false);
  mtn(38, -62, 20, 20, 0xa0b2e6, false);
  mtn(-60, 20, 16, 18, 0xa7b9ea, false);
  mtn(60, 30, 18, 18, 0xa7b9ea, false);

  // clouds
  for (let i = 0; i < 8; i++) {
    const cl = new THREE.Group();
    for (let j = 0; j < 4; j++) {
      const p = mesh(new THREE.SphereGeometry(2 + Math.random() * 1.5, 10, 8), 0xffffff, { outline: 0.12, shadow: false });
      p.position.set(j * 2.4, Math.random(), Math.random());
      cl.add(p);
    }
    const a = Math.random() * Math.PI * 2;
    cl.position.set(Math.cos(a) * 60, 22 + Math.random() * 10, Math.sin(a) * 60);
    cl.lookAt(0, cl.position.y, 0);
    scene.add(cl);
  }

  return { sun, petals: new Petals(scene) };
}

// Falling sakura petals
class Petals {
  constructor(scene) {
    this.count = 260;
    const geo = new THREE.PlaneGeometry(0.12, 0.08);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffb7cf, side: THREE.DoubleSide });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.count);
    this.data = [];
    this.dummy = new THREE.Object3D();
    for (let i = 0; i < this.count; i++) {
      this.data.push({
        p: new THREE.Vector3((Math.random() - 0.5) * 30, Math.random() * 10, (Math.random() - 0.5) * 30),
        r: new THREE.Euler(Math.random() * 6, Math.random() * 6, 0),
        s: 0.5 + Math.random(),
        ph: Math.random() * 10,
      });
    }
    scene.add(this.mesh);
  }
  update(dt, t) {
    for (let i = 0; i < this.count; i++) {
      const d = this.data[i];
      d.p.y -= dt * 0.6 * d.s;
      d.p.x += dt * (0.5 + Math.sin(t + d.ph) * 0.4);
      d.p.z += Math.cos(t * 0.7 + d.ph) * dt * 0.3;
      d.r.x += dt * 1.5 * d.s; d.r.y += dt;
      if (d.p.y < 0.02) { d.p.y = 9 + Math.random() * 3; d.p.x = (Math.random() - 0.5) * 30 - 6; d.p.z = (Math.random() - 0.5) * 30; }
      this.dummy.position.copy(d.p);
      this.dummy.rotation.copy(d.r);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
