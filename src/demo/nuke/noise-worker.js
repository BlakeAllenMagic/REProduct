// DEMO ONLY: builds the explosion's noise data off the main thread (noise.js).
import { noiseData } from './noise-data.js';

const data = noiseData();
self.postMessage(data, [data.buffer]);
