// DEMO ONLY (see demo/ITERATIONS.md). Drifting embers and falling ash.
//
// Both are GPU point sprites: each particle is one vertex holding four random
// numbers, and the vertex shader works out where it is at time t (no state on
// the CPU, so any frame can be rendered on its own, which the frame captures
// need). They live between the cloud and the camera, so drawing them on top
// of the explosion is right without depth tests.
//   Embers: rise on the updraft, drift downwind, flicker, cool from yellow to
//   deep red and go out. Additive and brighter than white, so they bloom.
//   Ash: dark flakes falling slowly, fluttering. Normal blending, so they
//   darken what's behind them.

import * as THREE from 'three';

const smooth = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

function seeds(count, salt) {
  const a = new Float32Array(count * 4);
  let s = salt >>> 0;
  for (let i = 0; i < a.length; i++) {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    a[i] = s / 4294967296;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3)); // unused, sets the count
  g.setAttribute('seed', new THREE.BufferAttribute(a, 4));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4); // never culled
  return g;
}

const emberVert = /* glsl */ `
attribute vec4 seed;
uniform float uTime, uAmount, uPixel;
varying vec3 vCol;
void main() {
  float period = 3.0 + 3.5 * seed.z;
  float ph = fract(uTime / period + seed.w);
  // Mostly near the column, some further out over the skirt.
  float spread = mix(1.2, 6.0, seed.y * seed.y * seed.y);
  vec3 p = vec3((seed.x - 0.5) * 2.0 * spread, 0.0, mix(1.5, 9.5, fract(seed.y * 7.31)));
  p.y = ph * (4.0 + 6.0 * seed.z) - 0.2;
  // Turbulent drift: two wobbles plus the wind, growing with height.
  p.x += sin(uTime * 0.9 + seed.w * 40.0) * 0.35 * ph + sin(uTime * 2.3 + seed.x * 30.0) * 0.08 + ph * 1.4;
  p.z += cos(uTime * 0.7 + seed.x * 23.0) * 0.3 * ph;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.2, (0.016 + 0.02 * seed.z) * uPixel / -mv.z);
  float life = sin(3.14159 * ph); // fade in and out
  float flicker = 0.65 + 0.35 * sin(uTime * (9.0 + 9.0 * seed.x) + seed.w * 50.0);
  // Cooling: yellow-orange when young, deep red as it rises and dies.
  vec3 hot = mix(vec3(1.0, 0.62, 0.2), vec3(0.9, 0.16, 0.02), ph);
  vCol = hot * (1.2 + 3.0 * seed.z * seed.z) * life * flicker * uAmount;
}`;

const emberFrag = /* glsl */ `
varying vec3 vCol;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = exp(-dot(d, d) * 14.0);
  gl_FragColor = vec4(vCol * a, 1.0);
}`;

const ashVert = /* glsl */ `
attribute vec4 seed;
uniform float uTime, uAmount, uPixel;
varying float vA;
varying float vGlow;
void main() {
  float period = 9.0 + 7.0 * seed.z;
  float ph = fract(uTime / period + seed.w);
  vec3 p = vec3((seed.x - 0.5) * 18.0, 11.0 * (1.0 - ph), mix(1.0, 11.0, seed.y));
  // Flutter and the wind.
  p.x += sin(uTime * 1.6 + seed.w * 60.0) * 0.18 + ph * 1.5;
  p.z += cos(uTime * 1.3 + seed.x * 45.0) * 0.12;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.2, (0.025 + 0.035 * seed.z) * uPixel / -mv.z);
  vA = 0.8 * uAmount * smoothstep(0.0, 0.08, ph) * (1.0 - smoothstep(0.9, 1.0, ph)); // (smoothstep needs its edges in order)
  vGlow = step(0.93, fract(seed.z * 13.7)) * uAmount; // a few still smoulder
}`;

const ashFrag = /* glsl */ `
varying float vA;
varying float vGlow;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = (1.0 - smoothstep(0.12, 0.25, length(d * vec2(1.0, 1.6)))) * vA; // a flake, not a dot
  gl_FragColor = vec4(vec3(0.05, 0.045, 0.045) + vec3(1.2, 0.3, 0.04) * vGlow, a);
}`;

export function createParticles() {
  const uniforms = { uTime: { value: 0 }, uAmount: { value: 0 }, uPixel: { value: 1000 } };
  const ashUniforms = { uTime: uniforms.uTime, uAmount: { value: 0 }, uPixel: uniforms.uPixel };
  const embers = new THREE.Points(
    seeds(520, 7),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: emberVert,
      fragmentShader: emberFrag,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      transparent: true,
    }),
  );
  const ash = new THREE.Points(
    seeds(2200, 11),
    new THREE.ShaderMaterial({
      uniforms: ashUniforms,
      vertexShader: ashVert,
      fragmentShader: ashFrag,
      depthTest: false,
      depthWrite: false,
      transparent: true,
    }),
  );
  ash.renderOrder = 0;
  embers.renderOrder = 1; // embers over ash
  const scene = new THREE.Scene();
  scene.add(ash, embers);
  return {
    scene,
    /** t: seconds; pixel: screen height in pixels / (2 tan(fov/2)). */
    update(t, pixel) {
      uniforms.uTime.value = t;
      uniforms.uPixel.value = pixel;
      uniforms.uAmount.value = smooth(3.0, 7.0, t);
      ashUniforms.uAmount.value = smooth(3.5, 8.0, t);
    },
    dispose() {
      for (const p of [embers, ash]) {
        p.geometry.dispose();
        p.material.dispose();
      }
    },
  };
}
