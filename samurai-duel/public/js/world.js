import * as THREE from 'three';
import { mesh, toon, bake } from './toon.js';

export const THEMES = {
  sakura: { name: 'Sakura Courtyard', jp: '桜' },
  winter: { name: 'Winter Shrine', jp: '雪' },
  bamboo: { name: 'Bamboo Dusk', jp: '竹' },
  autumn: { name: 'Maple Temple', jp: '紅葉' },
};

const PAL = {
  sakura: {
    sky: ['#7ec8ff', '#bfe4ff', '#ffe0ec', '#ffd2b8'], fog: 0xffe4ec, hemi: [0xfff4f8, 0xc9a88f, 1.6], sun: [0xffffff, 2.2],
    grass: 0x9ad37a, sand: 0xf3e2c0, ring: 0xdcc79f, stone: 0x9c968c, mtn: [0x8fa7e0, 0xa7b9ea], cloud: 0xffffff,
    particles: { color: 0xffb7cf, size: [0.12, 0.08], fall: 0.6, drift: 0.5, count: 260 },
  },
  winter: {
    sky: ['#9fb6d8', '#c9d8ec', '#e9eef6', '#f4f1ef'], fog: 0xe6ecf5, hemi: [0xf2f6ff, 0x9aa6bb, 1.7], sun: [0xfff4e6, 1.9],
    grass: 0xf4f7fb, sand: 0xdfe5ee, ring: 0xc5cfdc, stone: 0x7f8794, mtn: [0xdfe8f5, 0xc9d6ea], cloud: 0xf0f4fa,
    particles: { color: 0xffffff, size: [0.07, 0.07], fall: 0.9, drift: 0.3, count: 420 },
  },
  bamboo: {
    sky: ['#3b2a63', '#a8508a', '#ff9a6b', '#ffcf7a'], fog: 0xd98a7a, hemi: [0xffd2b0, 0x4a3a5a, 1.3], sun: [0xffb070, 2.0],
    grass: 0x5f8f4a, sand: 0xd9c49a, ring: 0xb9a37a, stone: 0x6f6a62, mtn: [0x6a4f86, 0x80609a], cloud: 0xffc9b8,
    particles: { color: 0xfff27a, size: [0.06, 0.06], fall: -0.05, drift: 0.35, count: 140, glow: true },
  },
  autumn: {
    sky: ['#8cc6ff', '#cfe6ff', '#ffeccc', '#ffd59a'], fog: 0xffe6c8, hemi: [0xfff1dc, 0xb48a5a, 1.6], sun: [0xfff0d8, 2.2],
    grass: 0xd6b25a, sand: 0xf0dcb4, ring: 0xd5bd8f, stone: 0x958b7e, mtn: [0x9aa5d6, 0xb3b6dc], cloud: 0xffffff,
    particles: { color: 0xe8552a, size: [0.13, 0.1], fall: 0.7, drift: 0.6, count: 240 },
  },
};

