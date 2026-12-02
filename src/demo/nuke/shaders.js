// DEMO ONLY (see demo/ITERATIONS.md). GLSL for the explosion.
//
// VOLUME pass (rendered at reduced resolution into a half-float HDR target):
// for every pixel, a ray leaves the camera and "marches" through a box around
// the blast in small steps. At each step it asks "how much smoke/fire is
// here?" (density) and "how hot is it?" (heat). Smoke both blocks light behind
// it (transmittance falls as exp(-density * step)) and adds its own light
// (sunlight it scatters toward the camera, plus glow if hot). Summing that
// front to back is the volume rendering equation, the same idea film VFX
// uses, just with far fewer steps.
//
// Everything is in kilometres; ground is y = 0, the burst is above (0,0,0).
// The shapes (sphere, torus, stem column, ground skirt, shells) and their
// sizes over time come from uniforms that nuke.js updates each frame, so the
// shader only does per-pixel work.
//
// COMPOSITE pass (full resolution): upscales the volume image, applies heat
// shimmer and lays the 3D title over it. Embers and ash are drawn next, then
// bloom and ACES tone mapping (UnrealBloomPass and OutputPass from Three.js),
// and last the GRADE pass (crushed blacks, teal-orange, vignette, grain).

export const fullscreenVert = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

