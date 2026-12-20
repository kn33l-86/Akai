import { PARTS, MAX_HP } from './fighter.js';

// Front-view silhouette; "R" parts on the viewer's left like a mirror.
const SHAPES = {
  head: '<circle cx="45" cy="20" r="14"/>',
  torso: '<rect x="30" y="37" width="30" height="46" rx="8"/>',
  armR: '<rect x="15" y="39" width="12" height="44" rx="6" transform="rotate(8 21 39)"/>',
  armL: '<rect x="63" y="39" width="12" height="44" rx="6" transform="rotate(-8 69 39)"/>',
  legR: '<rect x="31" y="86" width="13" height="58" rx="6"/>',
  legL: '<rect x="46" y="86" width="13" height="58" rx="6"/>',
};

export class BodyHud {
  constructor(el) {
    el.innerHTML = `<svg viewBox="0 0 90 150">${PARTS.map((p) => `<g data-p="${p}">${SHAPES[p]}</g>`).join('')}</svg>`;
    this.groups = {};
    for (const p of PARTS) this.groups[p] = el.querySelector(`[data-p="${p}"]`).firstElementChild;
    this.last = {};
  }
  update(f) {
    for (const p of PARTS) {
      const sev = !!f.severed[p];
      const fr = f.hp[p] / MAX_HP[p];
      const key = sev ? 'x' : Math.round(fr * 20);
      if (this.last[p] === key) continue;
      this.last[p] = key;
      const n = this.groups[p];
      n.setAttribute('stroke', '#2b1d1d');
      n.setAttribute('stroke-width', '2.5');
      if (sev) {
        n.setAttribute('fill', '#ffffff00');
        n.setAttribute('stroke-dasharray', '4 3');
        n.setAttribute('stroke', '#d81e3a');
      } else {
        n.removeAttribute('stroke-dasharray');
        n.setAttribute('fill', fr > 0.66 ? '#8fe07a' : fr > 0.33 ? '#ffd23f' : '#ff5a5a');
      }
    }
  }
}

export function popup(text, x, y, cls = '', size = 34) {
  const el = document.createElement('div');
  el.className = 'pop ' + cls;
  el.textContent = text;
  el.style.left = x + 'px';
  el.style.top = y + 'px';
  el.style.fontSize = size + 'px';
  document.getElementById('popups').appendChild(el);
  setTimeout(() => el.remove(), 1150);
}
