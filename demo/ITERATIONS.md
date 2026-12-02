# Detonation VFX: review log

DEMO ONLY. The effect lives in `src/demo/nuke/` (nuke.js: timeline, camera,
passes; shaders.js: volume and composite GLSL; noise.js: 3D noise texture).
Preview: `npm run dev`, then `/demo/nuke.html` (`?t=3` for one frame).
Frames: `node demo/nuke-frames.mjs http://localhost:5173` writes `frames/`
(t = 0.1, 1, 3, 6, 10 s at 1920x1080).

Each iteration: render the five frames, score each phase 1 to 10, note the
weakest area, fix it. Stop when every phase is 8+ or after 25 iterations
(the limit was 8 for iterations 1 to 8, then raised to 25).

Heat distortion and camera shake only show in motion, so stills can't score
them; they're checked in the live preview instead.

Frames here are rendered by a software GPU (SwiftShader), which matches the
real output but says nothing about speed: frame rate has to be checked on a
real device with the preview page's fps readout.

| Phase | It. 1 | It. 2 | It. 3 | It. 4 | It. 5 | It. 6 | It. 7 | It. 8 | It. 9 | It. 10 | It. 11 | It. 12 | It. 13 | It. 14 | It. 15 | It. 16 | It. 17 | It. 18 | It. 19 | It. 20 | It. 21 | It. 22 | It. 23 | It. 24 | It. 25 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Flash | 5 | 5 | 5 | 5 | 5 | 4 | 4 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 8 | 8 | 8 | 8 | 8 |
| Fireball expansion | 3 | 4 | 4 | 5 | 5 | 3 | 5 | 5 | 6 | 6 | 6 | 6 | 5 | 6 | 6 | 7 | 7 | 7 | 7 | 7 | 7 | 8 | 8 | 8 | 8 |
| Shockwave / condensation ring | 2 | 5 | 5 | 5 | 5 | 4 | 5 | 5 | 5 | 5 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 8 | 8 | 8 | 8 | 8 | 8 |
| Mushroom cap with toroidal roll | 3 | 3 | 5 | 6 | 6 | 6 | 6 | 6 | 6 | 6 | 6 | 6 | 6 | 6 | 6 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 8 | 8 | 8 |
| Stem formation | 4 | 4 | 4 | 5 | 5 | 5 | 5 | 5 | 6 | 6 | 6 | 6 | 6 | 6 | 6 | 6 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 8 | 8 |
| Ground dust skirt | 3 | 4 | 4 | 4 | 5 | 5 | 5 | 5 | 5 | 6 | 6 | 6 | 6 | 6 | 6 | 6 | 6 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 8 |
| Slow dissipation | 3 | 3 | 3 | 5 | 5 | 5 | 5 | 5 | 5 | 5 | 5 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 8 | 8 |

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

## Status after 8 iterations

The loop paused at its first 8-iteration limit, short of the 8+ goal: final scores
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

## Iteration 9 (limit raised to 25)

**Weakest: stem formation (5)** (tied with shock, skirt and dissipation;
first on the list above). A smooth tapered tube that stops at the cap.

**Fix:** the stem gets domain distortion like the cap (its outline billows);
its noise is rotated around the vertical axis by an angle that grows with
height and time, so the dust appears to spiral up (the inflow that feeds
the cloud); and its top widens into a funnel that merges with the cap's
underside instead of poking into it.

**Result:** the stem billows and opens into a dark funnel under the cap at
t=10. Stem 5 to 6.

## Iteration 10

**Weakest: ground dust skirt (5)** (tied; next on the list). Still a solid
tan "dune" with a straight-edged, trapezoid outline.

**Fix:**
1. *Dust, not sand:* about half the density and softer erosion, so light
   passes through it.
2. *Shape:* a low, broad body with a taller billowing front (the base surge
   rolls outward), fading out gradually instead of a hard edge.
3. *Aerial perspective in the volume:* until now only the ground faded into
   haze with distance. Now every smoke sample is blended toward the sky
   colour by its distance from the camera (1 - e^(-k*d)), which pushes the
   far skirt and the big cloud back in depth, as real air does.

First render: the haze was too strong (0.7 of the sky colour at 15 km): the
cap lost its contrast. Halved (rate 0.035 to 0.022, mix 0.7 to 0.35).

**Result:** the skirt reads as translucent dust, and the far parts of the
scene sit back in depth. Skirt 5 to 6.

## Iteration 11

**Weakest: shockwave / condensation ring (5)** (tied with dissipation; next
on the list). The Wilson dome is gone before t=3, the collar around the stem
is too faint to see at t=6, and the shock itself is never visible.

**Fix:**
1. *Collar:* about three times denser and wider, a thin white band, plus a
   second, higher ring a little later (real tests often show two or three).
