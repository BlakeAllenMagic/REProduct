// DEMO ONLY (see demo/ITERATIONS.md, part 3). The logo intro turns into the
// detonation in one continuous shot.
//
// The trick for "no cut": at the moment of handover the WebGL canvas takes
// over showing exactly what the page showed (the background, the white card
// with its shadow, the finished logo). Those are redrawn here, from the real
// layout, into two textures:
//   plate: the whole screen as the intro shows it (background, card, logo)
//   ink:   the logo alone, on transparent, with a margin (for its glow)
// From then on, the final pass (handoffFrag in shaders.js) heats the logo,
// lights the flash behind it, washes it out and fades to the explosion,
// while the camera that films the explosion starts aimed so the detonation
// point is exactly where the logo's centre was.

import * as THREE from 'three';
import logoSvg from '../../brand/logo-animated.svg?raw';
import { timed } from './debug.js';

/** Seconds of transition before the detonation (t = 0): the logo heating up. */
export const PRE = 0.6;

const smooth = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * The transition's timeline. t is the detonation's clock: negative while
 * the logo heats up, 0 at the flash.
 */
export function handoffParams(t) {
  return {
    on: t < 0.8,
    // 1. Heat: the logo's ink glows navy -> deep red -> orange -> white-hot,
    //    and the "camera" stops down (everything not glowing darkens), as
    //    it does for the explosion's own flash.
    heat: smooth(-0.6, -0.1, t),
    dim: smooth(-0.55, -0.05, t),
    shimmer: smooth(-0.45, -0.15, t) * (1 - smooth(0.0, 0.25, t)),
    // 2. Flash: light from the logo's centre, behind it (backlit), growing
    //    until it washes the logo out, then fading to the explosion.
    flash: smooth(-0.24, -0.02, t),
    flashR: 0.03 + 1.8 * smooth(-0.24, 0.05, t) ** 2,
    wash: smooth(-0.04, 0.03, t),
    cover: 1 - smooth(0.03, 0.5, t),
    // 4. Afterimage: a faint burned-in silhouette, about 4 frames at 60 fps.
    after: t > 0.04 ? Math.exp(-(((t - 0.1) / 0.03) ** 2)) : 0,
    // The film grade comes in while the logo heats, so both halves match.
    grade: smooth(-0.6, -0.1, t),
  };
}

function loadSvg(width, height) {
  // Our own file. width/height make the browser rasterize it sharp at this
  // size (an SVG without them may be drawn at 300 x 150 and scaled up).
  const svg = logoSvg.replace('<svg ', `<svg width="${width}" height="${height}" `);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return img.decode().then(() => img);
}

/**
 * Redraw the finished intro (box: the full-screen intro element, with the
 * card inside) at the canvas's pixel size. Returns what setHandoff needs.
 */
export async function prepareHandoff(box, pixelWidth, pixelHeight) {
  const plateEl = box.querySelector('.intro-plate');
  const logoEl = box.querySelector('svg');
  const boxRect = box.getBoundingClientRect();
  const s = pixelWidth / boxRect.width; // CSS px -> canvas px
  const plateRect = plateEl.getBoundingClientRect();
  const logoRect = logoEl.getBoundingClientRect();
  const px = (r) => ({
    x: (r.left - boxRect.left) * s,
    y: (r.top - boxRect.top) * s,
    w: r.width * s,
    h: r.height * s,
  });
  const plate = px(plateRect);
  const logo = px(logoRect);
  const img = await loadSvg(Math.round(logo.w), Math.round(logo.h));
  return timed('prepare-draw', () => drawHandoff(box, img, plate, logo, s, pixelWidth, pixelHeight));
}

