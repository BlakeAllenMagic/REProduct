// DEMO ONLY (see demo/ITERATIONS.md). The explosion's 3D noise texture.
//
// Building the data takes about 0.3 s of pure computation, which on the
// main thread froze the logo animation. So it's built in a worker
// (noise-worker.js) while the page stays responsive, and only the finished
// bytes come back (transferred, not copied). noiseData() itself is in
// noise-data.js; see there for what the two channels hold.

import * as THREE from 'three';
import { noiseData, SIZE } from './noise-data.js';

/** The noise bytes, built in a worker (or here if workers fail). */
export function buildNoiseData() {
  return new Promise((resolve) => {
    let worker;
    try {
      worker = new Worker(new URL('./noise-worker.js', import.meta.url), { type: 'module' });
    } catch {
      resolve(noiseData());
      return;
    }
    worker.onmessage = (e) => {
      worker.terminate();
      resolve(e.data);
    };
    worker.onerror = () => {
      worker.terminate();
      resolve(noiseData());
    };
  });
}

export function makeNoiseTexture(data = noiseData()) {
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