2. *Wilson dome* stays until ~3.5 s.
3. *Refraction ripple:* the composite pass bends the image in a thin band at
   the shock front's on-screen radius (the shock sphere projected around the
   burst point), so in motion the shock reads as an expanding wobble in the
   air, as it does in real footage.

**Result:** the most dramatic change since iteration 3. At t=3 a huge,
translucent Wilson dome hangs over the fireball, as in real test films; at
t=6 two condensation collars frame the cap and stem, like the classic
test photographs. Shock 5 to 7. (The dome's streaks repeat a little too
regularly: a later fix.)

## Iteration 12

**Weakest: slow dissipation (5).** At t=10 (halfway through dissipation) the
cloud is still dense and complete; nothing breaks up.

**Fix:**
1. *Anvil spread:* during dissipation the cap's ring keeps widening and its
   top flattens, the way the top of a mushroom cloud spreads out along the
   stable air above.
2. *Holes:* the erosion threshold rises with dissipation, so the thinnest
   parts vanish first and gaps open through the cloud (a "dissolve" driven by
   the noise rather than a uniform fade).
3. *Stem from the bottom up:* the updraft dies, so the stem's base thins out
   first and the gap climbs toward the cap.
4. *Greyer and flatter:* lower sun contrast and a greyer albedo as it
   disperses.

**Result:** at t=10 the stem has come away at the base and the cap is
greyer, fluffier and opening up. Dissipation 5 to 7. But the cap now reads
as a generic cumulus rather than a rolling ring.

## Iteration 13

**Weakest: mushroom cap with toroidal roll (6)** (tied with fireball, stem
and skirt; the centrepiece). A still frame should show the ring: the
classic cap is a doughnut whose underside is hollow, with the stem going
into its middle, and whose outer edge curls under.

