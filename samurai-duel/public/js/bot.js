import * as THREE from 'three';
import { zoneOfPart } from './fighter.js';

// A simple AI for solo practice. Adapts its footwork to whatever it is holding.
export class Bot {
  constructor(difficulty = 0.55) {
    this.skill = difficulty;
    this.reset();
  }
  reset() {
    this.cool = 1.5;
    this.strafe = 1;
    this.strafeT = 0;
    this.reactedTo = new Set();
    this.reactT = 0;
    this.plan = null;
    this.planZone = null;
    this.planFor = null;
    this.aimPart = null;
    this.drawGoal = 1;
  }

  pickPart(foe, weights) {
    const avail = Object.keys(weights).filter((p) => !foe.severed[p]);
    if (!avail.length) return 'torso';
    let r = Math.random() * avail.reduce((s, p) => s + weights[p], 0);
    for (const p of avail) { r -= weights[p]; if (r <= 0) return p; }
    return avail[0];
  }

  react(id, zone, fa) {
    if (this.reactedTo.has(id)) return;
    this.reactedTo.add(id);
    this.planFor = id;
    this.reactT = 0.12 + (1 - this.skill) * 0.25 + Math.random() * 0.12;
    const r = Math.random();
    this.plan = r < this.skill ? 'guard' : r < this.skill + 0.15 ? 'retreat' : 'none';
    this.planZone = Math.random() < 0.8 ? zone : ['high', 'mid', 'low'][Math.floor(Math.random() * 3)];
    this.planActive = () => fa();
  }

  update(dt, me, foe, incoming = []) {
    const out = { move: new THREE.Vector3(), guard: null, stroke: null, dodge: false, draw: false, loose: null };
    if (!me.alive || !foe.alive) return out;
    const toFoe = new THREE.Vector3(foe.pos.x - me.pos.x, 0, foe.pos.z - me.pos.z);
    const dist = toFoe.length();
    toFoe.normalize();
    const side = new THREE.Vector3(-toFoe.z, 0, toFoe.x);
    const bow = me.isBow();

    // react to incoming strikes and arrows
    const fa = foe.action.type === 'attack' ? foe.action : null;
    if (fa) this.react(fa.atk.id, fa.atk.zone, () => foe.action === fa);
    for (const ar of incoming) this.react(ar.a.id, ar.a.zone, () => !ar.resolved);
    if (this.plan && this.planActive && this.planActive()) {
      this.reactT -= dt;
      if (this.reactT <= 0) {
        if (this.plan === 'guard' && me.canGuard()) out.guard = this.planZone;
        if (this.plan === 'retreat') {
          out.move.addScaledVector(bow ? side : toFoe, bow ? this.strafe : -1);
          if (me.stamina > 40 && Math.random() < 0.06) out.dodge = true;
        }
      }
    } else this.plan = null;

    // footwork: keep the right distance for the weapon
    this.strafeT -= dt;
    if (this.strafeT <= 0) { this.strafe = Math.random() < 0.5 ? -1 : 1; this.strafeT = 1 + Math.random() * 2; }
    const ideal = bow ? 6.5 : Math.max(1.1, me.reach() - 0.4);
    const rush = foe.isBow() && !bow; // close the gap on archers
    if (!out.guard && out.move.lengthSq() === 0) {
      if (dist > ideal + 0.2 || rush && dist > ideal) out.move.add(toFoe);
      else if (dist < ideal - 0.7) out.move.addScaledVector(toFoe, -1);
      out.move.addScaledVector(side, this.strafe * (bow ? 0.8 : 0.5));
      if (rush && me.stamina > 60 && dist > 4 && Math.random() < 0.01) out.dodge = true;
    }

    this.cool -= dt;
    if (bow) {
      if (me.drawing) {
        if (me.draw >= this.drawGoal) out.loose = this.aimPart;
      } else if (this.cool <= 0 && me.canAct() && me.stamina > 25 && !out.guard) {
        this.cool = 0.8 + Math.random() * 1.6 * (1.3 - this.skill);
        this.aimPart = this.pickPart(foe, { head: 0.15, torso: 0.45, armR: 0.12, armL: 0.08, legR: 0.1, legL: 0.1 });
        this.drawGoal = 0.45 + Math.random() * 0.55;
        out.draw = true;
      }
      return out;
    }
    if (this.cool <= 0 && dist < me.reach() - 0.15 && me.canAct() && me.stamina > 35 && !out.guard) {
      this.cool = (me.held === 'fists' ? 0.5 : 0.9) + Math.random() * 1.4 * (1.3 - this.skill);
      out.stroke = this.makeStroke(foe);
    }
    return out;
  }

  makeStroke(foe) {
    const target = this.pickPart(foe, { head: 0.18, torso: 0.34, armR: 0.16, armL: 0.08, legR: 0.12, legL: 0.12 });
    const zone = zoneOfPart(target);
    let dx, dy;
    const flip = Math.random() < 0.5 ? -1 : 1;
    if (zone === 'high') { if (Math.random() < 0.5) { dx = 0; dy = -1; } else { dx = flip; dy = -0.3; } }
    else if (zone === 'low') { dx = flip; dy = -0.15; }
    else { dx = flip * 0.7; dy = -0.7; }
    const parts = [target];
    if (target.startsWith('arm') && !foe.severed.torso) parts.push('torso');
    return { dx, dy, speed: Math.min(1, 0.12 + this.skill * 0.35 + Math.random() * 0.45), parts, zone };
  }
}

export const DIFFICULTY = { easy: 0.3, medium: 0.55, hard: 0.85 };
export const BOT_NAMES = ['Taro', 'Jiro', 'Hanzo', 'Goemon', 'Kaito', 'Ren', 'Sora', 'Daichi', 'Isamu', 'Kenta'];