export const volumeFrag = /* glsl */ `
precision highp float;
precision highp sampler3D;
in vec2 vUv;
out vec4 fragColor;

uniform sampler3D uNoise;
uniform float uTime;
uniform float uSeed;
uniform vec3 uCamPos, uCamFw, uCamRight, uCamUp;
uniform float uTanHalf, uAspect;
uniform vec3 uSunDir;
uniform int uSteps;

uniform vec4 uBall;   // xyz: fireball / cap centre, w: fireball radius
uniform vec4 uTorus;  // x: torus major radius, y: tube radius, z: sphere->torus blend, w: roll angle
uniform vec4 uStem;   // x: stem radius, y: stem top, z: stem density, w: upward drift
uniform vec4 uSkirt;  // x: skirt radius, y: skirt height, z: density, w: front radius
uniform vec4 uShock;  // x: shock radius, y: Wilson dome strength, z: collar strength, w: collar height
uniform vec4 uHeat;   // x: core heat, y: cap glow, z: flash, w: dissipation
uniform vec3 uGlowCol;
uniform float uGlowI;
uniform float uRed;        // 0..1: the sky turns redder as smoke and dust spread
uniform vec4 uTextPlane;   // the title's plane (normal xyz, offset w)
uniform vec4 uTextRing;    // the title's ground ripple: centre x, z, radius, strength

float sat(float x) { return clamp(x, 0.0, 1.0); }

// Two noise channels, sampled at two scales ("octaves") for detail.
// .g (billows) gives the round cauliflower puffs, .r (gradient) softens them.
float cloudNoise(vec3 p) {
  vec4 a = texture(uNoise, p * 0.42);
  vec4 b = texture(uNoise, p * 1.13 + vec3(0.31, 0.17, 0.53));
  vec4 c = texture(uNoise, p * 2.2 + vec3(0.71, 0.43, 0.11));
  float billow = a.g * 0.58 + b.g * 0.32 + c.g * 0.1;
  float soft = a.r * 0.6 + b.r * 0.4;
  return billow * 0.8 + soft * 0.2;
}

// Rotate v around unit axis k by angle a (Rodrigues).
vec3 rotAxis(vec3 v, vec3 k, float a) {
  float c = cos(a), s = sin(a);
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}

// Turn "how deep inside the shape" (coverage 0..1) plus noise into density:
// the noise eats away the edges, so the outline is billowy, not a smooth ball.
float erode(float coverage, float n, float softness) {
  return sat((coverage - (1.0 - n)) / softness);
}

// The whole blast as a density field. Also returns heat (0..1) for glow and
// "kind" weights: dust (dark brown) and vapour (the white condensation).
float field(vec3 p, out float heat, out float dust, out float vap) {
  heat = 0.0;
  dust = 0.0;
  vap = 0.0;
  float dens = 0.0;
  // Wind shear while the cloud dissipates: higher means further downwind.
  p.x -= uHeat.w * max(p.y - 0.8, 0.0) * 0.22;

  // --- Fireball, becoming the mushroom cap (sphere -> torus + dome).
  vec3 q = p - uBall.xyz;
  float rxz = length(q.xz);
  vec3 radial = vec3(q.x, 0.0, q.z) / max(rxz, 1e-4);
  vec3 tubeCentre = radial * uTorus.x;
  vec3 fromTube = q - tubeCentre;
  float sdTorus = length(fromTube) - uTorus.y;
  float sdDome = length(q * vec3(1.0, 3.0, 1.0) - vec3(0.0, uTorus.y * 1.3, 0.0)) - uTorus.x * 0.8;
  float sdSphere = length(q * vec3(1.0, 1.08, 1.0)) - uBall.w;
  float sdCap = mix(sdSphere, min(sdTorus, sdDome), uTorus.z);
  float capReach = max(uBall.w, uTorus.x + uTorus.y) + 0.8;
  if (length(q) < capReach * 1.4) {
    // Toroidal roll: the noise is rotated around the ring's tube, so the
    // billows turn over (up the middle, out over the top, down the outside)
    // as the roll angle grows. This is what makes the cap look alive.
    vec3 tangent = vec3(-radial.z, 0.0, radial.x);
    vec3 rolled = tubeCentre + rotAxis(fromTube, tangent, uTorus.w * uTorus.z);
    vec3 np = mix(q, rolled, uTorus.z) + vec3(0.0, -uTime * 0.05, 0.0);
    float n = cloudNoise(np * 1.15 + vec3(11.0));
    // Domain distortion: a big, slow noise pushes the surface in and out, so
    // the outline is lumpy billows rather than a smooth ellipsoid.
    float big = texture(uNoise, np * 0.21 + vec3(0.2, 0.6, 0.4)).g;
    float push = (big - 0.5) * (0.9 + 1.3 * uHeat.w) * min(1.0, uBall.w + uTorus.x * 0.5);
    float cov = sat(-(sdCap - push) / max(0.35, uBall.w * 0.35) + 0.55);
    // Hollow underside: cut away below the middle of the ring.
    float hollow = smoothstep(uTorus.x * 0.75, uTorus.x * 0.2, rxz) * smoothstep(-uTorus.y * 0.1, -uTorus.y * 0.7, q.y);
    cov *= 1.0 - 0.85 * hollow * uTorus.z;
    // Dissolve: as it dissipates the threshold rises, so thin parts go first.
    float d = erode(cov - uHeat.w * 0.35, n, mix(0.25, 0.6, uHeat.w));
    dens += d * 1.6;
    // Heat: the core of the fireball, then the inside of the rolling cap.
    float core = sat(1.0 - length(q) / max(uBall.w * 1.05, 0.05));
    float capCore = pow(sat(-sdTorus / max(uTorus.y, 0.1)), 1.8) * uTorus.z; // deep inside the roll
    // ...and mostly on the underside, which keeps glowing longest (the top
    // has cooled to soot, the inside of the roll is still fed hot gas).
    capCore *= 0.35 + 1.1 * smoothstep(0.4, -0.6, fromTube.y / max(uTorus.y, 0.1));
    // Mottled glow: hot and cooler patches across the whole ball, hottest in
    // the middle (flatter profile than before, so the surface glows too).
    float mottle = 0.55 + 0.9 * (n - 0.5) + 0.25 * (big - 0.5);
    float ballHeat = uHeat.x * (0.45 + 0.55 * pow(core, 0.35)) * sat(mottle) * (1.0 - uTorus.z * 0.7);
    // First instants: the young fireball's surface is granular (bright
    // cells with darker seams) and its edge is cooler, as in the earliest
    // high-speed photos. Fades out as the ball cools below white heat.
    float early = smoothstep(0.5, 0.9, uHeat.x);
    float grain = texture(uNoise, q * (1.0 + 1.6 / max(uBall.w, 0.3)) + vec3(0.3, 0.1, -uTime * 0.12)).g;
    float limb = smoothstep(1.02, 0.55, length(q) / max(uBall.w, 0.05));
    float cells = smoothstep(0.35, 0.75, grain);
    ballHeat *= mix(1.0, (0.3 + 0.7 * cells) * (0.75 + 0.25 * limb), early);
    heat = max(heat, d * (ballHeat + uHeat.y * capCore * sat(mottle + 0.2)));
  }

  // --- Stem: a column of dust and debris sucked up under the cap.
  if (uStem.z > 0.001 && p.y < uStem.y + 0.6) {
    float h01 = sat(p.y / max(uStem.y, 0.1));
    // Widens at the ground (debris skirt) and into a funnel under the cap.
    float funnel = 1.0 + 2.2 * smoothstep(uStem.y - 1.4, uStem.y + 0.4, p.y);
    float r = uStem.x * (0.85 + 0.35 * h01) * (1.0 + 2.4 * exp(-p.y * 1.6)) * funnel;
    float sd = length(p.xz) - r;
    if (sd < 1.2) {
      // Spiral inflow: noise rotated around the vertical axis, more with
      // height and time, and drifting upward.
      float a = p.y * 0.7 + uTime * 0.5;
      float ca = cos(a), sa = sin(a);
      vec3 sp = vec3(ca * p.x - sa * p.z, p.y - uStem.w, sa * p.x + ca * p.z);
      float n = cloudNoise(sp * 1.6);
      float big = texture(uNoise, sp * vec3(0.5, 0.25, 0.5) + vec3(0.6)).g;
      float push = (big - 0.5) * r * 1.1;
      float cov = sat(-(sd - push) / max(r * 0.6, 0.1) + 0.5);
      float top = 1.0 - smoothstep(uStem.y + 0.2, uStem.y + 0.9, p.y);
      // The updraft dies: the stem thins from the bottom up.
      // A thin haze of dust stays behind, so the column still meets the skirt.
      top *= mix(0.28, 1.0, smoothstep(uHeat.w * uStem.y * 0.8 - 0.4, uHeat.w * uStem.y * 0.8 + 0.8, p.y + (n - 0.5) * 1.2));
      float d = erode(cov, n, 0.42) * uStem.z * top * 1.35;
      dens += d;
      dust += d;
      // A glowing core: hot gas still rising up the middle of the column.
      float coreR = sat(1.0 - length(p.xz) / max(r * 0.7, 0.05));
      heat = max(heat, d * uHeat.y * (0.12 + 0.45 * coreR * coreR) * (0.35 + 0.65 * h01));
    }
  }

  // --- Ground dust skirt, pushed out by the shock along the ground.
  if (uSkirt.z > 0.001 && p.y < 1.6) {
    float r = length(p.xz);
    if (r < uSkirt.x + 0.8) {
      // Height profile: tall base surge near the centre, a rolling bulge at
      // the front, thinning behind it; billowy top from domain distortion.
      float front = exp(-pow((r - uSkirt.w) / 0.9, 2.0));
      float centre = exp(-r * 0.4);
      float h = uSkirt.y * (0.35 + 1.6 * front + 0.5 * centre) * (1.0 - smoothstep(uSkirt.x - 2.0, uSkirt.x + 0.6, r));
      float big = texture(uNoise, vec3(p.xz * 0.28, 0.37)).g;
      // Lobes: a low-frequency pattern raises some sectors and lowers others.
      float lobes = texture(uNoise, vec3(p.xz * 0.11, 0.81)).g;
      h *= 0.35 + 1.3 * lobes;
      h += (big - 0.5) * 1.8 * uSkirt.y;
      float cov = sat((h - p.y) / max(h * 0.7, 0.05));
      float n = cloudNoise(p * 1.9 + vec3(uTime * 0.12, 0.0, 0.0));
      float d = erode(cov, n, 0.5) * uSkirt.z * 0.75;
      dens += d;
      dust += d;
    }
  }

  // --- Condensation: the Wilson dome right behind the shock front, then a
  // collar ring around the stem where the shock passes a humid layer.
  if (uShock.y > 0.001) {
    // Wilson cloud: a thin shell of condensed vapour just behind the shock,
    // visible for a second or two. Thick enough to catch light, upper part
    // only (it forms in the rarefied air above), streaky from the noise.
    vec3 c = p - vec3(0.0, 0.5, 0.0);
    float sh = abs(length(c) - uShock.x * 0.92);
    float upper = smoothstep(0.1, 0.45, c.y / max(length(c), 1e-3));
    if (sh < 0.5 && upper > 0.0) {
      // Smooth, milky veil: low-frequency noise stretched along the shell
      // (not across it), so it shows soft bands instead of fine grain.
      vec3 dir = c / max(length(c), 1e-3);
      float n = texture(uNoise, dir * vec3(1.1, 0.5, 1.1) + vec3(0.0, uShock.x * 0.04, 0.0)).r;
      float shell = sat(1.0 - sh / 0.42);
      float v = shell * shell * upper * uShock.y * uShock.y * 1.1 * smoothstep(0.3, 0.8, n); // squared: fades to a veil
      dens += v;
      vap += v;
    }
  }
  // Shock front at the ground: a wall of dust kicked up where it passes.
  if (uShock.x > 0.05 && p.y < 0.7) {
    float r = length(p.xz);
    float wall = exp(-pow((r - uShock.x) / 0.28, 2.0));
    if (wall > 0.02) {
      float fade = 1.0 - smoothstep(5.0, 12.0, uShock.x);
      float n = cloudNoise(p * 2.4 + vec3(uShock.x));
      float h = 0.45 * (0.6 + n);
      float d = erode(wall * sat((h - p.y) / h), n, 0.5) * 2.2 * fade;
      dens += d;
      dust += d;
    }
  }
  if (uShock.z > 0.001) {
    // Condensation collars: thin white rings around the stem where the
    // shock passed humid layers; the higher one forms a little later.
    for (int k = 0; k < 2; k++) {
      float hk = uShock.w + float(k) * 1.1;
      float sk = k == 0 ? uShock.z : uShock.z * smoothstep(0.3, 1.0, uShock.z);
      // Puffy, patchy rings: a fatter tube whose height wobbles around the
      // stem, broken into arcs by low-frequency noise, so it reads as a
      // ring of cloud rather than a flat disc.
      float ang = atan(p.z, p.x);
      float wob = texture(uNoise, vec3(cos(ang), sin(ang), float(k)) * 0.35).r - 0.5;
      vec2 rq = vec2(length(p.xz) - (1.45 + 0.3 * float(k)), p.y - hk - wob * 0.35);
      float sd = length(rq * vec2(1.0, 1.9)) - 0.42;
      if (sd < 0.4) {
        float n = cloudNoise(p * 1.6 + float(k) * 3.1);
        float arcs = smoothstep(0.35, 0.6, texture(uNoise, vec3(cos(ang), sin(ang), float(k) + 0.5) * 0.6).g);
        float v = erode(sat(-sd / 0.35 + 0.4), n, 0.55) * sk * 2.0 * (0.25 + 0.75 * arcs);
        dens += v;
        vap += v;
      }
    }
  }

  // The title breaking through the ground: a small ring of dust kicked up.
  if (uTextRing.w > 0.001 && p.y < 0.6) {
    float r = length(p.xz - uTextRing.xy);
    float wall = exp(-pow((r - uTextRing.z) / 0.22, 2.0));
    if (wall > 0.02) {
      float n = cloudNoise(p * 2.6 + vec3(uTextRing.z));
      float h = 0.32 * (0.6 + n);
      float d = erode(wall * sat((h - p.y) / h), n, 0.5) * 2.0 * uTextRing.w;
      dens += d;
      dust += d;
    }
  }

  dens *= 1.0 - 0.55 * uHeat.w; // slow dissipation thins everything (a backdrop remains for the title)
  return dens;
}

// Hot gas colour, a blackbody ramp: black soot -> deep red -> orange ->
// yellow -> white as heat rises (roughly 800 K to 6000 K+).
vec3 blackbody(float h) {
  vec3 c = mix(vec3(0.0), vec3(0.55, 0.03, 0.0), smoothstep(0.0, 0.15, h));   // soot to deep red
  c = mix(c, vec3(1.0, 0.22, 0.02), smoothstep(0.12, 0.38, h));              // red-orange
  c = mix(c, vec3(1.0, 0.5, 0.08), smoothstep(0.35, 0.58, h));               // orange
  c = mix(c, vec3(1.0, 0.82, 0.4), smoothstep(0.55, 0.8, h));                // yellow
  return mix(c, vec3(1.0, 0.97, 0.92), smoothstep(0.78, 1.0, h));            // white-hot
}

// Dark overcast: charcoal / bruised purple at the zenith, a dull red-orange
// glow at the horizon, turning redder (uRed) as smoke and dust spread.
vec3 skyColour(vec3 rd) {
  float up = sat(rd.y);
  vec3 horizon = mix(vec3(0.42, 0.17, 0.07), vec3(0.5, 0.1, 0.03), uRed);
  vec3 mid = mix(vec3(0.12, 0.065, 0.09), vec3(0.15, 0.05, 0.06), uRed);
  vec3 zenith = mix(vec3(0.03, 0.04, 0.07), vec3(0.04, 0.03, 0.06), uRed); // cool slate: a foil for the orange
  vec3 sky = mix(horizon, mid, smoothstep(0.0, 0.18, up));
  sky = mix(sky, zenith, smoothstep(0.12, 0.75, up));
  // Overcast: the sun is only a faint brighter patch behind the cloud deck.
  sky += vec3(0.25, 0.12, 0.06) * pow(sat(dot(rd, uSunDir)), 6.0) * 0.4;
  return sky;
}

// Ray vs. the blast's bounding box (radius 9 km, up to 13 km high).
vec2 boxHit(vec3 ro, vec3 rd) {
  vec3 bmin = vec3(-9.0, 0.0, -9.0), bmax = vec3(9.0, 13.0, 9.0);
  vec3 inv = 1.0 / rd;
  vec3 t0 = (bmin - ro) * inv, t1 = (bmax - ro) * inv;
  vec3 tmin = min(t0, t1), tmax = max(t0, t1);
  return vec2(max(max(tmin.x, tmin.y), max(tmin.z, 0.0)), min(min(tmax.x, tmax.y), tmax.z));
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uCamFw + ndc.x * uAspect * uTanHalf * uCamRight + ndc.y * uTanHalf * uCamUp);
  vec3 ro = uCamPos;

  // Background: sky, or the desert floor if the ray hits the ground.
  vec3 bg;
  float tGround = rd.y < 0.0 ? -ro.y / rd.y : 1e9;
  if (tGround < 1e8) {
    vec3 gp = ro + rd * tGround;
    float n = texture(uNoise, vec3(gp.xz * 0.35, 0.5)).r * 0.6 + texture(uNoise, vec3(gp.xz * 1.7, 0.2)).r * 0.4;
    vec3 ground = mix(vec3(0.16, 0.12, 0.1), vec3(0.3, 0.22, 0.16), n) * 0.55; // scorched, dark
    // Lit by the sun and by the fireball (hugely bright early on).
    vec3 toBall = uBall.xyz - gp;
    float glow = uGlowI / (1.0 + dot(toBall, toBall) * 0.25);
    vec3 lit = ground * (vec3(0.5, 0.36, 0.32) * max(uSunDir.y, 0.0) * 0.7 + uGlowCol * glow * 1.6);
    // The shock front kicks up a bright line of dust as it races outwards.
    float ring = exp(-pow((length(gp.xz) - uShock.x) / 0.12, 2.0)) * step(0.05, uShock.x) * (1.0 - smoothstep(6.0, 14.0, uShock.x));
    lit += vec3(0.9, 0.55, 0.3) * ring * 0.6;
    // The title's ripple: a thin glowing line racing out from where it rises.
    float ring2 = exp(-pow((length(gp.xz - uTextRing.xy) - uTextRing.z) / 0.08, 2.0)) * uTextRing.w;
    lit += vec3(1.0, 0.4, 0.08) * ring2 * 1.5;
    float fog = 1.0 - exp(-tGround * 0.035);
    bg = mix(lit, skyColour(normalize(vec3(rd.x, 0.02, rd.z))), fog);
  } else {
    bg = skyColour(rd);
  }
  // Fireball light scattered by the air toward the camera: a glare in the sky
  // around it, strongest early on.
  vec3 toBallDir = normalize(uBall.xyz - ro);
  float cg = sat(dot(rd, toBallDir));
  float glare = pow(cg, 6.0) * 0.05 + pow(cg, 60.0) * 0.08 + pow(cg, 900.0) * 0.3;
  bg += uGlowCol * uGlowI * glare;
  // The flash: for the first frames everything is drowned in light.
  bg += vec3(1.0, 0.97, 0.9) * uHeat.z * 25.0;

  // March through the blast.
  vec2 hit = boxHit(ro, rd);
  hit.y = min(hit.y, tGround);
  vec3 col = vec3(0.0);
  float trans = 1.0;
  // Where the ray crosses the title's plane: the smoke's transparency there
  // goes out in alpha, so the composite can hide the letters behind dust.
  float nd = dot(uTextPlane.xyz, rd);
  float tText = abs(nd) > 1e-4 ? -(dot(uTextPlane.xyz, ro) + uTextPlane.w) / nd : -1.0;
  float transText = -1.0;
  if (hit.x < hit.y) {
    float len = hit.y - hit.x;
    float dt = len / float(uSteps);
    // Jitter the start of each ray a little so step bands become fine noise.
    float t = hit.x + dt * hash12(gl_FragCoord.xy + uSeed);
    for (int i = 0; i < 160; i++) {
      if (i >= uSteps || trans < 0.015) break;
      vec3 p = ro + rd * t;
      if (transText < 0.0 && t > tText) transText = trans;
      float heat, dust, vap;
      float d = field(p, heat, dust, vap);
      if (d > 0.002) {
        // Self-shadowing toward the sun: two density samples along the light.
        float h2, d2, v2;
        float s1 = field(p + uSunDir * 0.35, h2, d2, v2);
        float s2 = field(p + uSunDir * 1.1, h2, d2, v2);
        float sunVis = exp(-(s1 * 0.9 + s2 * 0.7) * 4.5); // deeper self-shadow: more form
        // Light from the fireball itself (warm, falls off with distance).
        vec3 toBall = uBall.xyz - p;
        // Hot gas shows its own colour (emission); the fireball's light is
        // for the cooler smoke around it, so it fades where the gas is hot.
        float glow = uGlowI / (1.0 + dot(toBall, toBall) * 0.6) / (1.0 + heat * 10.0);
        // In the first instant there is no smoke yet: the ball is all
        // emission, so don't light its outer layer with its own glow.
        float young = smoothstep(0.75, 0.95, uHeat.x);
        glow *= 1.0 - 0.85 * young;
        float dustMix = sat(dust / max(d, 1e-3));
        float vapMix = sat(vap / max(d, 1e-3));
        // Charcoal smoke and dark brown dust.
        vec3 albedo = mix(vec3(0.27, 0.25, 0.25), vec3(0.3, 0.2, 0.13), dustMix) * (1.0 - 0.18 * uHeat.w);
        // Soot: smoke right next to hot gas is near black, so the fire's
        // edges go white > yellow > orange > red > black.
        albedo *= mix(1.0, 0.35, sat(heat * 5.0) * smoothstep(0.85, 0.6, uHeat.x)); // only once it has cooled
        sunVis = mix(sunVis, 0.55 + 0.45 * sunVis, uHeat.w * 0.6); // flatter light as it thins
        float ambientUp = 0.18 + 0.17 * sat((p.y - 1.0) / 6.0);
        // A second warm light at the cap's hot core while it is still hot.
        vec3 toCore = uBall.xyz - p;
        float coreGlow = uHeat.y * uTorus.z * 1.2 / (1.0 + dot(toCore, toCore) * 1.4);
        // Weak, dull sunlight through the overcast; a dim purple sky
        // ambient; an orange bounce from the burning ground below; and the
        // fireball, which is now the main light, decaying slowly.
        float below = sat(1.0 - p.y / 4.0);
        vec3 lightIn = vec3(0.66, 0.44, 0.36) * sunVis * 0.95 + vec3(0.2, 0.13, 0.18) * ambientUp
          + vec3(0.6, 0.22, 0.06) * below * (uGlowI * 0.25 + uHeat.y * 0.8) * (1.0 - 0.85 * young) + uGlowCol * (glow + coreGlow) * 1.4;
        // The glowing cap is a big light, not a point: a broad, soft term
        // that reaches the stem and the dust skirt far below it.
        lightIn += uGlowCol * uHeat.y * 0.9 / (1.0 + dot(toBall, toBall) * 0.05) * sat((uBall.y - p.y) / 3.0 + 0.3);
        // Low dust: darker toward the ground (light can't get in under the
        // rolling surge) and patchy in colour (different soils and debris).
        float low = dustMix * (1.0 - smoothstep(0.0, 1.6, p.y));
        float soil = texture(uNoise, p * vec3(0.35, 0.9, 0.35) + vec3(0.2, 0.0, 0.5)).r;
        lightIn *= mix(1.0, 0.45 + 0.55 * smoothstep(0.0, 1.0, p.y), low);
        albedo *= mix(vec3(1.0), mix(vec3(0.78, 0.72, 0.66), vec3(1.12, 1.05, 0.95), soil), low);
        vec3 emit = blackbody(heat) * pow(heat, 1.7) * 38.0 * (1.0 + 4.0 * young); // the first instant: white-hot
        float sigma = d * 2.4;
        float a = 1.0 - exp(-sigma * dt);
        // Aerial perspective: far smoke fades toward the haze colour.
        float haze = 1.0 - exp(-t * 0.022);
        vec3 c = mix(albedo * lightIn, skyColour(normalize(vec3(rd.x, max(rd.y, 0.02), rd.z))), haze * 0.3) + emit;
        // Condensation stays bright white for contrast: lit by the flash's
        // afterglow and whatever sun gets through, barely shadowed.
        c = mix(c, vec3(0.92, 0.9, 0.9) * (0.32 + 0.3 * sunVis) + uGlowCol * glow * 0.25, vapMix);
        col += trans * a * c;
        trans *= 1.0 - a;
      }
      t += dt;
    }
  }
  col += trans * bg;
  if (transText < 0.0) transText = tText < hit.x ? 1.0 : trans;
  fragColor = vec4(col, transText);
}`;