**Fix:**
1. *Smaller, flatter dome* so it stops swallowing the torus.
2. *Fatter tube* (the ring's cross-section) from the start.
3. *Hollow underside:* coverage is cut away under the centre of the ring, so
   from below you see the doughnut and the stem entering it.
4. *Light from the cap's hot core:* a second, warm light at the cap centre
   (fading as the cap cools) lights the underside and inner faces orange,
   which models the roll: the inner, rising side glows and the outer,
   falling side stays dark.

**Result:** not an improvement. At t=6 the cap reads as a drum: the upper
condensation collar sits right at the cap's top edge like a lid. And the
new core light is strong while the fireball is still hot, so at t=3 the
fireball is washed out to pale peach instead of glowing orange. Cap stays
6; fireball drops to 5.

## Iteration 14

**Weakest: fireball expansion (5).** Caused by iteration 13's core light,
which is brightest exactly while the fireball is hottest (it added
lighting on top of the emission, flattening the hot/cool mottling).

**Fix:** the core light only switches on once the torus has formed (x the
sphere-to-torus blend) and at about a third of the strength. Also the
collars move down to 1.8 and 2.9 km, around the stem below the cap (where
real photographs show them), which removes the "drum lid".

**Result:** the collars now sit around the stem below the cap (a flat ring
at ~1.8 km and one at the cap's lower edge), so the drum lid is gone. The
t=3 fireball was still pale; the cause was iteration 13's fatter tube (more
cool, sunlit smoke wrapped around the hot core while the shape is half
sphere, half torus), so the tube now starts at 0.85 and grows to 1.7 later.
With that, the t=3 fireball is mottled orange again. Fireball back to 6.

## Iteration 15

**Weakest: fireball expansion (6)** (tied with cap, stem, skirt; the one with
the clearest fix). At t=1 it's still a white blob under the dome. Emission
was heat^2.2 x 90: even at half heat that's ~20x white, and ACES maps
anything that bright to white-yellow, so no orange survives.

**Fix:** emission strength 90 to 38. The hottest core (heat near 1) is still
far above white, so the flash and core bloom as before, but the orange and
red parts now land inside the tone curve's colourful range. This is the
key idea of HDR grading: decide which values should clip to white and which
should keep their colour, and scale light so they fall on the right side.

**Result:** at t=1 the fireball now shows a textured white-yellow core
inside orange behind the dome. But at t=3 it no longer glows: a brownish
smoke ball with white sunlit puffs. Fireball stays 6 (better early, worse
at 3 s).

## Iteration 16

**Weakest: fireball expansion (6)** again. With less emission, the heat now
fades too fast: its time constant of 1.7 s leaves 17% at t=3, and heat^2.2
turns that into almost nothing. Real footage shows the fireball glowing a
deep orange for several seconds while the smoke envelope forms around it.

**Fix:** slower cooling (time constant 1.7 to 2.8 s) and a gentler
heat-to-glow curve (exponent 2.2 to 1.7), so medium heat still glows orange
instead of going dark.

**Result:** the t=3 fireball glows orange-red again, and at t=6 the cap's
underside glows red from inside, which also helps the cap read as a hot,
rolling ring. Fireball 6 to 7, cap 6 to 7.

## Iteration 17

**Weakest: stem formation (6)** (tied with the skirt). Next to the cap it is a
thin, pale column; real stems are thick, dark, churning columns of dust and
debris that flare out where they meet the ground.

**Fix:** about 1.6x wider, a stronger flare at the base (it merges into the
dust skirt), denser, and more dust-coloured, so it shades like a solid
column.

**Result:** the stem is a thick, dark, churning column at t=10, and flares
into the ground. (Its base glows red at t=6; a bit strong, but plausible
for a hot debris column.) Stem 6 to 7.

## Iteration 18

**Weakest: ground dust skirt (6)**, the only phase below 7. From the side it
is still a trapezoid: a flat top with straight sloping sides. A real base
surge is a low ring of uneven, rolling lobes.

**Fix:** the height is driven much more by noise: the top edge gets twice
the push, and a low-frequency "lobe" pattern around the ring raises some
sectors and lowers others, so there is no flat plateau and the outline
breaks into separate rolling masses.

**Result:** the outline of the skirt now breaks into separate rolling
masses of dust, higher in some sectors than others; no more plateau.
Skirt 6 to 7. Every phase is now at 7.

## Iteration 19

**Weakest:** all phases tie at 7; the condensation collars (part of the
shockwave phase) are the most visibly wrong. At t=6 they look like two flat
white discs, like Saturn's rings around the stem.

**Fix:** a fatter tube (squashed 1.9x instead of 3x), whose height wobbles
around the stem, broken into arcs by a low-frequency noise around the ring,
with a coarser and softer edge erosion.

**Result:** one lumpy, puffy ring of cloud around the stem, thicker on one
side. Better, but the Wilson dome at t=3 still looks like a screen door
(fine regular grain). Shock stays 7.

## Iteration 20

**Weakest: shockwave / condensation (7)**, the Wilson dome. Its grain came
from noise sampled at high frequency across the shell.

**Fix:** sample the noise by direction on the shell (so the pattern is
stretched along the shell, not across it), at low frequency, and use a
softer, squared shell profile. A Wilson cloud is a smooth, milky veil with
soft bands, and that's what this produces.

**Result:** at t=3 a soft, milky dome with streaks running down its sides,
thicker toward the top. Shock 7 to 8.

## Iteration 21

**Weakest: flash (7).** At t=0.1 the frame was a big, featureless white
disc on a grey sky. Digging in showed the disc wasn't the fireball at all:
the fireball was only about 30 px wide, and the disc was the sky glare plus
bloom around it, clipped to white.

**Fixes:**
- **Exposure:** the virtual camera now starts stopped right down (5% of
  normal) and opens up over the first 2 s. High-speed footage of tests looks
  exactly like this: a black sky with a bright dome of fire, because the
  camera is set for the fireball, not the scene.
- **Glare:** the tight glare lobe around the fireball was much too wide, so
  it now has three lobes: wide and faint, medium, and a very tight bright one.
- **Growth:** the fireball grows faster in the first instant (a power curve
  inside the exponential), so at 0.1 s it is a sizeable dome sitting on the
  ground. The size at 1 s and later barely changes.
- **Hot gas:** the fireball's own light no longer lights the hot gas itself
  (that light is for the cooler smoke around it); hot gas shows its emission
  colour. The first instant also gets a granular surface and a cooler edge.

**Result:** at t=0.1 a glowing dome on the horizon, against a dark sky, with
a hotter centre: it reads like the first frames of real test footage. The
granular surface is mostly lost in bloom at this size. Flash 7 to 8.

## Iteration 22

**Weakest: fireball expansion (7).** At t=1 the fireball was still a smooth
white blob: the granular surface from iteration 21 only switched on above
75% heat, and by 1 s the heat is at 70%.

**Fix:** the granulation now runs from 90% heat down to 50% (so it fades out
around 2 s), its cell size scales with the ball so it stays visible as the
ball grows, and it drifts slowly over time so the surface boils.

**Result:** at t=1 a mottled, irregular fireball with darker seams and hot
spots, inside the milky Wilson veil. Fireball 7 to 8.

## Iteration 23

**Weakest: mushroom cap (7).** At t=6 the cap looked pink: red glow spread
evenly over bright white smoke.

**Fixes:**
- **Soot:** smoke next to hot gas is now dark brown, so the glow reads as
  fire seen through smoke rather than tinted cloud.
- **Deeper glow:** the cap's glow is concentrated deep inside the rolling
  ring (a power curve on the depth), not spread to its surface.
- **Stem glow:** the stem only glows at its top, where it feeds the cap; its
  red base was too strong (noted in iteration 17).

**Result:** a dark, sooty, rolling cap with red fire showing through the
gaps and a sunlit white top, on a dusty, non-glowing stem. Cap 7 to 8.

## Iteration 24

**Weakest: stem (7)** (tied with skirt and dissipation). At t=10 the stem
ended in mid-air above the skirt, because the dissipation erased it from
the bottom up completely.

**Fix:** the dissipation now leaves 28% of the stem's density behind as a
thin haze of dust, so the column still reaches down into the skirt while
the solid part retreats upward.

**Result:** the classic silhouette: the stem fades down into the dust at its
base. Stem 7 to 8, and the t=10 frame as a whole now reads as a convincing
late-stage cloud, so dissipation 7 to 8 as well.

## Iteration 25

**Weakest: ground dust skirt (7)**, the last phase below 8. It was evenly
lit tan, so it read as a flat shape rather than a rolling mass.

**Fixes:**
- **Self-shadow near the ground:** low dust gets darker toward the ground,
  because sunlight can't get underneath a rolling surge.
- **Colour variation:** a low-frequency noise varies the dust colour between
  darker and paler soil, so it's not one flat tone.

(First try didn't compile: `patch` is a reserved word in GLSL, renamed to
`soil`.)

**Result:** billowing dust with dark bases and lighter tops, clearly
separate masses. Skirt 7 to 8.

## Final status (iteration 25 of 25)

**Every phase is at 8.** Final scores: flash 8, fireball 8, shockwave and
condensation 8, cap 8, stem 8, skirt 8, dissipation 8.

**What would push it past 8**, for the record:
- **Resolution:** the volume is rendered at a fraction of full size and
  upscaled. At full size the fine surface detail would be sharper, but that
  costs too much for 60 fps on an iPad.
- **More octaves of noise:** smaller-scale turbulence on the cap's surface.
- **True light scattering:** multiple scattering inside the cloud (light
  bouncing around inside it), which makes real clouds glow softly at their
  edges.

**Performance:** the frames are rendered with a software GPU (SwiftShader),
which can't measure frame rate. The changes since iteration 17 add a few
texture lookups per sample, which is small next to the existing cost. The
dynamic resolution (0.28 to 0.6 scale) adapts to hold 60 fps. Check the fps
counter on a real device: `demo/nuke.html` shows it.


---

# Part 2: closing title and apocalyptic regrade

**Brief:**
- **Closing title:** a 3D title, "Nuking the competition", rising out of the dust at about 10 s and holding for 3 s. It floats gently and lands with a small shockwave ripple.
- **Regrade:** dark overcast sky; a blackbody fireball with black soot; charcoal smoke and dark brown dust; the fireball as the main light; embers and ash.
- **Post-processing:** crushed blacks, teal-orange, vignette and grain, with the condensation kept white.
- **Scoring:** the frames are now 0.1, 1, 3, 6, 10, 10.5 and 12 s. Four items join the rubric: title readability, title integration, apocalyptic mood and colour contrast. The loop runs until all of them reach 8, or 10 iterations.

**Baseline:** the iteration 25 frames, before this part. Mood 2 (pale blue sky, white cumulus, beige dust, flat light) and colour contrast 4.

| Item | R1 | R2 | R3 | R4 | R5 | R6 |
|---|---|---|---|---|---|---|
| Flash | 5 | 5 | 6 | 6 | 8 | 8 |
| Fireball expansion | 6 | 7 | 8 | 8 | 8 | 8 |
| Shockwave / condensation ring | 5 | 6 | 6 | 8 | 8 | 8 |
| Mushroom cap with toroidal roll | 6 | 6 | 7 | 7 | 7 | 8 |
| Stem formation | 7 | 8 | 8 | 8 | 8 | 8 |
| Ground dust skirt | 6 | 6 | 6 | 8 | 8 | 8 |
| Slow dissipation | 7 | 8 | 8 | 8 | 8 | 8 |
| Title readability | 6 | 7 | 8 | 8 | 8 | 8 |
| Title integration | 6 | 6 | 8 | 8 | 8 | 8 |
| Apocalyptic mood | 7 | 8 | 8 | 8 | 8 | 8 |
| Colour contrast | 6 | 7 | 7 | 7 | 8 | 8 |

## R1: the regrade and the title, first pass

**Title (`title.js`):**
- **Text:** "NUKING THE / COMPETITION" on two lines, so it fits an upright iPad too.
- **Font:** Inter Display Black, converted to Three.js's typeface JSON by `demo/make-font.py`. Only the 69 characters needed are kept (18 KB). The license is in `src/demo/nuke/fonts/OFL.txt`.
- **TextGeometry settings:**
  - Size 1 with depth 0.24.
  - Bevel: thickness 0.06, size 0.035, 4 segments. A rounded bevel gives every letter a rim that catches light. Without it, the extruded edges are hard 90-degree corners and the text reads as flat.
- **Two materials:** TextGeometry puts the letter faces in group 0 and the sides and bevel in group 1, so each part gets its own material.
  - **Faces:** emissive "hot metal". They give off their own light, so they stay readable over any background.
  - **Sides:** darker, shinier metal that reflects an environment map.
- **Environment map:** a tiny generated "sky" (dark purple above, red-orange horizon, an orange hot spot toward the cap), turned into a blurry-reflection map with PMREM.
- **Lights:** a warm light from the cap behind, an orange underlight from the dust, and a dim purple-and-orange ambient.
- **Rendering:** the title goes into its own HDR image.
  - **Hidden by dust:** the volume pass now also outputs the smoke's transparency between the camera and the title's plane. The composite uses it to hide letters behind dust, so the title really rises out of the dust instead of being pasted on top.
  - **Below the ground:** a clipping plane at ground level hides the part still under the ground.
  - **Ripple:** a ring of dust and a glowing line race out on the ground where the letters break through, plus a small screen-space ripple.

**Regrade:**
- **Sky:** charcoal and bruised purple at the zenith, a dull red-orange horizon, reddening over time (`uRed`).
- **Smoke and dust:** charcoal smoke, dark brown dust, scorched ground.
- **Condensation:** vapour gets its own weight in the density function, so the Wilson dome and the collars stay white while everything else goes dark.
- **Blackbody ramp:** soot black, deep red, orange, yellow, white.
- **Lingering glow:** the cap glow decays over 7 s instead of 2.6 s and sits on the underside of the roll. The stem has a glowing core.
- **Lighting:** the fireball as a light decays over 9 s instead of 3.5 s, and the burning ground bounces orange light up into the smoke.

**Post-processing and particles:**
- **Grade pass:** runs after ACES. It crushes the blacks, adds a teal-orange split that leaves near-white alone, a vignette and fine grain.
- **Embers and ash (`particles.js`):** GPU point sprites whose positions are computed from time, so any frame renders on its own. Embers are additive and brighter than white, so they bloom. Ash is dark flakes with normal blending.

**Result:** the mood changed completely: dark sky, red horizon, sooty cap with a glowing core.

**Problems:**
- The Wilson dome and collars blew out to glowing white.
- The 0.1 s fireball looked like a dark donut.
- The embers read as a starfield.
- The title was pale yellow with star-like glints.
- The cloud was almost gone by 12 s.

## R2: vapour, soot, embers, title

**Fixes:**
- **Vapour:** about 3x dimmer, so it reads as white cloud rather than a light source.
- **Soot:** only once the gas has cooled (below 85% heat); the white-hot first instant has no soot.
- **Embers:** fewer, about half the size, dimmer, closer to the column, and starting later.
- **Title:** deeper orange emission and less reflective faces.
- **Dissipation:** removes up to 55% instead of 75% of the density, so a cloud stays behind the title.

**Result:** much better overall, but the title was still flat orange, and the 3 s shock dome was an opaque cream bowl.

## R3: hot-metal title, fireball ring

**Title:**
- **Hot-metal texture:** the faces get an emissive texture (procedural noise with brighter veins, made on a canvas). TextGeometry's face UVs are the letters' x/y positions, so a tiling texture flows evenly across the words. That is why no UV unwrapping was needed.
- **Glint limit:** a soft cap on the brightest pixels, so bloom gives a gentle halo on the edges rather than star flares.

**Fireball:**
- **Ring:** the fireball's outer layer was being lit by its own light, which made a bright rim around a dimmer middle. In its first instant it's all emission now.
- **Wilson dome:** 2.2x thinner.

**Result:** the title reads as ember-orange forged metal with a dark outline: readability and integration 8.

## R4: a lit skirt, a translucent dome

**Skirt:** a black silhouette, because the fireball's light (a point light) fell off too fast to reach it.

**Fixes:**
- **Area light:** the glowing cap now also acts as a broad, soft light that reaches the stem and skirt.
- **Ground bounce:** stronger, and it follows the cap glow.
- **Wilson dome:** its density goes with the square of its strength, so by 3 s it's a faint, translucent veil with the fireball visible through it.

**Result:** skirt and shock 8.

## R5: flash and colour contrast

**Flash:** at 0.1 s the ball was orange, not white-hot. Its emission is now 5x stronger in the first instant, so ACES pushes it to white with a yellow-orange halo.

**Colour contrast:** it was orange against warm purple, two neighbours on the colour wheel.
- **Upper sky:** now a cool slate with a purple band below it. Slate is the complement of orange.
- **Teal-orange split:** 30% stronger.

**Result:** flash 8, colour contrast 8.

## R6: cap form

**Cap:** the 6 s cap was a flat, hazy brown. The haze mixed it toward the bright horizon colour even high up, and the weak overcast sun gave it no shape.

**Fixes:**
- **Haze:** now uses the sky colour in the actual view direction.
- **Sunlight:** a bit stronger, with deeper self-shadowing, so the billows have lit tops and dark undersides again.

**Result:** cap 8. Every item is at 8; done after 6 of 10 iterations.

**Checks:**
- **Portrait:** on an upright iPad (768 x 1024) the title fits, at 12 s.
- **Playback:** real-time playback runs with no errors.

**Frame rate:** still not measurable here (software GPU).
- **Added cost:** the title pass (full resolution, 4x MSAA, only after 9.8 s), 8 outline taps in the composite, about 2,700 particles and the grade pass. All of it is small next to the volume pass.
- **What keeps 60 fps:** the dynamic resolution still applies.

---

# Part 3: logo intro into the detonation, one continuous shot

**Brief:**
- **No cut:** the logo intro becomes the detonation in one continuous shot.
- **Transition, about 0.5 to 1 s:** the logo heats up, a flash starts at its centre and backlights it, it breaks into embers pulled into the fireball, and a 2 to 4 frame afterimage follows.
- **Tone:** the same grade across both halves.
- **Logo animation:** unchanged.
- **Scoring:** continuity, from frames every 0.1 s across the transition.

**Before:** at 2.2 s a black WebGL canvas appeared over the logo: a hard cut. Continuity 2.

## How it's blended

**Handover with identical pixels (`handoff.js`):**
- While the logo animates, the finished intro is redrawn at the canvas's pixel size from the real page layout: the background colour, the white card with its shadow, and the logo SVG.
  - Canvas `shadowBlur` 30 gives the same Gaussian as the CSS `box-shadow` 30px blur.
  - The SVG is rasterized at its final on-screen size, so it stays sharp.
- At the handover, the canvas draws its first frame from those textures before it becomes visible, so showing it changes nothing on screen.
- Measured: a 0.12 mean difference out of 255. The only differences are sub-pixel anti-aliasing on the logo's edges.

**Framing:** the explosion's camera starts aimed so the detonation point is exactly where the logo's centre was.
- From there it tilts up to the main framing over 0.35 to 3.4 s, as the fireball rises.
- It's one continuous camera move, so the logo turns into the fireball in place.

**Where the transition runs:** in display space, after ACES (`handoffFrag`). The first frame is the intro's real colours. The film grade (`gradeFrag`'s new `uStrength`) fades in from 0 to 1 while the logo heats, so by the flash both halves share the same grade. The change is hidden under the heat colours and the darkening.

