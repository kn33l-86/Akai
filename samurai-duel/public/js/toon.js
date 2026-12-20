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

export function mesh(geo, color, { outline = 0.028, shadow = true } = {}) {
  const m = new THREE.Mesh(geo, toon(color));
  m.castShadow = shadow;
  m.receiveShadow = true;
  if (outline) withOutline(m, outline);
  return m;
}
