import * as THREE from 'three';

// 3-step ramp: crisp cel shading
const ramp = new Uint8Array([110, 110, 110, 255, 190, 190, 190, 255, 255, 255, 255, 255]);
export const gradientMap = new THREE.DataTexture(ramp, 3, 1, THREE.RGBAFormat);
gradientMap.minFilter = THREE.NearestFilter;
gradientMap.magFilter = THREE.NearestFilter;
gradientMap.needsUpdate = true;

const matCache = new Map();
export function toon(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (matCache.has(key)) return matCache.get(key);
  const m = new THREE.MeshToonMaterial({ color, gradientMap, ...opts });
  matCache.set(key, m);
  return m;
}

// Inverted-hull outline material: pushes vertices along their normal in view space.
const outlineCache = new Map();
export function outlineMaterial(thickness = 0.02, color = 0x2b1d1d) {
  const key = thickness + ':' + color;
  if (outlineCache.has(key)) return outlineCache.get(key);
  const m = new THREE.ShaderMaterial({
    uniforms: { thickness: { value: thickness }, color: { value: new THREE.Color(color) } },
    vertexShader: `
      uniform float thickness;
      #include <common>
      #include <fog_pars_vertex>
      void main() {
        vec3 n = normalize(normalMatrix * normal);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        mvPosition.xyz += n * thickness;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform vec3 color;
      #include <common>
      #include <fog_pars_fragment>
      void main() {
        gl_FragColor = vec4(color, 1.0);
        #include <fog_fragment>
      }`,
    side: THREE.BackSide,
    fog: true,
  });
  m.uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, m.uniforms]);
  m.uniforms.thickness.value = thickness;
  m.uniforms.color.value = new THREE.Color(color);
  outlineCache.set(key, m);
  return m;
}

export function withOutline(m, thickness = 0.02) {
  const o = new THREE.Mesh(m.geometry, outlineMaterial(thickness));
  o.userData.isOutline = true;
  o.raycast = () => {};
  m.add(o);
  return m;
}

export function mesh(geo, color, { outline = 0.028, shadow = true, flat = false } = {}) {
  const m = new THREE.Mesh(geo, toon(color, flat ? { flatShading: true } : {}));
  m.castShadow = shadow;
  m.receiveShadow = true;
  if (outline) withOutline(m, outline);
  return m;
}

// ---------- draw-call reduction ----------
// Merges every toon mesh under `root` (optionally including root itself) into one
// vertex-coloured, flat-shaded mesh plus one outline. `skip(obj)` keeps a subtree separate.
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
const _inv = new THREE.Matrix4(), _rel = new THREE.Matrix4();

function prep(mesh, rel) {
  let g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  if (!g.attributes.normal) g.computeVertexNormals();
  g.applyMatrix4(rel);
  const c = mesh.material.color, n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.clearGroups();
  return g;
}

export function bake(root, { skip = () => false, includeRoot = false, outline = 0.022, shadow = true } = {}) {
  root.updateMatrixWorld(true);
  _inv.copy(root.matrixWorld).invert();
  const fill = [], line = [], victims = [];
  const take = (m) => {
    _rel.multiplyMatrices(_inv, m.matrixWorld);
    const g = prep(m, _rel);
    fill.push(g);
    if (m.children.some((c) => c.userData.isOutline)) line.push(g);
    victims.push(m);
  };
  const ok = (o) => o.isMesh && !o.isInstancedMesh && !o.userData.isOutline && o.material && o.material.isMeshToonMaterial && o.visible;
  const walk = (node) => {
    for (const c of [...node.children]) {
      if (skip(c) || c.userData.isOutline) continue;
      if (ok(c)) take(c);
      walk(c);
    }
  };
  if (includeRoot && ok(root)) {
    fill.push(prep(root, new THREE.Matrix4()));
    if (root.children.some((c) => c.userData.isOutline)) line.push(fill[fill.length - 1]);
  }
  walk(root);
  if (!fill.length) return null;
  for (const m of victims) {
    // keep non-baked grandchildren (e.g. hitboxes) by re-parenting them to the baked root
    for (const c of [...m.children]) if (!c.userData.isOutline && !victims.includes(c)) root.attach(c);
    m.parent && m.parent.remove(m);
  }
  const merged = mergeGeometries(fill, false);
  const mat = toon(0xffffff, { flatShading: true, vertexColors: true });
  let target;
  if (includeRoot && root.isMesh) {
    root.geometry = merged; root.material = mat;
    for (const c of [...root.children]) if (c.userData.isOutline) root.remove(c);
    target = root;
  } else {
    target = new THREE.Mesh(merged, mat);
    target.castShadow = shadow; target.receiveShadow = true;
    target.userData.baked = true;
    root.add(target);
  }
  if (line.length && outline) {
    const og = line.length === fill.length ? merged : mergeGeometries(line, false);
    const o = new THREE.Mesh(og, outlineMaterial(outline));
    o.userData.isOutline = true; o.raycast = () => {};
    target.add(o);
  }
  return target;
}