**1. Heat (−0.6 to −0.1 s):**
- **Colour:** the logo's ink is recoloured along the same blackbody order as the fireball: navy, deep red, orange, yellow, white-hot.
- **Glow:** a halo from a blurred copy of the ink (a high mip level of its texture).
- **Darkening:** everything not glowing darkens, as the camera stops down, the same auto-exposure idea as the explosion's opening. So the grey room becomes the explosion's dark sky without a cut.
- **Shimmer:** noise-driven wobble near the logo, the same trick as the fireball's heat haze.

**2. Flash (−0.24 to 0 s):**
- A light grows from the logo's centre, behind the letters: it lights the dark card and background first, so the glowing letters are backlit.
- Then it washes them out to full white.
- The white then fades (0 to 0.5 s) to reveal the explosion, which at that moment is a fireball at exactly the logo's spot.

**3. Fragments (0 to 0.6 s):** the logo's ink becomes about 2,000 ember sprites, one per ink sample.
- Each gets a short outward kick from the blast, then is pulled in a swirl (accelerating) into the fireball's centre, heating from orange to yellow-white.
- They're drawn on top of the fading white, so they appear as it clears, still in the logo's shape, and then stream into the fireball.

**4. Afterimage (about +0.07 to +0.13 s, 4 frames at 60 fps):** a faint dark, warm silhouette of the logo, multiplied into the fading flash, like the dark spot left after looking at something very bright. Then it's gone.