function skyTexture(stops) {
  const c = document.createElement('canvas');
  c.width = 8; c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 256);
  stops.forEach((s, i) => grd.addColorStop([0, 0.45, 0.7, 1][i], s));
  g.fillStyle = grd; g.fillRect(0, 0, 8, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const rnd = (a, b) => a + Math.random() * (b - a);

function blossomTree(x, z, s, colors, trunk = 0x6b3f2e) {
  const tree = new THREE.Group();
  const t = mesh(new THREE.CylinderGeometry(0.18 * s, 0.32 * s, 2.6 * s, 7), trunk);
  t.position.y = 1.3 * s; t.rotation.z = 0.08;
  const branch = mesh(new THREE.CylinderGeometry(0.08 * s, 0.14 * s, 1.6 * s, 6), trunk);
  branch.position.set(0.5 * s, 2.5 * s, 0); branch.rotation.z = -0.9;
  tree.add(t, branch);
  for (let i = 0; i < 9; i++) {
    const blob = mesh(new THREE.IcosahedronGeometry(rnd(0.7, 1.3) * s, 1), colors[i % colors.length], { outline: 0.06 });
    blob.position.set(rnd(-1.3, 1.3) * s + 0.3 * s, rnd(2.8, 4.1) * s, rnd(-1.1, 1.1) * s);
    tree.add(blob);
  }
  tree.position.set(x, 0, z);
  tree.rotation.y = Math.random() * Math.PI * 2;
  return tree;
}

function pineTree(x, z, s) {
  const g = new THREE.Group();
  const t = mesh(new THREE.CylinderGeometry(0.12 * s, 0.2 * s, 1.2 * s, 6), 0x5a3a2a);
  t.position.y = 0.6 * s; g.add(t);
  for (let i = 0; i < 4; i++) {
    const r = (1.5 - i * 0.3) * s, y = (1.1 + i * 0.85) * s;
    const c = mesh(new THREE.ConeGeometry(r, 1.3 * s, 7), 0x2f5e46, { outline: 0.05 });
    c.position.y = y; g.add(c);
    const snow = mesh(new THREE.ConeGeometry(r * 0.55, 0.55 * s, 7), 0xffffff, { outline: 0 });
    snow.position.y = y + 0.4 * s; g.add(snow);
  }
  g.position.set(x, 0, z);
  return g;
}

function bambooClump(x, z, s) {
  const g = new THREE.Group();
  const n = 5 + Math.floor(Math.random() * 4);
  for (let i = 0; i < n; i++) {
    const h = rnd(5, 9) * s;
    const stalk = new THREE.Group();
    const segs = Math.floor(h / 0.9);
    for (let k = 0; k < segs; k++) {
      const sg = mesh(new THREE.CylinderGeometry(0.07, 0.075, 0.86, 7), k % 2 ? 0x7fae4e : 0x8fbf5a, { outline: 0.02 });
      sg.position.y = k * 0.9 + 0.45; stalk.add(sg);
      const node = mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.05, 7), 0x5f8a36, { outline: 0 });
      node.position.y = k * 0.9 + 0.9; stalk.add(node);
    }
    for (let k = 0; k < 4; k++) {
      const leaf = mesh(new THREE.ConeGeometry(0.08, 0.7, 4), 0x6aa04a, { outline: 0.015 });
      leaf.position.set(rnd(-0.3, 0.3), h - rnd(0, 1.5), rnd(-0.3, 0.3));
      leaf.rotation.set(rnd(0.8, 1.6), rnd(0, 6), 0);
      stalk.add(leaf);
    }
    stalk.position.set(rnd(-0.8, 0.8), 0, rnd(-0.8, 0.8));
    stalk.rotation.set(rnd(-0.06, 0.06), 0, rnd(-0.06, 0.06));
    g.add(stalk);
  }
  g.position.set(x, 0, z);
  return g;
}

function pagoda(x, z, rotY) {
  const g = new THREE.Group();
  const wall = 0xf2e6d0, red = 0xb8322e, roof = 0x3a3442;
  let y = 0;
  for (let i = 0; i < 3; i++) {
    const w = 3 - i * 0.7;
    const body = mesh(new THREE.BoxGeometry(w, 1.3, w), i ? wall : red);
    body.position.y = y + 0.65; g.add(body);
    const r = mesh(new THREE.ConeGeometry(w * 0.95, 0.7, 4), roof, { outline: 0.05 });
    r.rotation.y = Math.PI / 4; r.position.y = y + 1.55; g.add(r);
    y += 1.6;
  }
  const spire = mesh(new THREE.CylinderGeometry(0.05, 0.08, 1.4, 6), 0xd4a72c);
  spire.position.y = y + 0.5; g.add(spire);
  g.position.set(x, 0, z); g.rotation.y = rotY;
  return g;
}

function torii(x, z, rotY, red = 0xe8304a) {
  const g = new THREE.Group();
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

function lantern(x, z, glowColor = 0xffe27a) {
  const g = new THREE.Group();
  const stone = 0xb8b3a8;
  const parts = [
    [new THREE.CylinderGeometry(0.35, 0.45, 0.25, 6), 0.12],
    [new THREE.CylinderGeometry(0.12, 0.15, 0.8, 6), 0.65],
    [new THREE.BoxGeometry(0.5, 0.4, 0.5), 1.25],
    [new THREE.ConeGeometry(0.55, 0.35, 4), 1.62],
  ];
  for (const [geo, y] of parts) { const m = mesh(geo, stone); m.position.y = y; g.add(m); }
  const glow = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.25, 0.52), new THREE.MeshBasicMaterial({ color: glowColor }));
  glow.position.y = 1.25; g.add(glow);
  g.children[3].rotation.y = Math.PI / 4;
  g.position.set(x, 0, z);
  return g;
}

