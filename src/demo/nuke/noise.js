// DEMO ONLY (see demo/ITERATIONS.md). A small tileable 3D noise texture for
// the explosion's volume shader.
//
// Why a texture: the shader looks noise up about 300 times per pixel per
// frame. Computing noise in the shader each time is slow on a tablet GPU; a
// texture lookup is one memory read, and the GPU's trilinear filtering
// smooths between voxels for free. The texture tiles (wraps seamlessly), so
// the shader can sample it at any scale and position.
//
// Two channels, both 0..1:
//   R: gradient ("Perlin-style") noise, 3 octaves: soft, wispy variation
//   G: inverted Worley ("cell") noise, 3 octaves: round, cauliflower billows,
//      the look of boiling cumulus and of a mushroom cloud's surface

import * as THREE from 'three';

const SIZE = 64; // 64^3 voxels: 1 MB as RGBA, built in a fraction of a second

function hash3(x, y, z, seed) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 144269504) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Periodic gradient noise at `cells` lattice cells per tile. */
function gradientNoise(cells, seed) {
  const grads = new Float32Array(cells * cells * cells * 3);
  for (let i = 0; i < cells ** 3; i++) {
    // random unit vector
    const u = hash3(i, 1, 0, seed) * 2 - 1;
    const a = hash3(i, 2, 0, seed) * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    grads.set([s * Math.cos(a), s * Math.sin(a), u], i * 3);
  }
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const out = new Float32Array(SIZE ** 3);
  const k = cells / SIZE;
  for (let z = 0; z < SIZE; z++) {
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const px = x * k, py = y * k, pz = z * k;
        const x0 = Math.floor(px), y0 = Math.floor(py), z0 = Math.floor(pz);
        const fx = px - x0, fy = py - y0, fz = pz - z0;
        let v = 0;
        for (let c = 0; c < 8; c++) {
          const dx = c & 1, dy = (c >> 1) & 1, dz = (c >> 2) & 1;
          const gi = (((x0 + dx) % cells) + ((y0 + dy) % cells) * cells + ((z0 + dz) % cells) * cells * cells) * 3;
          const dot = grads[gi] * (fx - dx) + grads[gi + 1] * (fy - dy) + grads[gi + 2] * (fz - dz);
          const w = (dx ? fade(fx) : 1 - fade(fx)) * (dy ? fade(fy) : 1 - fade(fy)) * (dz ? fade(fz) : 1 - fade(fz));
          v += dot * w;
        }
        out[x + y * SIZE + z * SIZE * SIZE] = v;
      }
    }
  }
  return out;
}

/** Periodic Worley noise: distance to the nearest random feature point. */
function worleyNoise(cells, seed) {
  const pts = new Float32Array(cells ** 3 * 3);
  for (let i = 0; i < cells ** 3; i++) {
    pts.set([hash3(i, 3, 1, seed), hash3(i, 4, 1, seed), hash3(i, 5, 1, seed)], i * 3);
  }
  const out = new Float32Array(SIZE ** 3);
  const k = cells / SIZE;
  for (let z = 0; z < SIZE; z++) {
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const px = x * k, py = y * k, pz = z * k;
        const cx = Math.floor(px), cy = Math.floor(py), cz = Math.floor(pz);
        let best = 9;
        for (let oz = -1; oz <= 1; oz++) {
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              const ix = cx + ox, iy = cy + oy, iz = cz + oz;
              const wi = (((ix % cells) + cells) % cells) + (((iy % cells) + cells) % cells) * cells + (((iz % cells) + cells) % cells) * cells * cells;
              const ddx = ix + pts[wi * 3] - px, ddy = iy + pts[wi * 3 + 1] - py, ddz = iz + pts[wi * 3 + 2] - pz;
              const d = ddx * ddx + ddy * ddy + ddz * ddz;
              if (d < best) best = d;
            }
          }
        }
        out[x + y * SIZE + z * SIZE * SIZE] = Math.sqrt(best);
      }
    }
  }
  return out;
}

function normalize(a) {
  let lo = Infinity, hi = -Infinity;
  for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let i = 0; i < a.length; i++) a[i] = (a[i] - lo) / (hi - lo);
  return a;
}

export function makeNoiseTexture() {
  const g = [gradientNoise(4, 1), gradientNoise(8, 2), gradientNoise(16, 3)].map(normalize);
  const w = [worleyNoise(4, 4), worleyNoise(8, 5), worleyNoise(16, 6)].map(normalize);
  const data = new Uint8Array(SIZE ** 3 * 4);
  for (let i = 0; i < SIZE ** 3; i++) {
    const perlin = g[0][i] * 0.57 + g[1][i] * 0.29 + g[2][i] * 0.14;
    const billow = 1 - (w[0][i] * 0.57 + w[1][i] * 0.29 + w[2][i] * 0.14); // inverted: round puffs
    data[i * 4] = Math.round(perlin * 255);
    data[i * 4 + 1] = Math.round(billow * 255);
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.Data3DTexture(data, SIZE, SIZE, SIZE);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}