// Upscale + heat shimmer: near the fireball, hot air bends light, so the image
// behind it wobbles. We fake that by nudging the lookup position with noise,
// strongest close to the fireball's on-screen position.
export const compositeFrag = /* glsl */ `
precision highp float;
precision highp sampler3D;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D tVolume;
uniform sampler3D uNoise;
uniform float uTime;
uniform vec3 uBallScreen; // xy: fireball centre in UV, z: radius in UV
uniform float uShimmer;
uniform vec3 uShockScreen; // xy: burst point in UV, z: shock radius in UV
uniform float uShockRipple;
uniform float uAspect;
uniform sampler2D tTitle;  // the 3D title, HDR, premultiplied alpha
uniform float uTitleOn;
uniform vec2 uTexel;       // one full-resolution pixel in UV
uniform vec4 uRipple2;     // the title's ripple: centre xy (UV), radius (UV), strength

float sat(float x) { return clamp(x, 0.0, 1.0); }

void main() {
  vec2 d = (vUv - uBallScreen.xy) * vec2(uAspect, 1.0);
  float r = length(d) / max(uBallScreen.z, 1e-3);
  float mask = exp(-pow(max(r - 0.6, 0.0) * 0.9, 2.0)) * uShimmer;
  vec2 n = vec2(
    texture(uNoise, vec3(vUv * 9.0, uTime * 0.6)).r,
    texture(uNoise, vec3(vUv * 9.0 + 0.5, uTime * 0.6 + 0.3)).r
  ) - 0.5;
  vec2 uv = vUv + n * 0.012 * mask;
  // Shock ripple: a thin band at the shock front's on-screen radius pushes
  // the image outward a little, so the front shows as moving wobble.
  vec2 ds = (vUv - uShockScreen.xy) * vec2(uAspect, 1.0);
  float rs = length(ds);
  float band = exp(-pow((rs - uShockScreen.z) / 0.012, 2.0)) * uShockRipple;
  uv += normalize(ds + 1e-5) / vec2(uAspect, 1.0) * band * 0.006;
  // The title's own small ripple, the same trick, smaller and quicker.
  vec2 d2 = (vUv - uRipple2.xy) * vec2(uAspect, 1.0);
  float band2 = exp(-pow((length(d2) - uRipple2.z) / 0.008, 2.0)) * uRipple2.w;
  uv += normalize(d2 + 1e-5) / vec2(uAspect, 1.0) * band2 * 0.005;
  vec4 vol = texture(tVolume, uv);
  vec3 col = vol.rgb;
  if (uTitleOn > 0.5) {
    // vol.a = how much light gets through the smoke between the camera and
    // the title. Text behind thick dust fades out; in clear air it's whole.
    vec4 title = texture(tTitle, vUv + (uv - vUv) * 0.5);
    // Soft limit on the brightest glints, so bloom gives a gentle halo on
    // the edges rather than star-like flares.
    float peak = max(title.r, max(title.g, title.b));
    title.rgb *= min(1.0, 2.2 / max(peak, 1e-3));
    float T = vol.a;
    // Subtle dark outline: the title's coverage, spread a few pixels
    // outward, darkens the background just around the letters, so they
    // separate from a bright cloud behind them.
    float spread = 0.0;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      spread = max(spread, texture(tTitle, vUv + vec2(cos(a), sin(a)) * uTexel * 3.5).a);
    }
    float outline = sat(spread - title.a);
    col *= 1.0 - 0.6 * outline * T;
    col = col * (1.0 - title.a * T) + title.rgb * T;
  }
  fragColor = vec4(col, 1.0);
}`;