function drawHandoff(box, img, plate, logo, s, pixelWidth, pixelHeight) {

  // The whole screen, as the intro shows it. Canvas shadowBlur 30 is the
  // same Gaussian as CSS's 30px box-shadow blur (sigma = 15 px both ways).
  const full = document.createElement('canvas');
  full.width = pixelWidth;
  full.height = pixelHeight;
  const ctx = full.getContext('2d');
  ctx.fillStyle = getComputedStyle(box).backgroundColor;
  ctx.fillRect(0, 0, pixelWidth, pixelHeight);
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.12)';
  ctx.shadowBlur = 30 * s;
  ctx.shadowOffsetY = 8 * s;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(plate.x, plate.y, plate.w, plate.h, 16 * s);
  ctx.fill();
  ctx.restore();
  ctx.drawImage(img, logo.x, logo.y, logo.w, logo.h);

  // The logo alone, with a transparent margin for the glow to spread into.
  const m = Math.round(logo.w * 0.12);
  const inkCanvas = document.createElement('canvas');
  inkCanvas.width = Math.round(logo.w) + 2 * m;
  inkCanvas.height = Math.round(logo.h) + 2 * m;
  inkCanvas.getContext('2d').drawImage(img, m, m, logo.w, logo.h);

  // Fragment start points: a grid over the logo's ink.
  const data = timed('prepare-getImageData', () => inkCanvas.getContext('2d').getImageData(0, 0, inkCanvas.width, inkCanvas.height).data);
  const step = Math.max(2, Math.round(logo.w / 170));
  const points = [];
  for (let y = 0; y < inkCanvas.height; y += step) {
    for (let x = 0; x < inkCanvas.width; x += step) {
      if (data[(y * inkCanvas.width + x) * 4 + 3] > 128) {
        // Screen UV, y up (WebGL's way round).
        points.push((logo.x - m + x) / pixelWidth, 1 - (logo.y - m + y) / pixelHeight);
      }
    }
  }

  const tex = (c) => {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.NoColorSpace; // display colours as drawn: the pass works in display space
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  };
  const inkTex = tex(inkCanvas);
  inkTex.generateMipmaps = true; // blurry levels = the glow
  inkTex.minFilter = THREE.LinearMipmapLinearFilter;
  const plateTex = tex(full);
  plateTex.generateMipmaps = false;
  plateTex.minFilter = THREE.LinearFilter;
  return {
    plate: plateTex,
    ink: inkTex,
    // The ink texture's rectangle in screen UV (x0, y0, x1, y1; y up).
    inkRect: [
      (logo.x - m) / pixelWidth,
      1 - (logo.y + logo.h + m) / pixelHeight,
      (logo.x + logo.w + m) / pixelWidth,
      1 - (logo.y - m) / pixelHeight,
    ],
    // The logo's centre in screen UV: where the detonation will be.
    center: [(logo.x + logo.w / 2) / pixelWidth, 1 - (logo.y + logo.h / 2) / pixelHeight],
    points: new Float32Array(points),
  };
}

// 3. Fragments: the logo's ink as glowing embers, pulled in a swirl into the
// fireball growing at the same spot. Points in screen space (no 3D camera):
// each knows its start (seed.xy) and works out where it is at time uT.
const fragVert = /* glsl */ `
attribute vec4 seed;   // xy: start (screen UV), z, w: random
uniform float uT;      // seconds since the flash
uniform vec2 uCenter;
uniform float uAspect, uPx;
varying float vA;
varying float vHeat;
void main() {
  float delay = seed.z * 0.12;
  float k = clamp((uT - delay) / (0.45 + 0.25 * seed.w), 0.0, 1.0);
  float e = k * k; // slow at first, then sucked in faster
  vec2 v = (seed.xy - uCenter) * vec2(uAspect, 1.0);
  // A brief outward kick from the blast, then the pull and a swirl.
  v *= (1.0 + 0.35 * sin(3.14159 * min(k * 2.5, 1.0)) * (1.0 - k)) * (1.0 - e);
  float a = e * (1.0 + 1.5 * seed.w) * (seed.z > 0.5 ? 1.0 : -1.0);
  v = mat2(cos(a), sin(a), -sin(a), cos(a)) * v;
  vec2 p = uCenter + v / vec2(uAspect, 1.0);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = uPx * (0.7 + 0.8 * seed.w) * (1.0 - 0.6 * e);
  vA = step(delay, uT) * (1.0 - smoothstep(0.7, 1.0, e)) * (1.0 - smoothstep(0.5, 0.75, uT));
  vHeat = e;
}`;

const fragFrag = /* glsl */ `
varying float vA;
varying float vHeat;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = exp(-dot(d, d) * 12.0) * vA;
  // Orange embers turning yellow-white as they fall into the heat.
  vec3 c = mix(vec3(1.0, 0.42, 0.08), vec3(1.0, 0.85, 0.55), vHeat);
  gl_FragColor = vec4(c * a * 1.2, 1.0);
}`;

export function createFragments(points) {
  const n = points.length / 2;
  const seed = new Float32Array(n * 4);
  let s = 12345;
  const rnd = () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < n; i++) {
    seed.set([points[i * 2], points[i * 2 + 1], rnd(), rnd()], i * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  const material = new THREE.ShaderMaterial({
    uniforms: { uT: { value: -1 }, uCenter: { value: new THREE.Vector2(0.5, 0.5) }, uAspect: { value: 1 }, uPx: { value: 4 } },
    vertexShader: fragVert,
    fragmentShader: fragFrag,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Points(g, material));
  return {
    scene,
    material,
    dispose() {
      g.dispose();
      material.dispose();
    },
  };
}