// Builds a whole scenery theme into one group so it can be swapped out.
export function buildWorld(scene, theme = 'sakura', radius = 8.5) {
  const P = PAL[theme] || PAL.sakura;
  const root = new THREE.Group();
  scene.add(root);
  scene.background = skyTexture(P.sky);
  scene.fog = new THREE.Fog(P.fog, 30 + radius, 90 + radius * 2);

  root.add(new THREE.HemisphereLight(...P.hemi));
  const sun = new THREE.DirectionalLight(...P.sun);
  sun.position.set(8, 14, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera, ext = radius + 6;
  sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 1; sc.far = 50;
  sun.shadow.bias = -0.0008;
  root.add(sun);

  const grass = new THREE.Mesh(new THREE.CircleGeometry(100, 48), toon(P.grass));
  grass.rotation.x = -Math.PI / 2; grass.receiveShadow = true; grass.userData.noBake = true;
  root.add(grass);
  const sand = new THREE.Mesh(new THREE.CircleGeometry(radius + 0.6, 64), toon(P.sand));
  sand.rotation.x = -Math.PI / 2; sand.position.y = 0.01; sand.receiveShadow = true; sand.userData.noBake = true;
  root.add(sand);
  for (let r = 2; r < radius; r += 1.6) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.05, 64), new THREE.MeshBasicMaterial({ color: P.ring }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.015;
    root.add(ring);
  }
  const nStones = Math.round(radius * 3.3);
  for (let i = 0; i < nStones; i++) {
    const a = (i / nStones) * Math.PI * 2;
    const st = mesh(new THREE.DodecahedronGeometry(rnd(0.28, 0.38), 0), P.stone);
    st.position.set(Math.cos(a) * (radius + 0.7), 0.15, Math.sin(a) * (radius + 0.7));
    st.rotation.set(Math.random(), Math.random(), Math.random());
    root.add(st);
  }

  const far = radius + 5;
  const ring = (n, r0, r1, fn) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd(-0.15, 0.15);
      const r = rnd(r0, r1);
      root.add(fn(Math.cos(a) * r, Math.sin(a) * r, i));
    }
  };
  if (theme === 'winter') {
    root.add(torii(0, -far - 1, 0));
    root.add(lantern(-3.5, -far + 1)); root.add(lantern(3.5, -far + 1));
    ring(16, far + 1, far + 10, (x, z) => pineTree(x, z, rnd(0.9, 1.5)));
  } else if (theme === 'bamboo') {
    root.add(torii(0, -far - 1, 0, 0xc0392b));
    for (const [x, z] of [[-3.5, -far + 1], [3.5, -far + 1], [-far, 3], [far, -3]]) root.add(lantern(x, z, 0xffb347));
    ring(26, far, far + 8, (x, z) => bambooClump(x, z, rnd(0.9, 1.2)));
  } else if (theme === 'autumn') {
    root.add(pagoda(0, -far - 4, 0));
    root.add(lantern(-3.5, -far + 1)); root.add(lantern(3.5, -far + 1));
    ring(10, far + 1, far + 9, (x, z) => blossomTree(x, z, rnd(1, 1.35), [0xe8552a, 0xf28a2e, 0xd63b2a, 0xf7b538], 0x5a3324));
  } else {
    root.add(torii(0, -far - 1, 0));
    root.add(lantern(-3.5, -far + 1)); root.add(lantern(3.5, -far + 1));
    root.add(lantern(-far + 1, 3)); root.add(lantern(far - 1, -3));
    ring(9, far + 1, far + 9, (x, z) => blossomTree(x, z, rnd(1, 1.4), [0xffb7cf, 0xffc8da, 0xff9fc0, 0xffd6e5]));
  }

  // distant mountains
  const mtn = (x, z, h, r, col, snow) => {
    const m = mesh(new THREE.ConeGeometry(r, h, 7), col, { outline: 0.15, shadow: false });
    m.position.set(x, h / 2 - 0.5, z); root.add(m);
    if (snow) {
      const cap = mesh(new THREE.ConeGeometry(r * 0.32, h * 0.32, 7), 0xffffff, { outline: 0, shadow: false });
      cap.position.set(x, h - 0.5 - h * 0.16 + 0.05, z); root.add(cap);
    }
  };
  mtn(0, -75, 30, 26, P.mtn[0], true);
  mtn(-42, -65, 18, 18, P.mtn[1], theme === 'winter');
  mtn(40, -66, 20, 20, P.mtn[1], theme === 'winter');
  mtn(-65, 22, 16, 18, P.mtn[1], theme === 'winter');
  mtn(65, 32, 18, 18, P.mtn[1], theme === 'winter');

  for (let i = 0; i < 8; i++) {
    const cl = new THREE.Group();
    for (let j = 0; j < 4; j++) {
      const p = mesh(new THREE.SphereGeometry(rnd(2, 3.5), 10, 8), P.cloud, { outline: 0.12, shadow: false });
      p.position.set(j * 2.4, Math.random(), Math.random());
      cl.add(p);
    }
    const a = Math.random() * Math.PI * 2;
    cl.position.set(Math.cos(a) * 65, rnd(22, 32), Math.sin(a) * 65);
    cl.lookAt(0, cl.position.y, 0);
    root.add(cl);
  }

  bake(root, { skip: (o) => o.isLight || o.userData.noBake, outline: 0.045 });
  const particles = new Particles(root, P.particles, radius);
  return {
    root, particles,
    dispose() {
      scene.remove(root);
      root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    },
  };
}

