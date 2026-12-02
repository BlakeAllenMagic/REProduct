# Detonation VFX: review log

DEMO ONLY. The effect lives in `src/demo/nuke/` (nuke.js: timeline, camera,
passes; shaders.js: volume and composite GLSL; noise.js: 3D noise texture).
Preview: `npm run dev`, then `/demo/nuke.html` (`?t=3` for one frame).
Frames: `node demo/nuke-frames.mjs http://localhost:5173` writes `frames/`
(t = 0.1, 1, 3, 6, 10 s at 1920x1080).

Each iteration: render the five frames, score each phase 1 to 10, note the
weakest area, fix it. Stop when every phase is 8+ or after 8 iterations.

Heat distortion and camera shake only show in motion, so stills can't score
them; they're checked in the live preview instead.

Frames here are rendered by a software GPU (SwiftShader), which matches the
real output but says nothing about speed: frame rate has to be checked on a
real device with the preview page's fps readout.

| Phase | It. 1 | It. 2 | It. 3 | It. 4 | It. 5 | It. 6 | It. 7 | It. 8 | Final |
|---|---|---|---|---|---|---|---|---|---|
| Flash | 5 | 5 | 5 | 5 | 5 | 4 | 4 | 7 | 7 |
| Fireball expansion | 3 | 4 | 4 | 5 | 5 | 3 | 5 | 5 | 6 |
| Shockwave / condensation ring | 2 | 5 | 5 | 5 | 5 | 4 | 5 | 5 | 5 |
| Mushroom cap with toroidal roll | 3 | 3 | 5 | 6 | 6 | 6 | 6 | 6 | 6 |
| Stem formation | 4 | 4 | 4 | 5 | 5 | 5 | 5 | 5 | 5 |
| Ground dust skirt | 3 | 4 | 4 | 4 | 5 | 5 | 5 | 5 | 5 |
| Slow dissipation | 3 | 3 | 3 | 5 | 5 | 5 | 5 | 5 | 5 |

## Iteration 1

**Frames:** t=0.1 pure white; t=1 a featureless white-hot blob; t=3 a small
bright ball on a short stem; t=6 and t=10 a smooth white "cotton ball" cap on
a straight stick, dust skirt a thin flat band.

**Weakest: shockwave / condensation ring (2).** Nothing reads as a shock: the
Wilson dome is a 0.2 km shell of low density, white on a near-white sky, and
the ground shock line is faint. The same overexposure (sun light 1.6 on a
0.82 albedo, a bright sky) also flattens every other phase.

**Fix:** a darker, more contrasty exposure (less sun and sky, lower albedo),
a much thicker and denser Wilson dome that only covers the upper hemisphere
and is striated by noise, and a dense wall of dust right at the shock front
on the ground.

## Iteration 2

**Frames:** the Wilson dome now reads as a streaky dome over the fireball at
t=1, and a dust wall runs out along the ground at t=3. The sky is a proper
blue. But the cap at t=6 and t=10 is still a smooth, evenly lit puff.

**Weakest: mushroom cap with toroidal roll (3)** (tied with dissipation; the
cap is the centrepiece, so it goes first). Two causes:
1. *Noise scale.* The billow noise repeated every ~5 km, bigger than the cap,
   so the surface had no structure. Cloud detail comes from several octaves
   (layers of noise at doubling frequencies); the shape only reads as a
   cumulus when the biggest billows are about a quarter of the cloud's size.
2. *Shape and light.* A big ellipsoid "dome" hid the torus, and weak
   self-shadowing lit every billow the same, so nothing showed the roll.

**Fix:** noise frequency x2.6 plus a third, finer octave; crisper erosion
(softness 0.42 to 0.25: sharper billow edges); stronger extinction toward
the sun (2.2 to 3.6: dark undersides and creases); a flatter, smaller dome
so the rolling torus rim shows.

## Iteration 3

**Frames:** the cap now has real light and shade: a lit top, a dark blue-grey
underside, a red glow inside it at t=6. But at full size (t=10) its outline
is still a perfect ellipse with fine "grain" inside, and nothing about the
t=10 frame says the cloud is starting to break up.

**Weakest: slow dissipation (3).** The noise only speckled the inside of the
shape (it lowered density between 0 and 1 where the shape was already
"solid"), so the silhouette never changed, and nothing thinned or drifted.

**Fix:**
1. *Domain distortion of the shape.* Before deciding "inside or outside",
   the signed distance to the cap is pushed in and out by a large-scale noise
   (up to ~1 km). That is what turns a smooth ellipsoid outline into lumpy
   billows; it is the standard trick for cumulus silhouettes. The push grows
   with dissipation, so late on the edges go ragged.
2. *Wind shear.* During dissipation everything above the ground is shifted
   sideways in proportion to height: the top of the cloud drifts off first.
3. *Softer erosion over time* (0.25 to 0.6): billows smear into haze.
4. *Less grain:* 72 to 90 ray steps, and the finest noise octave lowered
   (it was finer than a pixel at half resolution, which shows up as speckle).

## Iteration 4

**Frames:** the biggest jump so far. The cap's outline is lumpy billows now,
the top drifts downwind at t=10, and the t=3 fireball is a turbulent,
glowing ball. But the dust skirt is still a flat, even tan strip.