## Iterations

| Item | H1 | H2 | H3 |
|---|---|---|---|
| Continuity | 6 | 7 | 8 |

**H1:** the shot reads as one event.
- **Problem:** teal speckles in the embers and the fireball's core.
- **Cause:** the grade's contrast S-curve assumes values from 0 to 1, and the additive embers go above 1, where the curve turns negative.
- **Fix:** the grade clamps its input first.

**H2:** clean, golden embers. In 2-frame steps (1/30 s), though, the backlit stage lasted only about 2 frames before the white-out, which felt abrupt.

**H3:** the flash starts earlier (−0.24 s) and grows more gradually (radius squared rather than ^1.5).
- **Result:** about 4 frames of light flaring behind the card while the letters wash out, then the white-out, the afterimage and the embers.
- **Continuity:** 8.

**Checks:**
- **Upright iPad (768 x 1024):** the fireball forms on the logo's centre.
- **Main frames:** no regressions. The 0.1 s and 1 s frames are now framed on the detonation point.
- **Real-time playback:** runs from the logo with no errors.

---

# Part 4: the logo intro stutters (measured, then fixed)

**Tools:**
- **`?debug` mode** (`src/demo/nuke/debug.js`): open the app as `/?debug#/`. It shows an on-screen frame-time graph from the intro's start, and at the end downloads `frametimes.csv`.
  - **One row per frame:** timestamp, frame ms, JS ms, draw calls, shader programs, volume samples and phase.
  - **Event rows:** setup steps, new shader programs, WebGL compile stalls and long tasks.
  - **DevTools:** the same steps appear as performance marks and measures named `nuke:...`.