// Falling petals / snow / drifting leaves / fireflies
class Particles {
  constructor(parent, cfg, radius) {
    this.cfg = cfg;
    this.span = radius * 2 + 16;
    this.count = cfg.count;
    const geo = new THREE.PlaneGeometry(cfg.size[0], cfg.size[1]);
    const mat = new THREE.MeshBasicMaterial({ color: cfg.color, side: THREE.DoubleSide, fog: !cfg.glow });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.count);
    this.mesh.frustumCulled = false;
    this.data = [];
    this.dummy = new THREE.Object3D();
    for (let i = 0; i < this.count; i++) {
      this.data.push({
        p: new THREE.Vector3(rnd(-0.5, 0.5) * this.span, Math.random() * (cfg.glow ? 3 : 10) + (cfg.glow ? 0.3 : 0), rnd(-0.5, 0.5) * this.span),
        r: new THREE.Euler(Math.random() * 6, Math.random() * 6, 0),
        s: 0.5 + Math.random(), ph: Math.random() * 10,
      });
    }
    parent.add(this.mesh);
  }
  update(dt, t) {
    const c = this.cfg;
    for (let i = 0; i < this.count; i++) {
      const d = this.data[i];
      if (c.glow) {
        d.p.x += Math.sin(t * 0.7 + d.ph) * dt * c.drift;
        d.p.z += Math.cos(t * 0.6 + d.ph * 1.3) * dt * c.drift;
        d.p.y += Math.sin(t * 1.3 + d.ph) * dt * 0.2;
        const blink = 0.6 + 0.4 * Math.sin(t * 3 + d.ph * 5);
        this.dummy.scale.setScalar(blink);
      } else {
        d.p.y -= dt * c.fall * d.s;
        d.p.x += dt * (c.drift + Math.sin(t + d.ph) * 0.4);
        d.p.z += Math.cos(t * 0.7 + d.ph) * dt * 0.3;
        d.r.x += dt * 1.5 * d.s; d.r.y += dt;
        if (d.p.y < 0.02) { d.p.y = 9 + Math.random() * 3; d.p.x = rnd(-0.5, 0.5) * this.span - 6; d.p.z = rnd(-0.5, 0.5) * this.span; }
        this.dummy.scale.setScalar(1);
      }
      this.dummy.position.copy(d.p);
      this.dummy.rotation.copy(d.r);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
