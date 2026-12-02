// DEMO ONLY (see demo/ITERATIONS.md). The closing title: 3D text reading
// "NUKING THE COMPETITION" that rises out of the dust as the cloud fades.
//
// How it's built:
// - TextGeometry turns each glyph's outline (from a typeface JSON font) into
//   a flat shape, then extrudes it into a solid ("depth") and rounds the
//   edges with a bevel. The bevel matters most: a flat-faced extrusion has
//   sharp 90-degree edges that catch no light, while a bevel gives every
//   letter a slanted rim that reflects the fireball's glow, which is what
//   makes text read as a 3D object rather than a sticker.
// - Two materials: TextGeometry puts the letter faces in group 0 and the
//   sides and bevel in group 1, so each can have its own material. The faces
//   glow ember orange (emissive, like hot metal), the sides are darker,
//   shinier metal that mostly reflects the scene around it.
// - The text is drawn into its own HDR render target. The composite pass
//   then lays it over the explosion, using the smoke's transparency in front
//   of the text (from the volume pass), so dust in front of the letters
//   really hides them as they rise. Bright edges go on to the bloom pass.

import * as THREE from 'three';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';
import fontData from './fonts/inter-display-black.typeface.json';

export const TITLE_LINES = ['NUKING THE', 'COMPETITION'];
export const TITLE_START = 10.0;
const LINE_GAP = 1.22; // line spacing, in letter heights

const smooth = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const easeOut = (x) => 1 - Math.pow(1 - Math.min(Math.max(x, 0), 1), 3);

/** The title's animation over time, as plain numbers. */
export function titleParams(t) {
  const s = t - TITLE_START;
  return {
    on: s > -0.2,
    opacity: smooth(0.0, 0.7, s),
    rise: easeOut(s / 1.4), // 0: below the ground, 1: in place
    grow: 0.84 + 0.16 * easeOut(s / 1.4),
    // Gentle float: a slow bob and a slight sway once it's up.
    bob: Math.sin(s * 1.9) * 0.035 * smooth(0.6, 1.6, s),
    yaw: Math.sin(s * 1.15 + 0.4) * 0.07 * smooth(0.3, 1.6, s),
    roll: Math.sin(s * 0.9 + 1.3) * 0.012,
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
        c = mix(c, vec3(0.16, 0.06, 0.03), smoothstep(0.0, -0.4, up)); // scorched ground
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
  const title = new THREE.Group();
  const lines = new THREE.Group();
  title.add(lines);
  let width = 0;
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
    width = Math.max(width, bb.max.x - bb.min.x);
    lines.add(new THREE.Mesh(geo, [face, side]));
  });
  // Pivot in the middle of the block of text.
  const box = new THREE.Box3().setFromObject(lines);
  const height = box.max.y - box.min.y;
  lines.position.y = -(box.max.y + box.min.y) / 2;
  scene.add(title);

  // Lights: the fireball/cap behind and above (a warm rim on the bevels),
  // and glowing dust below and in front (an orange underlight), plus a dim
  // purple-and-orange ambient from the sky and the burning ground.
  const capLight = new THREE.DirectionalLight(new THREE.Color(1.0, 0.45, 0.12), 3.0);
  const dustLight = new THREE.DirectionalLight(new THREE.Color(1.0, 0.3, 0.06), 1.2);
  const hemi = new THREE.HemisphereLight(new THREE.Color(0.18, 0.1, 0.16), new THREE.Color(0.5, 0.18, 0.05), 0.6);
  scene.add(capLight, capLight.target, dustLight, dustLight.target, hemi);

  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  let cleared = false; // the target holds no title
  const plane = new THREE.Vector4(); // the text's plane, for the volume pass
  const groundPoint = new THREE.Vector3(); // where it breaks through the ground

  const tmp = new THREE.Vector3();
  /**
   * Place and animate the title for time t. base: the unshaken camera (so
   * the layout doesn't jitter), view: the camera used for drawing.
   */
  function update(t, base, aspect, glow) {
    const p = titleParams(t);
    title.visible = p.on;
    if (!p.on) return p;
    // Layout: centred low in the frame, about 9.5 km from the camera (in
    // front of the stem, inside the dust skirt), sized to fit the screen.
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(base.fov) / 2);
    const fw = base.getWorldDirection(new THREE.Vector3());
    const right = new THREE.Vector3().crossVectors(fw, base.up).normalize();
    const up = new THREE.Vector3().crossVectors(right, fw);
    const dir = fw.clone().addScaledVector(up, -0.2 * tanHalf).normalize();
    const dist = (5.5 - base.position.z) / dir.z;
    const pos = base.position.clone().addScaledVector(dir, dist);
    const depth = dist * dir.dot(fw);
    const halfH = depth * tanHalf, halfW = halfH * aspect;
    const s = Math.min((1.7 * halfW) / width, (0.62 * halfH) / height) * p.grow;
    title.scale.setScalar(s);
    // Start with the top of the text at the ground, then rise into place.
    const lift = (1 - p.rise) * (pos.y + height * s * 0.5 + 0.1);
    title.position.copy(pos).addScaledVector(up, p.bob * height * s);
    title.position.y -= lift;
    title.lookAt(base.position); // face the camera
    title.rotateY(p.yaw);
    title.rotateZ(p.roll);
    face.opacity = side.opacity = p.opacity;
    // Slow ember flicker, and the fireball light fading with the glow.
    face.emissiveIntensity = 1.1 * (0.93 + 0.07 * Math.sin(t * 7.3) * Math.sin(t * 3.1 + 1.0));
    capLight.intensity = 1.0 + 1.5 * glow;
    capLight.position.set(0, 9, -6);
    dustLight.position.copy(pos).add(tmp.set(0, -4, 6));
    dustLight.target.position.copy(pos);
    capLight.target.position.copy(pos);
    // The plane the letters sit in (normal toward the camera).
    const n = tmp.subVectors(base.position, title.position).normalize();
    plane.set(n.x, n.y, n.z, -n.dot(title.position));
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
      if (!title.visible && cleared) return;
      cleared = !title.visible;
      const prev = renderer.getClearAlpha();
      const prevColor = renderer.getClearColor(new THREE.Color());
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      if (title.visible) renderer.render(scene, view);
      renderer.setClearColor(prevColor, prev);
      renderer.setRenderTarget(null);
    },
    dispose() {
      lines.children.forEach((m) => m.geometry.dispose());
      face.emissiveMap.dispose();
      face.dispose();
      side.dispose();
      scene.environment.dispose();
      target.dispose();
    },
  };
}
