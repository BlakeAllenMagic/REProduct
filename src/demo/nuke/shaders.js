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
  float sdDome = length(q * vec3(1.0, 2.6, 1.0) - vec3(0.0, uTorus.y * 0.9, 0.0)) - (uTorus.x + uTorus.y * 0.2);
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
    float d = erode(cov, n, mix(0.25, 0.6, uHeat.w));
    dens += d * 1.6;
    // Heat: the core of the fireball, then the inside of the rolling cap.
    float core = sat(1.0 - length(q) / max(uBall.w * 1.05, 0.05));
    float capCore = sat(-sdTorus / max(uTorus.y, 0.1)) * uTorus.z;
    // Mottled glow: hot and cooler patches across the whole ball, hottest in
    // the middle (flatter profile than before, so the surface glows too).
    float mottle = 0.55 + 0.9 * (n - 0.5) + 0.25 * (big - 0.5);
    float ballHeat = uHeat.x * (0.45 + 0.55 * pow(core, 0.35)) * sat(mottle) * (1.0 - uTorus.z * 0.7);
    heat = max(heat, d * (ballHeat + uHeat.y * capCore * sat(mottle + 0.2)));
  }

  // --- Stem: a column of dust and debris sucked up under the cap.
  if (uStem.z > 0.001 && p.y < uStem.y + 0.6) {
    float h01 = sat(p.y / max(uStem.y, 0.1));
    float r = uStem.x * (0.85 + 0.35 * h01) * (1.0 + 1.6 * exp(-p.y * 2.2));
    float sd = length(p.xz) - r;
    if (sd < 1.0) {
      float n = cloudNoise(p * 1.6 - vec3(0.0, uStem.w, 0.0));
      float cov = sat(-sd / max(r * 0.6, 0.1) + 0.5);
      float top = 1.0 - smoothstep(uStem.y - 0.4, uStem.y + 0.4, p.y);
      float d = erode(cov, n, 0.5) * uStem.z * top;
      dens += d;
      dust += d;
      heat = max(heat, d * uHeat.y * 0.25 * (1.0 - h01));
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
      float h = uSkirt.y * (0.4 + 1.3 * front + 1.4 * centre) * (1.0 - smoothstep(uSkirt.x - 0.6, uSkirt.x + 0.6, r));
      float big = texture(uNoise, vec3(p.xz * 0.28, 0.37)).g;
      h += (big - 0.5) * 0.9 * uSkirt.y;
      float cov = sat((h - p.y) / max(h * 0.7, 0.05));
      float n = cloudNoise(p * 1.9 + vec3(uTime * 0.12, 0.0, 0.0));
      float d = erode(cov, n, 0.32) * uSkirt.z * 1.4;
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
      float n = texture(uNoise, c * vec3(0.7, 2.4, 0.7)).r;
      dens += sat(1.0 - sh / 0.42) * upper * uShock.y * 3.0 * smoothstep(0.3, 0.7, n);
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
    vec2 rq = vec2(length(p.xz) - uStem.x * 3.4, p.y - uShock.w);
    float sd = length(rq * vec2(1.0, 2.2)) - 0.32;
    if (sd < 0.4) {
      float n = cloudNoise(p * 2.2);
      dens += erode(sat(-sd / 0.25 + 0.5), n, 0.5) * uShock.z * 0.8;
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
  float glare = pow(sat(dot(rd, toBallDir)), 6.0) * 0.05 + pow(sat(dot(rd, toBallDir)), 60.0) * 0.25;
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
        float glow = uGlowI / (1.0 + dot(toBall, toBall) * 0.6);
        float dustMix = sat(dust / max(d, 1e-3));
        vec3 albedo = mix(vec3(0.66, 0.63, 0.6), vec3(0.46, 0.34, 0.23), dustMix);
        float ambientUp = 0.18 + 0.17 * sat((p.y - 1.0) / 6.0);
        vec3 lightIn = vec3(1.0, 0.94, 0.85) * sunVis * 1.05 + vec3(0.4, 0.5, 0.7) * ambientUp + uGlowCol * glow;
        vec3 emit = blackbody(heat) * pow(heat, 2.2) * 90.0;
        float sigma = d * 2.4;
        float a = 1.0 - exp(-sigma * dt);
        col += trans * a * (albedo * lightIn + emit);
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
  fragColor = vec4(texture(tVolume, uv).rgb, 1.0);
}`;
