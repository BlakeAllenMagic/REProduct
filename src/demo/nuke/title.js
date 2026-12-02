// DEMO ONLY (see demo/ITERATIONS.md). The closing lockup: the G2CMI logo
// forming in the fallout, then 3D text reading "NUKING THE COMPETITION"
// rising out of the dust below it, held together as one unit.
//
// How it's built:
// - TextGeometry turns each glyph's outline (from a typeface JSON font) into
//   a flat shape, then extrudes it into a solid ("depth") and rounds the
//   edges with a bevel. The bevel matters most: a flat-faced extrusion has
//   sharp 90-degree edges that catch no light, while a bevel gives every
//   letter a slanted rim that reflects the fireball's glow, which is what
//   makes text read as a 3D object rather than a sticker.
// - The logo is the same idea from its own SVG (src/brand/logo-animated.svg):
//   SVGLoader turns its paths into shapes, ExtrudeGeometry gives them the
//   same depth and bevel as the letters (in the same world units), and they
//   use the same materials and lights, so logo and text read as one piece.
// - Two materials: extruded geometry puts the faces in group 0 and the
//   sides and bevel in group 1, so each can have its own material. The faces
//   glow ember orange (emissive, like hot metal), the sides are darker,
//   shinier metal that mostly reflects the scene around it.
// - The logo condenses out of the cloud: embers and dark smoke, each one
//   flying from the fallout to a point on the logo's face, while the solid
//   logo fades in glowing hot and cools to ember orange.
// - Everything is drawn into its own HDR render target. The composite pass
//   then lays it over the explosion, using the smoke's transparency in front
//   of it (from the volume pass), so dust in front of the letters really
//   hides them as they rise. Bright edges go on to the bloom pass.

import * as THREE from 'three';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js';
import { mergeGroups } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import logoSvg from '../../brand/logo-animated.svg?raw';
import fontData from './fonts/inter-display-black.typeface.json';

export const TITLE_LINES = ['NUKING THE', 'COMPETITION'];
/** The logo starts condensing out of the fallout (seconds). */
export const LOGO_START = 8.0;
/** The text starts rising in below it. */
export const TITLE_START = 9.35;
/** The end: the text is in place by about 10.75 s, then a 3 s hold. */
export const LOCKUP_END = 13.8;
const LINE_GAP = 1.22; // line spacing, in letter heights
const LOGO_WIDTH = 0.6; // the logo's width, as a share of the text's
const LOGO_GAP = 0.5; // space between logo and text, in letter heights

const smooth = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const easeOut = (x) => 1 - Math.pow(1 - Math.min(Math.max(x, 0), 1), 3);

/** The lockup's animation over time, as plain numbers. */
export function titleParams(t) {
  const l = t - LOGO_START;
  const s = t - TITLE_START;
  return {
    on: l > -0.05,
    // Logo: embers and smoke fly in over ~1.2 s; the solid logo fades in as
    // they arrive, white-hot at first, cooling to ember orange.
    converge: l,
    logo: smooth(0.5, 1.1, l),
    logoHeat: smooth(0.45, 0.85, l) * (1 - smooth(0.9, 1.8, l)),
    haze: smooth(0.2, 1.0, l),
    // Text: rises out of the dust below the logo.
    textOn: s > -0.05,
    opacity: smooth(0.0, 0.7, s),
    rise: easeOut(s / 1.4), // 0: below the ground, 1: in place
    grow: 0.84 + 0.16 * easeOut(s / 1.4),
    // Gentle float of the whole lockup once the logo has formed.
    bob: Math.sin(l * 1.9) * 0.02 * smooth(1.0, 2.5, l),
    yaw: Math.sin(l * 1.15 + 0.4) * 0.05 * smooth(1.0, 2.5, l),
    roll: Math.sin(l * 0.9 + 1.3) * 0.008 * smooth(1.0, 2.5, l),
    // Ripple on the ground where the letters break through.
    ring: s > 0.05 ? 2.6 * Math.pow(s - 0.05, 0.7) : 0,
    ringStrength: smooth(0.05, 0.25, s) * (1 - smooth(0.8, 2.0, s)),
  };
}

