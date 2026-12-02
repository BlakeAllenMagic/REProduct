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
  const timer = setTimeout(leave, reduce ? QUICK_MS : PLAY_MS);
  // DEMO-START: dev branch only. The explosion intro (src/demo/) replaces the
  // logo animation; the logo forms in its fallout at the end. This block,
  // src/demo/, demo/ and the "three" package never go to main:
  // demo/release-to-main.sh removes them in every release. To turn it off on
  // dev, set DEMO_NUKE to false. ?debug in the address plays it even under
  // automation, and measures it (src/demo/nuke/debug.js).
  const DEMO_NUKE = !reduce && (!navigator.webdriver || location.search.includes('debug'));
  if (DEMO_NUKE) {
    clearTimeout(timer);
    plate.remove(); // not shown: the detonation starts on a dark screen
    setTimeout(leave, 22000); // the detonation ends the intro itself; this is only a safety net
    performance.mark('intro-start');
    box.style.background = '#000';
    const plainIntro = () => {
      // No WebGL 2 (or the code didn't load): the plain logo intro instead.
      box.style.background = '';
      box.append(plate); // re-inserted, so its animation starts from the beginning
      setTimeout(leave, PLAY_MS);
    };
    import('../demo/nuke/intro-hook.js')
      .then((m) => m.playNuke(box, leave, plainIntro))
      .catch(plainIntro);
  }
  // DEMO-END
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
