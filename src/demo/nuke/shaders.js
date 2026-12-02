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
// COMPOSITE pass (full resolution): upscales the volume image and applies
// heat shimmer. Bloom and ACES tone mapping follow (UnrealBloomPass and
// OutputPass from Three.js).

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
// a "kind" weight so dust can be tinted browner than the cloud.
float field(vec3 p, out float heat, out float dust) {
  heat = 0.0;
  dust = 0.0;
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
    ballHeat *= mix(1.0, (0.3 + 0.7 * cells) * (0.4 + 0.6 * limb), early);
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
      heat = max(heat, d * uHeat.y * 0.25 * pow(h01, 2.0)); // only near the top, where it feeds the cap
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
      dens += shell * shell * upper * uShock.y * 2.4 * smoothstep(0.25, 0.75, n);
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
        dens += erode(sat(-sd / 0.35 + 0.4), n, 0.55) * sk * 2.0 * (0.25 + 0.75 * arcs);
      }
    }
  }

  dens *= 1.0 - 0.75 * uHeat.w; // slow dissipation thins everything
  return dens;
}

// Hot gas colour: dull red -> orange -> yellow -> white as heat rises.
vec3 blackbody(float h) {
  // ~1000 K dull red at h=0.2, orange ~0.5, yellow ~0.75, white-hot at 1.
  return vec3(1.0, 0.12 + 0.88 * pow(h, 1.6), 0.02 + 0.98 * pow(h, 3.4));
}

vec3 skyColour(vec3 rd) {
  float up = sat(rd.y);
  vec3 sky = mix(vec3(0.78, 0.82, 0.86), vec3(0.22, 0.42, 0.78), pow(up, 0.55));
  float sun = pow(sat(dot(rd, uSunDir)), 800.0) * 40.0 + pow(sat(dot(rd, uSunDir)), 8.0) * 0.25;
  return sky * 0.72 + vec3(1.0, 0.95, 0.85) * sun;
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
    vec3 ground = mix(vec3(0.42, 0.34, 0.24), vec3(0.58, 0.49, 0.36), n) * 0.55;
    // Lit by the sun and by the fireball (hugely bright early on).
    vec3 toBall = uBall.xyz - gp;
    float glow = uGlowI / (1.0 + dot(toBall, toBall) * 0.25);
    vec3 lit = ground * (vec3(1.0, 0.96, 0.9) * max(uSunDir.y, 0.0) * 1.2 + uGlowCol * glow);
    // The shock front kicks up a bright line of dust as it races outwards.
    float ring = exp(-pow((length(gp.xz) - uShock.x) / 0.12, 2.0)) * step(0.05, uShock.x) * (1.0 - smoothstep(6.0, 14.0, uShock.x));
    lit += vec3(0.9, 0.8, 0.65) * ring * 0.6;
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
  if (hit.x < hit.y) {
    float len = hit.y - hit.x;
    float dt = len / float(uSteps);
    // Jitter the start of each ray a little so step bands become fine noise.
    float t = hit.x + dt * hash12(gl_FragCoord.xy + uSeed);
    for (int i = 0; i < 160; i++) {
      if (i >= uSteps || trans < 0.015) break;
      vec3 p = ro + rd * t;
      float heat, dust;
      float d = field(p, heat, dust);
      if (d > 0.002) {
        // Self-shadowing toward the sun: two density samples along the light.
        float h2, d2;
        float s1 = field(p + uSunDir * 0.35, h2, d2);
        float s2 = field(p + uSunDir * 1.1, h2, d2);
        float sunVis = exp(-(s1 * 0.9 + s2 * 0.7) * 3.6);
        // Light from the fireball itself (warm, falls off with distance).
        vec3 toBall = uBall.xyz - p;
        // Hot gas shows its own colour (emission); the fireball's light is
        // for the cooler smoke around it, so it fades where the gas is hot.
        float glow = uGlowI / (1.0 + dot(toBall, toBall) * 0.6) / (1.0 + heat * 10.0);
        float dustMix = sat(dust / max(d, 1e-3));
        vec3 albedo = mix(vec3(0.66, 0.63, 0.6), vec3(0.46, 0.34, 0.23), dustMix) * (1.0 - 0.18 * uHeat.w);
        // Smoke next to hot gas is sooty (dark brown), so the glow reads as
        // fire seen through smoke instead of pink-tinted white cloud.
        albedo *= mix(vec3(1.0), vec3(0.42, 0.34, 0.28), sat(heat * 5.0) * uTorus.z);
        sunVis = mix(sunVis, 0.55 + 0.45 * sunVis, uHeat.w * 0.6); // flatter light as it thins
        float ambientUp = 0.18 + 0.17 * sat((p.y - 1.0) / 6.0);
        // A second warm light at the cap's hot core while it is still hot.
        vec3 toCore = uBall.xyz - p;
        float coreGlow = uHeat.y * uTorus.z * 1.2 / (1.0 + dot(toCore, toCore) * 1.4);
        vec3 lightIn = vec3(1.0, 0.94, 0.85) * sunVis * 1.05 + vec3(0.4, 0.5, 0.7) * ambientUp + uGlowCol * (glow + coreGlow);
        // Low dust: darker toward the ground (light can't get in under the
        // rolling surge) and patchy in colour (different soils and debris).
        float low = dustMix * (1.0 - smoothstep(0.0, 1.6, p.y));
        float soil = texture(uNoise, p * vec3(0.35, 0.9, 0.35) + vec3(0.2, 0.0, 0.5)).r;
        lightIn *= mix(1.0, 0.45 + 0.55 * smoothstep(0.0, 1.0, p.y), low);
        albedo *= mix(vec3(1.0), mix(vec3(0.78, 0.72, 0.66), vec3(1.12, 1.05, 0.95), soil), low);
        vec3 emit = blackbody(heat) * pow(heat, 1.7) * 38.0;
        float sigma = d * 2.4;
        float a = 1.0 - exp(-sigma * dt);
        // Aerial perspective: far smoke fades toward the haze colour.
        float haze = 1.0 - exp(-t * 0.022);
        vec3 c = mix(albedo * lightIn, skyColour(normalize(vec3(rd.x, 0.05, rd.z))), haze * 0.35) + emit;
        col += trans * a * c;
        trans *= 1.0 - a;
      }
      t += dt;
    }
  }
  col += trans * bg;
  fragColor = vec4(col, 1.0);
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
  fragColor = vec4(texture(tVolume, uv).rgb, 1.0);
}`;
