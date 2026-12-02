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

const PLAY_MS = 2500; // the animation is done by about 2.1 s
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

  let done = false;
  const leave = () => {
    if (done) return;
    done = true;
    box.style.animation = ''; // let .is-leaving's fade run
    box.classList.add('is-leaving');
    setTimeout(() => box.remove(), FADE_MS);
  };
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // DEMO ONLY: after the logo, the detonation (src/demo/nuke/). Set to false
  // (or delete these lines) to go back to the plain intro.
  // The detonation ends the intro itself; 22 s is only a safety net.
  // ?debug in the address plays it even under automation, and measures it
  // (src/demo/nuke/debug.js).
  const DEMO_NUKE = !reduce && (!navigator.webdriver || location.search.includes('debug'));
  let timer = setTimeout(leave, reduce ? QUICK_MS : DEMO_NUKE ? 22000 : PLAY_MS);
  if (DEMO_NUKE) {
    performance.mark('intro-start');
    // The detonation loads and compiles before the logo moves (see
    // intro-hook.js), so the logo's animation waits at its first frame (an
    // empty card) until it's ready, or 3 s at most.
    const pieces = plate.getAnimations?.({ subtree: true }) ?? [];
    for (const a of pieces) a.pause();
    let held = true;
    const startLogo = () => {
      if (!held) return;
      held = false;
      clearTimeout(hold);
      for (const a of pieces) a.play();
    };
    const hold = setTimeout(startLogo, 3000);
    import('../demo/nuke/intro-hook.js')
      .then((m) => m.playNuke(box, 2200, leave, startLogo))
      .catch(() => {
        startLogo();
        clearTimeout(timer);
        timer = setTimeout(leave, PLAY_MS);
      });
  }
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