// Final grade, after ACES tone mapping (so it works on display colours, as a
// colourist's grade would): crushed blacks and more contrast, a teal-orange
// split (cool shadows, warm highlights; the classic blockbuster look), a
// vignette and fine film grain. Near-white stays white, so the condensation
// rings keep their contrast.
export const gradeFrag = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D tDiffuse;
uniform float uTime;
uniform float uAspect;
uniform float uCrush;      // how much of the darkest range goes to black
uniform float uSplit;      // teal-orange strength
uniform float uVignette;
uniform float uGrain;
uniform float uStrength;   // 0: untouched (the logo intro's own colours), 1: full grade

float sat(float x) { return clamp(x, 0.0, 1.0); }
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec3 c0 = clamp(texture(tDiffuse, vUv).rgb, 0.0, 1.0); // additive embers can exceed 1; the curves below assume 0..1
  vec3 c = c0;
  // Crush the blacks: everything below uCrush goes to black, the rest is
  // stretched back to full range, with a gentle S-curve for contrast.
  c = max(c - uCrush, 0.0) / (1.0 - uCrush);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.35);
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // Teal-orange: push shadows toward teal and mids/highlights toward orange,
  // fading out at near-white (keeps white things white).
  vec3 teal = vec3(-0.05, 0.02, 0.05), orange = vec3(0.07, 0.015, -0.06);
  float w = smoothstep(0.0, 0.55, luma);
  float keepWhite = 1.0 - smoothstep(0.75, 0.95, luma) * (1.0 - smoothstep(0.05, 0.25, length(c - luma)));
  c += mix(teal * (1.0 - luma * 1.5), orange, w) * uSplit * keepWhite;
  // Vignette: darker toward the corners (round, whatever the aspect).
  vec2 v = (vUv - 0.5) * vec2(uAspect, 1.0) / max(uAspect, 1.0);
  c *= 1.0 - uVignette * smoothstep(0.25, 0.8, length(v) * 1.25);
  // Film grain: fresh every frame, strongest in the mid-tones.
  float g = hash(vUv * vec2(1913.0, 1087.0) + fract(uTime * 13.7) * 91.0) - 0.5;
  c += g * uGrain * (0.4 + 0.6 * (1.0 - abs(luma - 0.45) * 2.0));
  fragColor = vec4(mix(c0, max(c, 0.0), uStrength), 1.0);
}`;

// The logo-to-detonation handover (src/demo/nuke/handoff.js), in display
// space after tone mapping, so its first frame is exactly the intro's
// colours. Layers: the intro as drawn (background, card, logo), the logo's
// ink heating up and glowing, the camera stopping down (everything else
// darkens), light flaring behind the logo from its centre, the logo washing
// out to white, then that white fading to reveal the explosion, which at
// that moment is a fireball at exactly the logo's spot.
export const handoffFrag = /* glsl */ `
precision highp float;
precision highp sampler3D;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D tDiffuse;  // the explosion, tone-mapped
uniform sampler2D tPlate;    // the intro as the page showed it
uniform sampler2D tInk;      // the logo alone, with a margin
uniform sampler3D uNoise;
uniform vec4 uInkRect;       // the ink texture's rectangle in screen UV
uniform vec2 uCenter;        // the logo's centre in screen UV
uniform float uAspect, uTime;
uniform float uHeat, uDim, uShimmer, uFlash, uFlashR, uWash, uCover, uAfter;

