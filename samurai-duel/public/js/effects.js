import * as THREE from 'three';
import { toon } from './toon.js';

const GRAV = -14;
const _m = new THREE.Matrix4(), _o = new THREE.Object3D(), _box = new THREE.Box3(), _v = new THREE.Vector3();

// Pooled instanced particles
class Pool {
  constructor(scene, geo, mat, max) {
    this.max = max;
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.items = [];
    scene.add(this.mesh);
  }
  add(item) {
    if (this.items.length >= this.max) this.items.shift();
    this.items.push(item);
  }
  writeMatrices(fn) {
    const n = this.items.length;
    for (let i = 0; i < n; i++) { fn(this.items[i], _o); _o.updateMatrix(); this.mesh.setMatrixAt(i, _o.matrix); }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.drops = new Pool(scene, new THREE.IcosahedronGeometry(0.04, 0), toon(0xe0173a), 2500);
    this.splats = new Pool(scene, new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xc8102e, polygonOffset: true, polygonOffsetFactor: -2 }), 600);
    this.sparks = new Pool(scene, new THREE.BoxGeometry(0.03, 0.03, 0.14), new THREE.MeshBasicMaterial({ color: 0xffe066 }), 300);
    this.flashes = new Pool(scene, new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: 0xfff6b0, transparent: true, opacity: 0.9 }), 20);
    this.gibs = [];
  }

  blood(pos, dir, count, speed = 4, spread = 0.6) {
    for (let i = 0; i < count; i++) {
      const v = new THREE.Vector3(
        dir.x + (Math.random() - 0.5) * spread * 2,
        dir.y + (Math.random() - 0.3) * spread * 2,
        dir.z + (Math.random() - 0.5) * spread * 2,
      ).normalize().multiplyScalar(speed * (0.4 + Math.random() * 0.8));
      this.drops.add({ p: pos.clone(), v, s: 0.5 + Math.random() * 1.2, life: 3 });
    }
  }

  splat(pos, size) {
    this.splats.add({ p: new THREE.Vector3(pos.x, 0.02 + Math.random() * 0.004, pos.z), s: size, r: Math.random() * 6 });
  }

  spark(pos, count = 24) {
    for (let i = 0; i < count; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).normalize().multiplyScalar(3 + Math.random() * 5);
      this.sparks.add({ p: pos.clone(), v, life: 0.25 + Math.random() * 0.3 });
    }
    this.flashes.add({ p: pos.clone(), life: 0.14, max: 0.14 });
  }

  spawnGib(objs, vel, spin = 1) {
    if (!objs.length) return;
    const center = new THREE.Vector3();
    for (const o of objs) { o.updateWorldMatrix(true, false); center.add(_v.setFromMatrixPosition(o.matrixWorld)); }
    center.divideScalar(objs.length);
    const g = new THREE.Group();
    g.position.copy(center);
    g.updateMatrixWorld();
    const inv = new THREE.Matrix4().copy(g.matrixWorld).invert();
    for (const o of objs) {
      const c = o.clone(true);
      c.visible = true;
      _m.multiplyMatrices(inv, o.matrixWorld);
      _m.decompose(c.position, c.quaternion, c.scale);
      g.add(c);
    }
    this.scene.add(g);
    this.gibs.push({
      g, v: vel.clone(),
      w: new THREE.Vector3((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)).multiplyScalar(14 * spin),
      t: 0, resting: false,
    });
  }

  clear() {
    for (const gb of this.gibs) this.scene.remove(gb.g);
    this.gibs = [];
    this.drops.items = []; this.splats.items = []; this.sparks.items = []; this.flashes.items = [];
  }

  update(dt) {
    // blood drops
    const keep = [];
    for (const d of this.drops.items) {
      d.v.y += GRAV * dt;
      d.p.addScaledVector(d.v, dt);
      d.life -= dt;
      if (d.p.y <= 0.02) {
        if (Math.random() < 0.45) this.splat(d.p, 0.05 + Math.random() * 0.12 * d.s);
        continue;
      }
      if (d.life > 0) keep.push(d);
    }
    this.drops.items = keep;
    this.drops.writeMatrices((d, o) => {
      o.position.copy(d.p); o.rotation.set(0, 0, 0);
      const st = Math.min(2.5, 1 + d.v.length() * 0.08);
      o.scale.set(d.s, d.s * st, d.s);
      o.quaternion.setFromUnitVectors(_v.set(0, 1, 0), d.v.clone().normalize());
    });
    this.splats.writeMatrices((s, o) => { o.position.copy(s.p); o.rotation.set(0, s.r, 0); o.scale.set(s.s, 1, s.s * 0.8); });

    this.sparks.items = this.sparks.items.filter((s) => (s.life -= dt) > 0);
    for (const s of this.sparks.items) { s.v.y += GRAV * 0.5 * dt; s.p.addScaledVector(s.v, dt); }
    this.sparks.writeMatrices((s, o) => {
      o.position.copy(s.p);
      o.quaternion.setFromUnitVectors(_v.set(0, 0, 1), s.v.clone().normalize());
      o.scale.setScalar(Math.min(1, s.life * 4));
    });
    this.flashes.items = this.flashes.items.filter((f) => (f.life -= dt) > 0);
    this.flashes.writeMatrices((f, o) => {
      o.position.copy(f.p); o.rotation.set(f.life * 20, f.life * 13, 0);
      o.scale.setScalar(0.12 + (1 - f.life / f.max) * 0.35);
    });

    // gibs
    for (const gb of this.gibs) {
      if (gb.resting) continue;
      gb.t += dt;
      gb.v.y += GRAV * dt;
      gb.g.position.addScaledVector(gb.v, dt);
      const w = gb.w.length();
      if (w > 1e-3) gb.g.rotateOnWorldAxis(_v.copy(gb.w).divideScalar(w), w * dt);
      gb.g.updateMatrixWorld(true);
      _box.setFromObject(gb.g, false);
      if (_box.min.y < 0.01) {
        gb.g.position.y += 0.01 - _box.min.y;
        if (gb.v.y < -1.5) {
          this.blood(_v.set(gb.g.position.x, 0.1, gb.g.position.z), new THREE.Vector3(0, 1, 0), 10, 2.5, 0.8);
          this.splat(gb.g.position, 0.25 + Math.random() * 0.2);
        }
        gb.v.y = Math.abs(gb.v.y) * 0.3;
        gb.v.x *= 0.55; gb.v.z *= 0.55;
        gb.w.multiplyScalar(0.55);
        if (gb.v.lengthSq() < 0.3 && gb.w.lengthSq() < 0.5) gb.resting = true;
      }
      if (gb.t < 2.5 && Math.random() < 0.7) {
        this.blood(gb.g.position, gb.v.clone().multiplyScalar(-0.1).add(_v.set(0, 0.5, 0)), 1, 1.2, 0.6);
      }
    }
  }
}
