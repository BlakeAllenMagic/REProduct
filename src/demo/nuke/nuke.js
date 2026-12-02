// DEMO ONLY (see demo/ITERATIONS.md). A ~14 s thermonuclear detonation in
// Three.js: volumetric fireball and cloud, HDR, bloom, ACES tone mapping,
// heat shimmer, camera shake, embers and ash, a film grade, and a closing 3D
// title (title.js) rising out of the dust.
//
// createNuke(canvas) returns { renderAt(t), play(onDone), stop(), dispose() }.
// renderAt(t) draws one frame at time t (seconds), which is what the frame
// tool (demo/nuke-frames.mjs) uses; play() runs it in real time.
//
// The timeline lives in params(t) below: plain numbers per phase, sent to the
// shader as uniforms. Tuning the look mostly means editing those curves.

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { makeNoiseTexture } from './noise.js';
import { compositeFrag, fullscreenVert, gradeFrag, handoffFrag, volumeFrag } from './shaders.js';
import { createTitle } from './title.js';
import { createParticles } from './particles.js';
import { createFragments, handoffParams } from './handoff.js';
import { noteFrame, setGLInfo, setPhase, timed } from './debug.js';

export const DURATION = 14; // the title rises at 10 s and holds for 3 s

const smooth = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

// Camera: 15 km away at the ground, looking up at the cloud.
const CAM_DIST = 15;
const SHOCK_ARRIVAL = Math.pow(CAM_DIST / 3.2, 1 / 0.75); // when the shock reaches the camera

/** Everything that changes over time, as plain numbers. */
export function params(t) {
  const R = 1.75 * (1 - Math.exp(-Math.pow(t / 0.45, 0.6))); // fireball radius: very fast at first, then slowing
  const rise = 6.6 * Math.pow(smooth(0.8, 12, t), 1.15) + 0.2 * Math.max(t - 12, 0); // buoyant rise
  const cy = 0.55 + R * 0.55 + rise;
  const torus = smooth(1.4, 4.6, t); // sphere -> toroidal cap
  const major = 0.5 + 1.9 * smooth(1.4, 11, t) + 1.3 * smooth(8, 12, t); // + anvil spread
  const minor = 0.85 + 0.85 * smooth(2, 11, t);
  const roll = 2.6 * (1 - Math.exp(-Math.max(t - 1.4, 0) / 4.5)); // roll angle, slowing down
  const dissipate = smooth(8, 12, t);
  const shockR = t > 0 ? 3.2 * Math.pow(t, 0.75) : 0;
  const skirtR = 7.2 * (1 - Math.exp(-Math.max(t - 0.25, 0) / 3.2));
  return {
    ball: [0, cy, 0, R],
    torus: [major, minor, torus, roll],
    stem: [0.5 + 0.25 * smooth(3, 10, t), cy - minor * 0.5, smooth(2.0, 4.2, t), t * 0.55],
    skirt: [skirtR, 0.3 + 0.7 * smooth(1, 9, t), smooth(0.25, 1.4, t), skirtR * 0.82],
    shock: [shockR, smooth(0.3, 0.6, t) * (1 - smooth(1.8, 3.4, t)), smooth(3.6, 5.2, t) * (1 - smooth(7.6, 9.8, t)), 1.8],
    ripple: smooth(0.1, 0.3, t) * (1 - smooth(5, 8, t)),
    // Cap glow decays slowly (time constant 7 s), so the underside and the
    // stem core still glow past 10 s.
    heat: [Math.exp(-t / 2.8), 0.75 * smooth(0.4, 1.8, t) * Math.exp(-Math.max(t - 2, 0) / 7), Math.exp(-t / 0.012), dissipate],
    glowI: 6 * Math.exp(-t / 0.5) + 1.6 * Math.exp(-t / 9), // the fireball as a light: slow decay
    red: smooth(2, 12, t), // the sky reddens as smoke and dust spread
    // Auto-exposure: the "camera" stops down for the flash, then recovers.
    // Stopped right down at first (like high-speed flash footage: dark sky,
    // a bright but readable fireball), opening up over the first ~2 s.
    exposure: 0.05 + 0.95 * Math.pow(smooth(0.04, 2.0, t), 0.8),
    bloom: 0.85 + 0.45 * Math.exp(-t / 0.5),
    shimmer: smooth(0.2, 0.8, t) * (1 - smooth(5, 9, t)),
    // Camera shake: a jolt at the flash, then the shock wave arriving.
    shake: 0.0025 * Math.exp(-t / 0.5) + (t > SHOCK_ARRIVAL ? 0.016 * Math.exp(-(t - SHOCK_ARRIVAL) / 0.7) : 0),
  };
}