- **`demo/perf-intro.mjs`:** runs that in Playwright and prints a report.
  - **Caveat:** this machine has a software GPU (SwiftShader), so GPU-heavy frames are far slower than on an iPad. Here, frame times only show *where* stalls are. The real findings are main-thread numbers: JS time, setup steps, shader programs, long tasks and allocations.

## What the measurements showed (before)

| Finding | Measured |
|---|---|
| One main-thread freeze while the logo animates | 634 ms, at 0.17 to 0.8 s into the intro |
| Inside it: noise texture built in JS | 280 ms |
| Inside it: warm-up render at full size (shader compiles plus a full raymarch frame) | 248 ms |
| Inside it: title environment map (PMREM) | 70 ms |
| Inside it: WebGL context | 11 ms |
| Shader compiled on first use at the handover (handoff pass) | +1 program |
| Shader compiled on first use at the detonation (ember fragments) | +1 program |
| Title and particles compiled on first use at about 10 s | 46 ms |
| Transition frames still rendering the hidden explosion | 20 draw calls and a full raymarch per frame, behind a fully opaque logo layer |
| Allocations | 14.5 KB per frame (debug off) |
| `KHR_parallel_shader_compile` | not available in this browser; Safari support unknown |

**Why the logo stutters:** the logo is a CSS animation of SVG parts. Browsers run SVG animations on the main thread, so any main-thread work stops them. The blend made it worse: the canvas was attached at full size during the logo animation, so its warm-up drew a full-resolution frame instead of a 1 x 1 one.