// A tiny "sky" for the metal to reflect: dark purple above, a dull red-orange
// horizon and a bright orange patch toward the fireball. Turned into a
// prefiltered environment map (PMREM), which is how Three.js's standard
// material gets realistic blurry reflections on rough metal.
function makeEnvironment(renderer) {
  const scene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        float up = vDir.y;
        vec3 c = mix(vec3(0.5, 0.16, 0.05), vec3(0.05, 0.03, 0.06), smoothstep(-0.05, 0.6, up));
        c = mix(c, vec3(0.16, 0.06, 0.03), 1.0 - smoothstep(-0.4, 0.0, up)); // scorched ground
        // The fireball: up and behind the text (toward -z).
        float g = max(dot(vDir, normalize(vec3(0.0, 0.55, -1.0))), 0.0);
        c += vec3(1.0, 0.38, 0.08) * (pow(g, 8.0) * 1.6 + pow(g, 60.0) * 3.0);
        // Glowing dust low in front (toward the camera), lit from below.
        float f = max(dot(vDir, normalize(vec3(0.0, -0.15, 1.0))), 0.0);
        c += vec3(0.9, 0.3, 0.06) * pow(f, 6.0) * 1.2;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), mat));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(scene, 0.02).texture;
  pmrem.dispose();
  mat.dispose();
  return env;
}