/**
 * noiseData: the noise texture's bytes, built in a worker beforehand
 * (buildNoiseData() in noise.js); without it they're built here, which
 * blocks the page for about 0.3 s.
 */
export function createNuke(canvas, { pixelCap = 1920, noiseData } = {}) {
  const renderer = timed('webgl-context', () => new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }));
  renderer.info.autoReset = false; // counted per frame (the composer renders several times per frame)
  setGLInfo(renderer.extensions.has('KHR_parallel_shader_compile'));
  renderer.toneMapping = THREE.ACESFilmicToneMapping; // filmic highlight roll-off (OutputPass applies it)
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const noise = timed('noise-texture', () => makeNoiseTexture(noiseData));
  const quad = new THREE.PlaneGeometry(2, 2);
  const camera = new THREE.Camera(); // the shaders build their own rays
  // A real perspective camera matching the shader's rays, for the meshes
  // (title, particles). base: unshaken, for the title's layout.
  const view = new THREE.PerspectiveCamera(46, 16 / 9, 0.05, 100);
  const base = new THREE.PerspectiveCamera(46, 16 / 9, 0.05, 100);
  const title = timed('title-setup', () => createTitle(renderer));
  const particles = createParticles();

  const volumeMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: fullscreenVert,
    fragmentShader: volumeFrag,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uNoise: { value: noise },
      uTime: { value: 0 },
      uSeed: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uCamFw: { value: new THREE.Vector3() },
      uCamRight: { value: new THREE.Vector3() },
      uCamUp: { value: new THREE.Vector3() },
      uTanHalf: { value: Math.tan(THREE.MathUtils.degToRad(46) / 2) },
      uAspect: { value: 16 / 9 },
      uSunDir: { value: new THREE.Vector3(0.55, 0.55, 0.62).normalize() },
      uSteps: { value: 90 },
      uBall: { value: new THREE.Vector4() },
      uTorus: { value: new THREE.Vector4() },
      uStem: { value: new THREE.Vector4() },
      uSkirt: { value: new THREE.Vector4() },
      uShock: { value: new THREE.Vector4() },
      uHeat: { value: new THREE.Vector4() },
      uGlowCol: { value: new THREE.Color(1.0, 0.45, 0.14) },
      uGlowI: { value: 0 },
      uRed: { value: 0 },
      uTextPlane: { value: new THREE.Vector4(0, 0, 1, 1e5) },
      uTextRing: { value: new THREE.Vector4() },
    },
  });
  const volumeScene = new THREE.Scene();
  volumeScene.add(new THREE.Mesh(quad, volumeMat));
  // HDR target: half floats keep values far above 1.0 (the flash, the core),
  // which bloom and tone mapping need. Rendered at a fraction of full size.
  const volumeTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  volumeTarget.texture.minFilter = volumeTarget.texture.magFilter = THREE.LinearFilter;

  const composite = new ShaderPass(
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: fullscreenVert,
      fragmentShader: compositeFrag,
      uniforms: {
        tDiffuse: { value: null },
        tVolume: { value: volumeTarget.texture },
        uNoise: { value: noise },
        uTime: { value: 0 },
        uBallScreen: { value: new THREE.Vector3() },
        uShimmer: { value: 0 },
        uShockScreen: { value: new THREE.Vector3() },
        uShockRipple: { value: 0 },
        uAspect: { value: 16 / 9 },
        tTitle: { value: title.target.texture },
        uTitleOn: { value: 0 },
        uTexel: { value: new THREE.Vector2() },
        uRipple2: { value: new THREE.Vector4() },
      },
    }),
  );
  const composer = new EffectComposer(renderer); // half-float buffers by default
  composer.addPass(composite);
  const sparks = new RenderPass(particles.scene, view); // embers and ash, over the composite
  sparks.clear = false;
  composer.addPass(sparks);
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.85, 0.55, 1.0); // strength, radius, threshold
  composer.addPass(bloom);
  const outputPass = new OutputPass(); // ACES tone mapping + sRGB
  composer.addPass(outputPass);
  const grade = new ShaderPass(
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: fullscreenVert,
      fragmentShader: gradeFrag,
      uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        uAspect: { value: 16 / 9 },
        uCrush: { value: 0.04 },
        uSplit: { value: 1.3 },
        uVignette: { value: 0.45 },
        uGrain: { value: 0.045 },
        uStrength: { value: 1 },
      },
    }),
  );
  // The logo-to-detonation handover (handoff.js): display space, after tone
  // mapping, then the logo's fragments, then the grade over everything.
  const handoffPass = new ShaderPass(
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: fullscreenVert,
      fragmentShader: handoffFrag,
      uniforms: {
        tDiffuse: { value: null },
        tPlate: { value: null },
        tInk: { value: null },
        uNoise: { value: noise },
        uInkRect: { value: new THREE.Vector4() },
        uCenter: { value: new THREE.Vector2(0.5, 0.5) },
        uAspect: { value: 16 / 9 },
        uTime: { value: 0 },
        uHeat: { value: 0 },
        uDim: { value: 0 },
        uShimmer: { value: 0 },
        uFlash: { value: 0 },
        uFlashR: { value: 0 },
        uWash: { value: 0 },
        uCover: { value: 0 },
        uAfter: { value: 0 },
      },
    }),
  );
  handoffPass.enabled = false;
  composer.addPass(handoffPass);
  const fragPass = new RenderPass(new THREE.Scene(), camera);
  fragPass.clear = false;
  fragPass.enabled = false;
  composer.addPass(fragPass);
  composer.addPass(grade);
  let handoff = null; // set by setHandoff()
  let warming = false; // warmUp(): draw everything, hidden or not
  let fragments = null;
  // Where the detonation point sits on screen in the opening shot (UV, y
  // up): the logo's centre when coming from the intro, else the middle.
  const opening = new THREE.Vector2(0.5, 0.5);

  let width = 1, height = 1, scale = 0.5, sized = false;
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    const k = Math.min(1, pixelCap / Math.max(w, h)); // cap at about 1080p
    // Unchanged: nothing to do. (Setting a canvas's width, even to the same
    // value, throws its drawing buffer away and allocates a new one.)
    if (Math.round(w * k) === width && Math.round(h * k) === height && sized) return;
    sized = true;
    width = Math.round(w * k);
    height = Math.round(h * k);
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    composer.setSize(width, height);
    volumeTarget.setSize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    const aspect = width / height;
    volumeMat.uniforms.uAspect.value = aspect;
    composite.uniforms.uAspect.value = aspect;
    composite.uniforms.uTexel.value.set(1 / width, 1 / height);
    grade.uniforms.uAspect.value = aspect;
    title.setSize(width, height);
    for (const c of [view, base]) {
      c.aspect = aspect;
      c.updateProjectionMatrix();
    }
  }

  // Reused every frame (no garbage for the collector to clean up mid-shot).
  const fw = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();
  const pos = new THREE.Vector3(0, 0.12, CAM_DIST);
  const target = new THREE.Vector3(), tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  const WORLD_UP = new THREE.Vector3(0, 1, 0);
  const BURST = new THREE.Vector3(0, 0.75, 0), MAIN = new THREE.Vector3(0, 4.3, 0);
  function renderAt(clock, seed = clock) {
    const js0 = performance.now();
    renderer.info.reset();
    setPhase(clock < 0 ? 'transition' : 'explosion');
    // clock < 0: the handover before the detonation; the explosion itself
    // starts at 0 (and is hidden under the logo layer until then).
    const t = Math.max(clock, 0);
    const p = params(t);
    const u = volumeMat.uniforms;
    u.uTime.value = t;
    u.uSeed.value = (seed * 61.7) % 97;
    u.uBall.value.fromArray(p.ball);
    u.uTorus.value.fromArray(p.torus);
    u.uStem.value.fromArray(p.stem);
    u.uSkirt.value.fromArray(p.skirt);
    u.uShock.value.fromArray(p.shock);
    u.uHeat.value.fromArray(p.heat);
    u.uGlowI.value = p.glowI;
    u.uRed.value = p.red;

    // Camera: fixed position, aimed at the cloud; shake = a small, decaying
    // random rotation (deterministic in t, so captured frames repeat).
    // Opening shot: aimed so the detonation point is where the logo was,
    // then a slow tilt up to the main framing as the fireball rises (one
    // continuous camera move, no cut).
    const aspect = u.uAspect.value;
    const tanH = u.uTanHalf.value;
    const toBurst = tmp.subVectors(BURST, pos).normalize();
    const yawB = Math.atan2(toBurst.x, -toBurst.z), pitchB = Math.asin(toBurst.y);
    const yaw0 = yawB - Math.atan((opening.x * 2 - 1) * aspect * tanH);
    const pitch0 = pitchB - Math.atan((opening.y * 2 - 1) * tanH);
    const toMain = tmp.subVectors(MAIN, pos).normalize();
    const yaw1 = Math.atan2(toMain.x, -toMain.z), pitch1 = Math.asin(toMain.y);
    const k = smooth(0.35, 3.4, t);
    const yaw = yaw0 + (yaw1 - yaw0) * k, pitch = pitch0 + (pitch1 - pitch0) * k;
    target.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(CAM_DIST).add(pos);
    const jx = Math.sin(t * 71.3) * 0.6 + Math.sin(t * 37.1 + 1.7) * 0.4;
    const jy = Math.sin(t * 63.7 + 0.5) * 0.6 + Math.sin(t * 29.3 + 2.9) * 0.4;
    target.x += jx * p.shake * CAM_DIST;
    target.y += jy * p.shake * CAM_DIST;
    fw.subVectors(target, pos).normalize();
    right.crossVectors(fw, WORLD_UP).normalize();
    up.crossVectors(right, fw);
    u.uCamPos.value.copy(pos);
    u.uCamFw.value.copy(fw);
    u.uCamRight.value.copy(right);
    u.uCamUp.value.copy(up);
    view.position.copy(pos);
    view.lookAt(target);
    base.position.copy(pos);
    base.lookAt(MAIN);
    view.updateMatrixWorld();
    base.updateMatrixWorld();

    // Fireball's position on screen, for the heat shimmer mask.
    const b = tmp.set(p.ball[0], p.ball[1], p.ball[2]).sub(pos);
    const z = b.dot(fw);
    const tanHalf = u.uTanHalf.value;
    const sx = b.dot(right) / (z * tanHalf * u.uAspect.value), sy = b.dot(up) / (z * tanHalf);
    composite.uniforms.uBallScreen.value.set(sx * 0.5 + 0.5, sy * 0.5 + 0.5, (Math.max(p.ball[3], p.torus[0] + p.torus[1]) / (z * tanHalf)) * 0.5);
    composite.uniforms.uShimmer.value = p.shimmer;
    // Shock front on screen: the burst point and the shock sphere's radius.
    const burst = tmp.set(0, 0.5, 0).sub(pos);
    const zb = burst.dot(fw);
    composite.uniforms.uShockScreen.value.set(
      (burst.dot(right) / (zb * tanHalf * u.uAspect.value)) * 0.5 + 0.5,
      (burst.dot(up) / (zb * tanHalf)) * 0.5 + 0.5,
      (p.shock[0] / (zb * tanHalf)) * 0.5,
    );
    composite.uniforms.uShockRipple.value = p.ripple;
    composite.uniforms.uTime.value = t;
    renderer.toneMappingExposure = p.exposure;
    bloom.strength = p.bloom;
    grade.uniforms.uTime.value = t;

    // Title: placed and animated, its plane and ripple passed to the shaders.
    const tp = title.update(t, base, u.uAspect.value, p.heat[1]);
    composite.uniforms.uTitleOn.value = tp.on ? 1 : 0;
    if (tp.on) {
      u.uTextPlane.value.copy(title.plane);
      const g = title.groundPoint;
      u.uTextRing.value.set(g.x, g.z, tp.ring, tp.ringStrength);
      const gs = tmp.copy(g).project(view);
      const zg = tmp2.copy(g).sub(pos).dot(fw);
      composite.uniforms.uRipple2.value.set(gs.x * 0.5 + 0.5, gs.y * 0.5 + 0.5, (tp.ring / (zg * tanHalf)) * 0.5, tp.ringStrength);
    } else {
      u.uTextPlane.value.set(0, 0, 1, 1e5);
      u.uTextRing.value.set(0, 0, 0, 0);
      composite.uniforms.uRipple2.value.set(0, 0, 0, 0);
    }
    particles.update(t, height / (2 * tanHalf));

    // The handover from the logo (only when coming from the intro).
    const hp = handoffParams(clock);
    handoffPass.enabled = !!handoff && hp.on;
    // While the logo layer still covers the whole frame, the explosion
    // behind it can't be seen: skip it (the ray-march, title and every pass
    // before the handover). Only the logo layer and the grade are drawn.
    const hidden = handoffPass.enabled && hp.cover >= 0.999 && !warming;
    for (const pass of [composite, sparks, bloom, outputPass]) pass.enabled = !hidden;
    fragPass.enabled = !!fragments && clock >= 0 && clock < 0.8;
    grade.uniforms.uStrength.value = handoff ? hp.grade : 1;
    if (handoffPass.enabled) {
      const hu = handoffPass.uniforms;
      hu.uAspect.value = aspect;
      hu.uTime.value = clock;
      hu.uHeat.value = hp.heat;
      hu.uDim.value = hp.dim;
      hu.uShimmer.value = hp.shimmer;
      hu.uFlash.value = hp.flash;
      hu.uFlashR.value = hp.flashR;
      hu.uWash.value = hp.wash;
      hu.uCover.value = hp.cover;
      hu.uAfter.value = hp.after;
    }
    if (fragPass.enabled) {
      const fu = fragments.material.uniforms;
      fu.uT.value = clock;
      fu.uAspect.value = aspect;
      fu.uPx.value = Math.max(2, height / 240);
    }

    if (!hidden) {
      renderer.setRenderTarget(volumeTarget);
      renderer.render(volumeScene, camera);
      title.render(view);
      renderer.setRenderTarget(null);
    }
    composer.render();
    noteFrame({
      js: performance.now() - js0,
      calls: renderer.info.render.calls,
      programs: renderer.info.programs?.length ?? 0,
      // GPU load stand-in: volume pixels x ray-march steps
      samples: hidden ? 0 : volumeTarget.width * volumeTarget.height * volumeMat.uniforms.uSteps.value,
    });
  }

  // Dynamic resolution: if frames take longer than a 60 fps budget, render the
  // volume (the expensive part) at a lower resolution, and raise it again when
  // there is time to spare. Bloom and shimmer hide the softer image well.
  let raf = 0, last = 0, avg = 16;
  function adapt(ms) {
    avg = avg * 0.9 + ms * 0.1;
    const before = scale;
    if (avg > 17.5 && scale > 0.28) scale = Math.max(0.28, scale - 0.04);
    else if (avg < 12 && scale < 0.6) scale = Math.min(0.6, scale + 0.02);
    if (scale !== before) volumeTarget.setSize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  }

  /** Real time from `from` seconds (negative: start with the handover). */
  function play(onDone, from = 0) {
    resize();
    const start = performance.now() - from * 1000;
    const frame = (now) => {
      const t = (now - start) / 1000;
      if (last) adapt(now - last);
      last = now;
      renderAt(t, now);
      if (t < DURATION) raf = requestAnimationFrame(frame);
      else onDone?.();
    };
    raf = requestAnimationFrame(frame);
  }

  return {
    renderAt(t) {
      resize();
      renderAt(t);
    },
    /** The canvas's size in pixels (what prepareHandoff draws at). */
    pixelSize() {
      resize();
      return [width, height];
    },
    /** The pixel size a canvas of this CSS size will get (same rule as resize). */
    pixelSizeFor(cssWidth, cssHeight) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(cssWidth * dpr)), h = Math.max(1, Math.round(cssHeight * dpr));
      const k = Math.min(1, pixelCap / Math.max(w, h));
      return [Math.round(w * k), Math.round(h * k)];
    },
    /**
     * Compile every shader and upload every texture now, by drawing one
     * frame of each kind (handover, explosion with embers, title) while the
     * canvas is still off the page, so only 1 x 1 pixel: the shaders and
     * the GPU's pipeline state get built, but there's almost no drawing
     * work queued on the GPU. Called while the intro's logo is held still.
     */
    warmUp() {
      resize();
      warming = true;
      try {
        for (const t of handoff ? [-0.5, 0.2, 10.5] : [0.2, 10.5]) renderAt(t);
      } finally {
        warming = false;
      }
    },
    /**
     * Once the (hidden) canvas is on the page: size everything for the
     * screen and allocate the full-size render targets now, without
     * drawing into them, so the first visible frames don't stop for it.
     */
    allocate() {
      resize();
      for (const t of [volumeTarget, title.target, composer.renderTarget1, composer.renderTarget2, bloom.renderTargetBright, ...bloom.renderTargetsHorizontal, ...bloom.renderTargetsVertical]) {
        renderer.initRenderTarget(t);
      }
    },
    /** h: from prepareHandoff (handoff.js), or null for no handover. */
    setHandoff(h) {
      handoff = h;
      fragments?.dispose();
      fragments = null;
      if (!h) return;
      const hu = handoffPass.uniforms;
      hu.tPlate.value = h.plate;
      hu.tInk.value = h.ink;
      hu.uInkRect.value.fromArray(h.inkRect);
      hu.uCenter.value.fromArray(h.center);
      opening.fromArray(h.center);
      fragments = createFragments(h.points);
      fragments.material.uniforms.uCenter.value.fromArray(h.center);
      fragPass.scene = fragments.scene;
    },
    play,
    stop() {
      cancelAnimationFrame(raf);
    },
    get fps() {
      return 1000 / avg;
    },
    get scale() {
      return scale;
    },
    dispose() {
      cancelAnimationFrame(raf);
      noise.dispose();
      volumeTarget.dispose();
      volumeMat.dispose();
      title.dispose();
      particles.dispose();
      fragments?.dispose();
      handoff?.plate.dispose();
      handoff?.ink.dispose();
      composer.dispose();
      renderer.dispose();
    },
  };
}