## Fixes

1. **Noise texture in a worker** (`noise-data.js`, `noise-worker.js`): the 0.3 s of math runs off the main thread, and the bytes are handed back without copying.
2. **The logo waits at its first frame** (an empty card) until everything is ready, at most 3 s. Then it plays exactly as designed. `intro.js` pauses its CSS animations with the Web Animations API and resumes them when told.
   - **Why:** shader compiling can't be moved off the main thread without `KHR_parallel_shader_compile`, so the only stall-free place for it is while nothing moves.
   - **Cost:** the card sits still for about 0.3 to 0.7 s before the logo starts.
3. **Precompile at 1 x 1 px** (`warmUp`): with the canvas off the page, one frame of each kind is drawn (handover, explosion with embers, title). That compiles every shader, builds the GPU pipeline states and uploads every texture, while queuing almost no GPU work.
   - **Tried and dropped:** warming up at full size. Its queued GPU work then had to finish before the canvas could appear, a 607 ms stall at the handover.
4. **Full-size buffers before the handover** (`allocate`): the hidden canvas is attached, its render targets are allocated with `initRenderTarget` (no drawing), and the first handover frame is drawn into it. Showing it is then just an opacity change.
5. **No hidden rendering:** while the logo layer covers the frame (cover = 1), the raymarch, title, composite, sparks, bloom and output passes are skipped. Only the handover layer and the grade are drawn: 2 draw calls.
6. **Small fixes:**
   - `resize()` does nothing when the size is unchanged. Setting a canvas's width, even to the same value, reallocates its buffer.
   - The title's multisampled target is no longer cleared every frame while there's no title.
   - The camera maths reuses its vectors instead of making about 10 new ones each frame.

## After

| Measure | Before | After |
|---|---|---|
| Logo animating: avg / p95 / max frame | 22.5 / 16.8 / 616.7 ms | 16.7 / 16.8 / 16.8 ms |
| Logo animating: frames over 20 ms | 2 (one 617 ms freeze) | 0 |
| Shader programs created after the logo starts | at handover, detonation and title | none (18 programs throughout) |
| Transition: draw calls / volume samples per frame | 20 / 3.9 M | 2 / 0 |
| Transition: JS per frame | 5.9 ms avg | 0.4 ms avg |
| Explosion: JS per frame | 9.0 ms avg | 1.0 ms avg |
| Title's first frame: JS | 46 ms (compile) | under 3 ms |
| Allocations per frame (debug off) | 14.5 KB | 12.8 KB (mostly Three.js internals) |