// Hot-metal texture for the letter faces: mostly glowing orange with darker,
// cooler patches and a few brighter veins, like metal pulled from a forge.
// TextGeometry gives the faces UVs equal to their x/y position in letter
// units, so a tiling texture lays across the words evenly.
function emberTexture() {
  const N = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(N, N);
  // Tileable value noise, a few octaves.
  const grid = (g, seed) => {
    const v = new Float32Array(g * g);
    let s = seed;
    for (let i = 0; i < v.length; i++) {
      s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
      v[i] = s / 4294967296;
    }
    return (x, y) => {
      const fx = (x / N) * g, fy = (y / N) * g;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const tx = fx - x0, ty = fy - y0;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const at = (i, j) => v[((j % g) * g) + (i % g)];
      const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
      const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
      return a + (b - a) * sy;
    };
  };
  const o1 = grid(4, 3), o2 = grid(8, 5), o3 = grid(16, 9), o4 = grid(32, 13);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const n = o1(x, y) * 0.5 + o2(x, y) * 0.25 + o3(x, y) * 0.15 + o4(x, y) * 0.1;
      const vein = Math.pow(1 - Math.abs(o2(x, y) * 2 - 1), 8); // thin bright lines
      const k = Math.min(1, 0.45 + 0.75 * Math.pow(n, 1.4) + 0.5 * vein);
      const i = (y * N + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(k * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(0.45, 0.45);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// The logo's outlines from its SVG, as Three.js shapes (in SVG units, y
// down). Filled paths come straight from SVGLoader; the frame is a stroked
// rectangle, so it becomes a rectangle with a rectangular hole.
// Navy parts and grey parts are kept apart so they can glow differently.
function logoShapes() {
  const navy = [], grey = [];
  for (const path of new SVGLoader().parse(logoSvg).paths) {
    const style = path.userData.style;
    if (style.fill && style.fill !== 'none') {
      (style.fill.toLowerCase() === '#a8aaad' ? grey : navy).push(...SVGLoader.createShapes(path));
    } else if (style.stroke && style.stroke !== 'none') {
      const w = style.strokeWidth / 2;
      const pts = path.subPaths[0].getPoints();
      const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const rect = (a, b, c, d) => new THREE.Path([new THREE.Vector2(a, b), new THREE.Vector2(c, b), new THREE.Vector2(c, d), new THREE.Vector2(a, d)]);
      const frame = new THREE.Shape(rect(x0 - w, y0 - w, x1 + w, y1 + w).getPoints());
      frame.holes.push(rect(x0 + w, y0 + w, x1 - w, y1 - w));
      navy.push(frame);
    }
  }
  return { navy, grey };
}

// Random points on the logo's front faces (area-weighted), in the mesh's
// own coordinates: the targets the embers and smoke fly to.
function sampleFront(geo, n, rnd) {
  const pos = geo.attributes.position;
  const cap = geo.groups[0]; // faces (front and back caps)
  let zMax = -Infinity;
  for (let i = cap.start; i < cap.start + cap.count; i++) zMax = Math.max(zMax, pos.getZ(i));
  const tris = [], areas = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let total = 0;
  for (let i = cap.start; i < cap.start + cap.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    if (a.z < zMax - 1e-3) continue; // back cap
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    const area = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
    total += area;
    tris.push(i);
    areas.push(total);
  }
  const out = [];
  for (let k = 0; k < n; k++) {
    const r = rnd() * total;
    let lo = 0, hi = areas.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (areas[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    const i = tris[lo];
    let u = rnd(), v = rnd();
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    out.push(a.clone().addScaledVector(b.clone().sub(a), u).addScaledVector(c.clone().sub(a), v));
  }
  return out;
}

// Embers and smoke condensing into the logo. Each particle has a target on
// the logo's face (in the logo group's coordinates) and a start out in the
// fallout, mostly behind it (toward the cloud) and above; the vertex shader
// flies it along a curved path with its own delay, so any frame can be drawn
// on its own. Embers are additive and brighter than white (they bloom);
// smoke is dark and soft and arrives a little earlier, like the cloud
// thickening into the shape.
const convergeVert = /* glsl */ `
attribute vec3 target;
attribute vec4 seed;
uniform float uT, uPx, uScale, uSmoke;
varying float vA;
varying float vHot;
void main() {
  float delay = seed.x * 0.4 - uSmoke * 0.15;
  float dur = 0.55 + 0.4 * seed.y;
  float k = clamp((uT - delay) / dur, 0.0, 1.0);
  float e = k * k * (3.0 - 2.0 * k);
  // Start: out in the fallout, behind the logo and above, spread wide.
  float ang = seed.z * 6.2832;
  vec3 start = target + vec3(cos(ang) * (1.2 + 2.2 * seed.w), 0.6 + 1.8 * seed.y + sin(ang) * 0.8, -2.0 - 3.0 * seed.w);
  // Curved path: a sideways swing that dies away as it arrives.
  vec3 side = vec3(-sin(ang), cos(ang) * 0.5, 0.0) * (1.5 + seed.x) * (1.0 - e) * e * 2.0;
  vec3 p = mix(start, target, e) + side;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float size = mix(0.05 + 0.05 * seed.y, 0.9 + 0.8 * seed.w, uSmoke) * (1.0 - 0.5 * e);
  gl_PointSize = max(1.5, size * uScale * uPx / -mv.z);
  // Visible from its start until just after it lands (the solid takes over).
  // Materialises out of the fallout as it gets closer, gone just after it
  // lands (the solid logo takes over).
  vA = step(delay, uT) * smoothstep(0.0, 0.55, k) * (1.0 - smoothstep(0.9, 1.0, k) * smoothstep(0.0, 0.4, uT - delay - dur));
  vHot = e;
}`;
const convergeFrag = /* glsl */ `
uniform float uSmoke;
varying float vA;
varying float vHot;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = dot(d, d);
  if (uSmoke > 0.5) {
    gl_FragColor = vec4(vec3(0.03, 0.025, 0.025), exp(-r * 7.0) * vA * 0.1);
  } else {
    vec3 c = mix(vec3(1.0, 0.35, 0.05), vec3(1.0, 0.78, 0.4), vHot);
    gl_FragColor = vec4(c * exp(-r * 14.0) * vA * 2.2, 0.0);
  }
}`;

function convergeParticles(targets, smoke, seedSalt) {
  const n = targets.length;
  const tgt = new Float32Array(n * 3), seed = new Float32Array(n * 4);
  let s = seedSalt;
  const rnd = () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    return s / 4294967296;
  };
  targets.forEach((v, i) => {
    tgt.set([v.x, v.y, v.z], i * 3);
    seed.set([rnd(), rnd(), rnd(), rnd()], i * 4);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('target', new THREE.BufferAttribute(tgt, 3));
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 }, uPx: { value: 500 }, uScale: { value: 1 }, uSmoke: { value: smoke ? 1 : 0 } },
    vertexShader: convergeVert,
    fragmentShader: convergeFrag,
    blending: smoke ? THREE.NormalBlending : THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: false,
  });
  if (!smoke) {
    // Add light, but leave the target's alpha alone: alpha there means
    // "covers the scene behind" (the composite darkens by it), and an ember
    // is light, not cover. (Three.js's AdditiveBlending adds to alpha too,
    // which made every ember a black dot before it brightened.)
    mat.blending = THREE.CustomBlending;
    mat.blendEquation = THREE.AddEquation;
    mat.blendSrc = THREE.OneFactor;
    mat.blendDst = THREE.OneFactor;
    mat.blendSrcAlpha = THREE.ZeroFactor;
    mat.blendDstAlpha = THREE.OneFactor;
  }
  const pts = new THREE.Points(g, mat);
  pts.renderOrder = smoke ? 1 : 3;
  return pts;
}

// A soft dark haze behind the logo, so it stays legible over the bright,
// busy cloud: a rounded rectangle of darkness fading out at the edges.
function backingHaze(w, h) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uA: { value: 0 } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uA;
      varying vec2 vUv;
      void main() {
        vec2 d = abs(vUv - 0.5) * 2.0;          // 0 in the middle, 1 at the edges
        float r = length(max(d - 0.55, 0.0)) / 0.45; // rounded-rectangle falloff
        float a = (1.0 - smoothstep(0.0, 1.0, r)) * uA;
        gl_FragColor = vec4(0.0, 0.0, 0.0, a);
      }`,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  mesh.renderOrder = 0;
  return mesh;
}

const tmpColor = new THREE.Color();

// ExtrudeGeometry, with its texture coordinates scaled from SVG units to the
// text's units, so the hot-metal texture has the same grain on the logo as
// on the letters (its UVs are the shape's x / y position).
class ExtrudeGeometryFixed extends THREE.ExtrudeGeometry {
  constructor(shapes, options, k) {
    super(shapes, options);
    const uv = this.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * k, uv.getY(i) * k);
  }
}

export function createTitle(renderer) {
  const font = new FontLoader().parse(fontData);
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0); // hide anything below y = 0
  renderer.localClippingEnabled = true;

  // Faces: hot, glowing metal. Emissive is light the surface gives off by
  // itself (unaffected by lights), so the letters stay readable whatever is
  // behind them; metalness/roughness still add reflections on top.
  const face = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0.3, 0.11, 0.04),
    metalness: 0.6,
    roughness: 0.55,
    emissive: new THREE.Color(1.0, 0.26, 0.03),
    emissiveMap: emberTexture(),
    emissiveIntensity: 1.1,
    transparent: true,
    clippingPlanes: [ground],
  });
  // Sides and bevel: darker, shinier metal, a dim inner glow. Mostly
  // reflections, so the rims light up orange where they face the fireball.
  const side = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0.55, 0.32, 0.18),
    metalness: 1.0,
    roughness: 0.42,
    emissive: new THREE.Color(0.7, 0.16, 0.03),
    emissiveIntensity: 0.45,
    transparent: true,
    clippingPlanes: [ground],
  });

  const scene = new THREE.Scene();
  scene.environment = makeEnvironment(renderer);
  const lockup = new THREE.Group(); // logo and text, placed and floated together
  const lines = new THREE.Group(); // the text, which rises in on its own
  const logoGroup = new THREE.Group();
  lockup.add(logoGroup, lines);

  // Text: two centred lines.
  let textWidth = 0;
  TITLE_LINES.forEach((text, i) => {
    const geo = new TextGeometry(text, {
      font,
      size: 1, // cap height about 0.73: Inter's capitals are 73% of the em
      depth: 0.24, // extrusion depth (called "height" in older Three.js)
      curveSegments: 6, // points per curve: smooth enough at this size
      bevelEnabled: true,
      bevelThickness: 0.06, // how far the bevel reaches front and back
      bevelSize: 0.035, // how far it reaches outward from the outline
      bevelSegments: 4, // rounded, not a single chamfer, so highlights roll
    });
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    geo.translate(-(bb.max.x + bb.min.x) / 2, -i * LINE_GAP, -(bb.max.z + bb.min.z) / 2);
    textWidth = Math.max(textWidth, bb.max.x - bb.min.x);
    // One draw per material, not one per letter (see mergeGroups below).
    lines.add(new THREE.Mesh(mergeGroups(geo), [face, side]));
  });
  const tb = new THREE.Box3().setFromObject(lines);
  const textHeight = tb.max.y - tb.min.y;
  const textMid = (tb.max.y + tb.min.y) / 2;

  // Logo: the SVG's shapes extruded with the text's depth and bevel. The
  // SVG is 360 x 176 units; k converts them to the text's units, and the
  // extrusion settings are divided by k so the solid has the same depth and
  // bevel in the world as the letters. scale.y = -1 turns SVG's y-down
  // upright (Three.js flips the face winding for mirrored objects itself).
  const logoW = textWidth * LOGO_WIDTH, k = logoW / 360, logoH = 176 * k;
  const logoFace = face.clone(), logoSide = side.clone();
  const greyFace = face.clone(); // the grey parts: a hotter, yellower glow, so the two tones still read
  greyFace.emissive = new THREE.Color(1.0, 0.5, 0.12);
  const logoMats = [logoFace, logoSide, greyFace];
  const extrude = { depth: 0.24 / k, curveSegments: 5, bevelEnabled: true, bevelThickness: 0.06 / k, bevelSize: 0.035 / k, bevelSegments: 4 };
  const { navy, grey } = logoShapes();
  const logoMeshes = [];
  for (const [shapes, faceMat] of [[navy, logoFace], [grey, greyFace]]) {
    const geo = new ExtrudeGeometryFixed(shapes, extrude, k);
    const mesh = new THREE.Mesh(geo, [faceMat, logoSide]);
    mesh.scale.set(k, -k, k);
    mesh.position.set(-180 * k, 88 * k, -0.12);
    mesh.updateMatrix();
    logoGroup.add(mesh);
    logoMeshes.push(mesh);
  }
  // Ember and smoke targets: points on the logo's face, in logoGroup units.
  let rs = 7;
  const rnd = () => {
    rs = (Math.imul(rs ^ (rs >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    return rs / 4294967296;
  };
  const targetsFor = (n) => {
    const out = [];
    for (const [i, mesh] of logoMeshes.entries()) {
      const share = i === 0 ? 0.62 : 0.38; // roughly the two parts' areas
      for (const v of sampleFront(mesh.geometry, Math.round(n * share), rnd)) out.push(v.applyMatrix4(mesh.matrix));
    }
    return out;
  };
  const embers = convergeParticles(targetsFor(2400), false, 11);
  const smoke = convergeParticles(targetsFor(450), true, 23);
  // Extruded geometry has a face group and a side group per letter / per
  // shape (dozens of draw calls); merge them into one per material: 2 draws
  // per mesh. Done after sampling the targets, which reads the face group.
  for (const m of logoMeshes) m.geometry = mergeGroups(m.geometry);
  const haze = backingHaze(logoW * 1.5, logoH * 1.9);
  haze.position.z = -0.6;
  logoGroup.add(haze, smoke, embers);

  // Layout (text units): logo on top, a gap, then the two lines.
  const lockupHeight = logoH + LOGO_GAP + textHeight;
  const logoY = lockupHeight / 2 - logoH / 2;
  const textY = -lockupHeight / 2 + textHeight / 2;
  logoGroup.position.y = logoY;
  const lockupWidth = Math.max(textWidth, logoW);
  scene.add(lockup);

  // Lights: the fireball/cap behind and above (a warm rim on the bevels),
  // and glowing dust below and in front (an orange underlight), plus a dim
  // purple-and-orange ambient from the sky and the burning ground. Logo and
  // text share them, so both are lit by the same fire.
  const capLight = new THREE.DirectionalLight(new THREE.Color(1.0, 0.45, 0.12), 3.0);
  const dustLight = new THREE.DirectionalLight(new THREE.Color(1.0, 0.3, 0.06), 1.2);
  const hemi = new THREE.HemisphereLight(new THREE.Color(0.18, 0.1, 0.16), new THREE.Color(0.5, 0.18, 0.05), 0.6);
  scene.add(capLight, capLight.target, dustLight, dustLight.target, hemi);

  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  let cleared = false; // the target holds no title
  const plane = new THREE.Vector4(); // the lockup's plane, for the volume pass
  const groundPoint = new THREE.Vector3(); // where the text breaks through the ground

  // Reused every frame.
  const tmp = new THREE.Vector3(), fw = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();
  const dir = new THREE.Vector3(), pos = new THREE.Vector3();
  const hotEmissive = new THREE.Color(1.0, 0.75, 0.4), emberEmissive = new THREE.Color(1.0, 0.26, 0.03);
  const greyEmissive = new THREE.Color(1.0, 0.5, 0.12);
  /**
   * Place and animate the lockup for time t. base: the unshaken camera (so
   * the layout doesn't jitter).
   */
  function update(t, base, aspect, glow, pixelHeight) {
    const p = titleParams(t);
    lockup.visible = p.on;
    if (!p.on) return p;
    // Layout: centred a little below the middle of the frame, about 9.5 km
    // from the camera (in front of the stem, inside the dust skirt), sized
    // to fit the screen.
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(base.fov) / 2);
    base.getWorldDirection(fw);
    right.crossVectors(fw, base.up).normalize();
    up.crossVectors(right, fw);
    dir.copy(fw).addScaledVector(up, -0.06 * tanHalf).normalize();
    const dist = (5.5 - base.position.z) / dir.z;
    pos.copy(base.position).addScaledVector(dir, dist);
    const depth = dist * dir.dot(fw);
    const halfH = depth * tanHalf, halfW = halfH * aspect;
    const s = Math.min((1.7 * halfW) / lockupWidth, (1.1 * halfH) / lockupHeight);
    lockup.scale.setScalar(s);
    lockup.position.copy(pos).addScaledVector(up, p.bob * lockupHeight * s);
    lockup.lookAt(base.position); // face the camera
    lockup.rotateY(p.yaw);
    lockup.rotateZ(p.roll);

    // Logo: condensing embers and smoke, then the solid, hot then cooling.
    for (const pts of [embers, smoke]) {
      const u = pts.material.uniforms;
      u.uT.value = p.converge;
      u.uScale.value = s;
      u.uPx.value = pixelHeight / (2 * tanHalf);
    }
    embers.visible = smoke.visible = p.converge < 1.8;
    for (const m of logoMats) m.opacity = p.logo;
    logoFace.emissive.copy(emberEmissive).lerp(hotEmissive, p.logoHeat);
    greyFace.emissive.copy(greyEmissive).lerp(hotEmissive, p.logoHeat);
    const flicker = 0.93 + 0.07 * Math.sin(t * 7.3) * Math.sin(t * 3.1 + 1.0);
    logoFace.emissiveIntensity = greyFace.emissiveIntensity = 1.1 * flicker * (1 + 0.8 * p.logoHeat);
    haze.material.uniforms.uA.value = 0.5 * p.haze;

    // Text: rises from below the ground into its place under the logo.
    lines.visible = p.textOn;
    lines.scale.setScalar(p.grow);
    const textWorldY = pos.y + textY * s; // its centre's height once in place
    const lift = (1 - p.rise) * (textWorldY + textHeight * s * 0.5 + 0.1);
    lines.position.y = textY - textMid * p.grow - lift / s;
    face.opacity = side.opacity = p.opacity;
    face.emissiveIntensity = 1.1 * flicker;

    // The fireball light fading with the glow.
    capLight.intensity = 1.0 + 1.5 * glow;
    capLight.position.set(0, 9, -6);
    dustLight.position.copy(pos).add(tmp.set(0, -4, 6));
    dustLight.target.position.copy(pos);
    capLight.target.position.copy(pos);
    // The plane the lockup sits in (normal toward the camera).
    const n = tmp.subVectors(base.position, lockup.position).normalize();
    plane.set(n.x, n.y, n.z, -n.dot(lockup.position));
    groundPoint.set(pos.x, 0, pos.z);
    return p;
  }

  return {
    scene,
    target,
    plane,
    groundPoint,
    update,
    setSize(w, h) {
      if (w !== target.width || h !== target.height) cleared = false; // resized: contents undefined
      target.setSize(w, h);
    },
    render(view) {
      // Nothing to draw and already clear: skip (clearing a full-screen
      // multisampled target every frame costs GPU time for nothing).
      if (!lockup.visible && cleared) return;
      cleared = !lockup.visible;
      const prev = renderer.getClearAlpha();
      const prevColor = renderer.getClearColor(tmpColor);
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      if (lockup.visible) renderer.render(scene, view);
      renderer.setClearColor(prevColor, prev);
      renderer.setRenderTarget(null);
    },
    dispose() {
      lines.children.forEach((m) => m.geometry.dispose());
      logoMeshes.forEach((m) => m.geometry.dispose());
      for (const o of [embers, smoke, haze]) {
        o.geometry.dispose();
        o.material.dispose();
      }
      face.emissiveMap.dispose();
      for (const m of [face, side, ...logoMats]) m.dispose();
      scene.environment.dispose();
      target.dispose();
    },
  };
}
