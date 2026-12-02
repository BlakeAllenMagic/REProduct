// Intro screen when the app opens: the animated G2CMI logo (src/styles/intro.css).
//
// index.html starts with an empty full-screen <div id="intro">, so the app
// never shows half-drawn underneath; this fills it with the logo, then fades
// it out after the animation (or straight away on a tap). If this code never
// runs, the CSS still removes the intro after a few seconds.
//
// Automated tests (navigator.webdriver) skip it so every test doesn't wait
// 2.5 s; a test can ask for it with localStorage 'linecard.intro' = 'show'.

import logoSvg from '../brand/logo-animated.svg?raw';

const PLAY_MS = 5200; // DEMO: logo by about 2.1 s, then the explosion (intro-boom.css) until about 5 s
const QUICK_MS = 900; // Reduce Motion: just show the logo briefly
const FADE_MS = 350;
const LATE_MS = 4000; // later than this after the page started loading: skip

export function playIntro() {
  const box = document.getElementById('intro');
  if (!box) return;
  if (navigator.webdriver && readFlag() !== 'show') {
    box.remove();
    return;
  }
  // The CSS safety net hides the intro 5 s after the page starts loading.
  // On a slow connection this code can arrive late: if most of that time is
  // gone, skip the intro (the app is about to show anyway); otherwise cancel
  // the safety net so the animation always plays to the end.
  if (performance.now() > LATE_MS) {
    box.remove();
    return;
  }
  box.style.animation = 'none';
  const plate = document.createElement('div');
  plate.className = 'intro-plate';
  plate.innerHTML = logoSvg; // our own file, shipped with the app
  box.append(plate);
  addBoom(box); // DEMO ONLY: revert this commit for the plain intro

  let done = false;
  const leave = () => {
    if (done) return;
    done = true;
    box.style.animation = ''; // let .is-leaving's fade run
    box.classList.add('is-leaving');
    setTimeout(() => box.remove(), FADE_MS);
  };
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const timer = setTimeout(leave, reduce ? QUICK_MS : PLAY_MS);
  box.addEventListener('click', () => {
    clearTimeout(timer);
    leave();
  });
}

function readFlag() {
  try {
    return localStorage.getItem('linecard.intro');
  } catch {
    return null;
  }
}

/**
 * DEMO ONLY: the thermonuclear finale (styles in src/styles/intro-boom.css).
 * Plain divs with CSS gradients and keyframes; the mushroom cap is a ring of
 * overlapping "billows" that boil outwards at slightly different times.
 */
function addBoom(box) {
  const div = (className, style) => {
    const d = document.createElement('div');
    d.className = className;
    if (style) d.setAttribute('style', style);
    return d;
  };
  const cap = div('boom-cap');
  // Billows on a flattened dome: a wide, rolling cap. x, y in vmin from the
  // cap's centre; a fixed pseudo-random spread so every run looks the same.
  const rand = (i) => ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1;
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    const ring = i % 3; // inner, middle, outer
    const rx = [8, 17, 26][ring] + rand(i) * 4;
    const ry = [5, 8, 10][ring] + rand(i + 7) * 3;
    const x = Math.cos(a) * rx;
    const y = Math.sin(a) * ry * (Math.sin(a) < 0 ? 1.3 : 0.6); // taller dome on top
    const size = 18 + rand(i + 3) * 14 - ring * 3;
    const delay = (ring * 0.08 + rand(i + 11) * 0.12).toFixed(2);
    const roll = Math.round((rand(i + 5) - 0.5) * 50);
    cap.append(div('boom-billow', `--x:${x.toFixed(1)}vmin;--y:${y.toFixed(1)}vmin;--s:${size.toFixed(1)}vmin;--d:${delay}s;--r:${roll}deg`));
  }
  const scene = div('boom-scene');
  scene.append(
    div('boom-sky'),
    div('boom-dust'),
    div('boom-stem'),
    div('boom-fireball'),
    cap,
    div('boom-ring'),
    div('boom-ring boom-ring-2'),
  );
  const boom = div('boom');
  boom.append(scene, div('boom-flash'));
  box.prepend(boom);
  box.classList.add('has-boom');
}