**Frame-time notes:**
- **"Over 16.7 ms" frames on the logo:** the remaining ones are 16.8 ms, which is the test browser's timer granularity, not dropped frames.
- **One transition frame still runs 33 to 50 ms here:** a Chrome trace shows it's the headless software compositor reading the WebGL canvas back (`GLES2::ReadPixels` on every commit, 66 ms the first time). Hardware-composited browsers don't do that readback.
- **Explosion frames (150 to 230 ms here):** the software GPU running the raymarch. This is what the `?debug` run on real hardware needs to show.

---

# Part 5: logo born from the fallout (new timeline)

**Brief:**
- **New order:** the detonation starts immediately, with no logo first. The full explosion plays. At about 8 to 9 s the logo forms in the fallout above where the text will sit. The text rises in below it, then logo and text hold as one lockup for about 3 s.
- **Removed:** the logo-to-detonation handover (part 3) is deleted: `handoff.js`, its shader and passes, and `demo/handoff-frames.mjs`.
- **Scoring:** "logo integration" and "legibility", from frames at 8, 9, 10 and 12 s.
- **Debug:** keep `?debug` working and flag spikes while the logo forms.

**What was kept:** the opening camera move (centred on the detonation point, then tilting up as the fireball rises). It works without the logo.

## How it's built (`title.js`)

**Logo geometry:** SVGLoader turns the logo's own SVG paths into shapes. The stroked frame becomes a rectangle with a rectangular hole. ExtrudeGeometry gives them the text's depth and bevel in the same world units: the settings are divided by the SVG-to-text scale. `scale.y = -1` turns SVG's y-down coordinates upright, and Three.js flips the face winding for mirrored objects by itself.

**Materials:** the same ember-metal materials and lights as the letters. The logo's grey parts glow a little yellower, so its two tones still read. The texture coordinates are scaled so the hot-metal grain matches the letters'.

**Forming:**
- About 2,400 embers and 450 soft smoke puffs fly from the fallout (behind and above, toward the cap) to random points on the logo's front faces. Each follows a curved path with its own delay, computed on the GPU from time alone.
- They fade in as they approach and vanish as they land, while the solid logo fades in white-hot (8.5 to 9.1 s) and cools to ember orange.

**Lockup:**
- Logo above (60% of the text's width), a gap of half a letter height, then the two lines.
- The whole block is sized together to fit the screen and floats together.
- The text rises in from the ground at 9.35 s.

**Legibility:** a soft, dark, rounded backing haze behind the logo, plus the existing dark outline.

**Timeline:**
- **Loading:** about 0.5 to 1 s on a dark screen (noise worker, shader warm-up at 1 x 1 px, buffer allocation).
- **Detonation:** at 0 s.
- **Logo:** forms from 8 s.
- **Text:** rises at 9.35 s.
- **End:** 13.8 s.

## Iterations

| Item | L1 | L2 | L3 |
|---|---|---|---|
| Logo integration | 6 | 6 | 8 |
| Legibility | 8 | 8 | 9 |

- **L1:** the lockup works.
  - **Problem:** the smoke read as hard black dots over the whole cap, and particles appeared at full strength at once.
  - **Problem:** the white-hot moment blew out.
- **L2:** smoke made larger and softer, embers start closer and fade in on approach, peak heat halved. Black dots remained.
- **L3:** the cause wasn't the smoke at all. Three.js's AdditiveBlending also adds to the alpha channel, so every ember marked its pixel as covering the scene, and the composite darkened behind it. The embers now use custom blending that adds light but leaves alpha alone.
  - **Result:** embers rise out of the cap at 8.3 s, swarm into the logo's outline at 8.6 s, and the logo is forged white-hot at 9 s, then cools.

## Performance (`?debug` / `demo/perf-intro.mjs`)

**Flagged while forming:** draw calls rose from 19 to 44 while the logo formed, and to 84 with the text. Extruded geometry has a face group and a side group per letter and per logo piece. `mergeGroups` brings that to 2 draws per mesh, after sampling the ember targets.

| Phase | JS per frame (avg / max) | Draw calls |
|---|---|---|
| Explosion | 1.5 / 7.5 ms | 19 |
| Logo forming | 1.3 / 2.2 ms | 26 to 30 (was 44) |
| Text rising | 0.95 / 1.1 ms | 28 to 30 (was 84) |
| Hold | 0.84 / 1.7 ms | 28 (was 82) |

**Main thread:** no shaders compile after the start (18 programs throughout), and no main-thread spikes while the logo forms.

**Frame times here:** 300 to 400 ms, but that's the software GPU and the same in every phase. The `volume_samples`, `draw_calls` and `phase` columns in `frametimes.csv` from real hardware will show whether step 3 adds GPU cost (the title pass's multisampled target and the particles).