**Weakest: ground dust skirt (4).** It was a layer of constant height with
only fine noise, so it read as a painted band, not a surge of dust.

**Fix:** the skirt gets the cap's treatment. Its height now varies: tallest
near the centre (the base surge of debris), with a rolling bulge at the
front, and a large-scale noise pushes its top edge up and down (domain
distortion again) so it billows. It is denser and browner and uses crisper
erosion, so the lit tops and shadowed sides of each billow show.

## Iteration 5

**Frames:** the skirt is now a base surge with a billowy top (still a little
dune-like). Everything sits at 5 to 6, and t=0.1 is still a white screen.

**Weakest: flash (5)** (the lowest, tied; chosen as the most basic). The flash
term added a huge constant to every pixel and faded with a 0.05 s time
constant, so at t=0.1 it was still ~8x the sky: pure white. Real footage a
tenth of a second in shows a blinding white-hot ball over an overexposed but
visible landscape.

**Fix:**
1. *Shorter full-screen flash* (0.05 to 0.025 s): it now covers the first few
   frames only.
2. *Auto-exposure* stops further down at the start (exposure 0.06 at t=0),
   like a camera's metering reacting, then opens back up over ~1 s. This is
   the HDR pipeline doing its job: the scene stays physically bright, the
   "camera" adapts.
3. *Glare around the fireball:* its light scattering in the air (in-scatter)
   brightens the sky toward it, strongest early.
4. *Bloom that starts strong and settles* (strength 2.3 at t=0 to 0.85): the
   lens flaring from extreme light.

## Iteration 6

**Frames:** a regression. The new glare washes t=1 and t=3 out to a white
haze: the fireball and the Wilson dome disappear, and t=0.1 is still white.

**Weakest: fireball expansion (3).** The glare term was fireball light
(~6 early) times a glare factor of up to 3.1, so ~20 around the fireball:
solid white after tone mapping, and the strong early bloom spread it wider.
Lesson: in an HDR pipeline, every added light term has to be judged against
the others; one oversized term flattens the image just like overexposure.

**Fix:** glare cut to a gentle halo (factors 0.6 and 2.5 down to 0.05 and
0.25), and early bloom eased (strength 2.3 to 1.3 at t=0).

## Iteration 7

**Frames:** recovered. t=1 and t=3 look as in iteration 5, now with a soft
halo and bloom on the core. t=0.1 is still almost white, with only a hint of
the fireball.

**Weakest: flash (4).** At t=0.1 the full-screen flash term was still ~1.1
and the fireball's light on the ground and sky added more, so with the
exposure only partly dipped the frame stayed white.

**Fix:** the full-screen flash is much shorter and dimmer (60 to 25, time
constant 0.025 to 0.012 s), so it only whites out the first two or three
frames; the fireball's light on the ground stays strong (the desert blazes)
but stops whitening the sky; the exposure dip goes a little lower and lasts
a little longer. At t=0.1 we should now see a blinding white-hot ball over a
brilliantly lit landscape, which is what the first film frames show.

## Iteration 8 (last)

**Frames:** t=0.1 is right now: a blinding white ball, the sky gone dark
because the "camera" stopped down. Five phases are tied at 5.

**Weakest: fireball expansion (5)** (tied; chosen because it is the first
thing a viewer sees after the flash). At t=1 only the centre glowed: heat
fell off sharply from the middle and didn't vary across the surface, so it
read as a white dot inside a dome, not a fireball.

**Fix:** the whole ball glows (a flatter heat profile), the noise makes hot
and cool patches across it (the mottled, blistered look of real fireball
photos), and the colour runs from white-yellow in the core to orange-red at
the edge.

## Result after 8 iterations

The loop stopped at its 8-iteration limit, short of the 8+ goal: final scores
are 5 to 7. The t=3 fireball is now mottled orange; the rest as in
iteration 7.

**What would raise each phase next** (in order of payoff):
1. *Stem (5):* it is a smooth tapered tube. Give it the cap's domain
   distortion and a twisting inflow (rotate the noise around the vertical
   axis as it rises), and blend its top into the cap's underside.
2. *Ground dust skirt (5):* still reads as a dune. Make it translucent dust
   rather than solid (lower density, softer erosion), lit from inside by the
   fireball early on, and fade it into the ground haze.
3. *Shock / condensation (5):* the Wilson dome is good at t=1 but gone by
   t=3, and the stem collar (t=4 to 9) is too faint to see at t=6. Make the
   collar a clear, thin white ring; add a visible refraction ring in the
   heat-shimmer pass where the shock passes.
4. *Dissipation (5):* add a slow sideways spread of the cap's top (anvil) and
   let the stem thin from the bottom up.
5. *Cap roll (6):* the roll is only visible in motion. Stronger contrast
   between the rising core and the falling outer edge (lit vs shadowed)
   would make it read in a still.

**Speed:** not measurable here (software GPU). The cost per pixel is about
90 steps x up to 9 texture reads; dynamic resolution (`adapt()` in nuke.js)
drops the volume to as low as 28% of the screen resolution to hold 60 fps.
Check on the iPad with `/demo/nuke.html` (fps shown top left); if it can't
hold 60 even at 28%, lower `uSteps` (90) or drop the two self-shadow samples
to one.