float sat(float x) { return clamp(x, 0.0, 1.0); }

// The ink's emission colour as it heats: its own colour -> deep red ->
// orange -> yellow -> white-hot (the same blackbody order as the fireball).
vec3 heatRamp(float h, vec3 own) {
  vec3 c = mix(own, vec3(0.5, 0.05, 0.02), smoothstep(0.0, 0.3, h));
  c = mix(c, vec3(1.0, 0.4, 0.06), smoothstep(0.25, 0.55, h));
  c = mix(c, vec3(1.0, 0.8, 0.4), smoothstep(0.5, 0.8, h));
  return mix(c, vec3(1.0, 0.98, 0.94), smoothstep(0.78, 1.0, h));
}

void main() {
  vec3 scene = texture(tDiffuse, vUv).rgb;
  vec2 d = (vUv - uCenter) * vec2(uAspect, 1.0);
  float r2 = dot(d, d);
  // Heat shimmer: hot air over the glowing logo bends the light, so the
  // lookup wobbles a little near it (the same trick as the fireball's).
  vec2 n = vec2(
    texture(uNoise, vec3(vUv * 8.0, uTime * 0.9)).r,
    texture(uNoise, vec3(vUv * 8.0 + 0.5, uTime * 0.9 + 0.3)).r
  ) - 0.5;
  vec2 uv = vUv + n * 0.007 * uShimmer * exp(-r2 * 5.0);
  vec3 base = texture(tPlate, uv).rgb;
  vec2 iuv = (uv - uInkRect.xy) / (uInkRect.zw - uInkRect.xy);
  vec4 ink = texture(tInk, iuv);
  float glow = textureLod(tInk, iuv, 4.5).a; // a blurred copy: the glow around it

  // 1. Heat. Not-glowing things dim (the camera stopping down); the ink
  //    glows with its heat colour, plus a soft halo once it's hot.
  vec3 hot = heatRamp(uHeat, ink.a > 0.0 ? ink.rgb : vec3(0.1, 0.16, 0.36));
  vec3 layer = base * (1.0 - 0.93 * uDim);
  layer = mix(layer, hot, ink.a * smoothstep(0.0, 0.05, uHeat));
  layer += hot * glow * 0.9 * smoothstep(0.3, 0.9, uHeat) * (1.0 - ink.a);

  // 2. Flash from the logo's centre, behind it: lights the dark card and
  //    background first, so the glowing letters stand out against it
  //    (backlit), then the letters themselves wash out to white.
  float f = uFlash * exp(-r2 / max(uFlashR * uFlashR, 1e-4));
  layer += vec3(1.0, 0.95, 0.88) * f * 1.6 * (1.0 - 0.7 * ink.a * (1.0 - uWash));
  layer = mix(layer, vec3(1.0, 0.98, 0.95), uWash * sat(f * 1.5 + uWash));

  // The layer fades away to show the explosion behind it.
  vec3 c = mix(scene, min(layer, vec3(1.0)), uCover);

  // 4. Afterimage: the logo's shape burned into the flash for a few frames,
  //    a faint darker, warm silhouette (like the dark spot left after
  //    looking at something very bright), then gone.
  c *= 1.0 - uAfter * 0.38 * textureLod(tInk, iuv, 1.5).a * vec3(0.75, 0.85, 1.0);
  fragColor = vec4(c, 1.0);
}`;
