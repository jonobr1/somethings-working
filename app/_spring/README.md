# Spring: the rigged logomark

A real-time 3D version of the Something’s Working coil, rigged with a simple bone chain and driven by a small physics simulation. Demo: `/spring`.

## Files

| File | What it does |
| --- | --- |
| `spring-sim.ts` | Framework-free physics: a 24-node mass–spring chain up the coil's axis with gravity, floor contact, coil-on-coil "solid" contact (inelastic), and a hover spring for floating. It also holds the lean wobble, spin, and the end-over-end walk. Actions are queued tasks. |
| `spring-rig.ts` | Builds the coil mesh: a helix of about 3¼ turns swept with a round wire (a thick noodle) and hemispherical tips, with exact normals. Proportions are fitted to the SVG mark. It also builds the skeleton (root + 24 joints) and turns sim state into joint transforms (`solvePose`, with an optional twist about the coil's own axis). |
| `spring-stage.tsx` | React client component: renderer, studio lighting (room environment, key light with self-shadowing, rim), the floating pose, idle spin, orbit controls, optional lil-gui panel, autoplay, click-to-pop. |
| `spring-logomark.ts` | The fitted logomark view: camera angle, roll, lean and placement in the SVG's viewBox units, plus `setLogomarkCamera()`, `applyLogomarkPose()` and `logomarkTilt()` (the mark's roll as a rotation of the coil, used by the floating pose). |
| `spring-fit.ts` | Dev tool that produced those numbers: renders the coil's silhouette and fits it to `public/brand/logomark.svg`. |
| `spring-export.ts` | Bakes each action into a keyframed clip and exports a `.glb` (skinned mesh, 24 joints, 5 clips) for Blender, Spline, `<model-viewer>`, etc. |

## Use it on a page

```tsx
import SpringStage, { type SpringHandle } from '../_spring/spring-stage';

const spring = useRef<SpringHandle>(null);

<SpringStage ref={spring} className="spring" finish="midnight" orbit />
<button onClick={() => spring.current?.play('pop')}>Pop</button>
```

The stage fills its container, so give the container a size. Props:

- `finish`: `midnight | carrot | forest | sky | chrome | cream`.
- `pose`: `float` (default) or `logomark`.
- `orbit`: drag to look around, scroll or pinch to zoom (no panning). The camera starts at the mark's angle; `resetView()` on the handle goes back there.
- `gui`: a lil-gui panel with material sliders (colour, roughness, metalness, clearcoat, specular, IOR, sheen, iridescence, reflections), light (exposure, environment, key, rim), shape (wire radius, and wire length in turns), and idle spin. Both shape sliders rebuild the coil, skeleton and sim live. Wire length keeps the pitch, so more wire means a taller spring, and the camera refits to it. Changing it by whole turns keeps the ends where the logomark has them. It follows `finish` changes. It's meant for tuning: copy the values you like into `FINISHES` in `spring-stage.tsx`.
- `spin`: idle turn about the coil's own axis, rad/s (default 0.45; 0 for none).
- `autoplay`, `interactive` (a click pops it; an orbit drag doesn't), `follow` (keeps the coil centred while it walks or jumps), `frame` (world units that always fit in view; the coil is about 1.07 tall).

**Floating** (`pose="float"`): the coil hangs in the middle of the stage, tilted to the logomark's angle (the mark's roll is applied to the coil, so orbiting behaves normally), and turns slowly about its own axis. While idle it's weightless, so it hangs evenly spaced, and a critically damped hover holds it in place. When an action starts, gravity snaps back on, because pop, bounce and slinky need a floor to push off. The floor is invisible, at the coil's resting base. When the action ends, gravity fades out in about a fifth of a second and the hover settles it back. The view follows halfway vertically, so a pop still reads as a jump without leaving the frame.

**Logomark** (`pose="logomark"`): freezes the coil in the mark's pose and frames it with an orthographic camera, so it lands where the SVG would draw: contained in the stage box like `object-fit: contain`. Swap an `<img src="/brand/logomark.svg">` for a stage of the same size and the silhouette stays put. Actions are ignored in this pose; switching back to `float` restarts the sim from rest.

Actions: `play('push', { direction: ±1, strength })`, `play('pop', { strength })`, `play('bounce', { hops })` (default 2), `play('slinky', { height })` (default 1.7× the coil's length), `play('walk', { steps, direction: ±1 })` (default 1 step, one end-over-end flip). Actions queue; `stop()` clears the queue.

**Timing is cartoon-fast.** The sim runs at `tempo: 3`: three simulated seconds per real second, for springs, gravity and hover alike, so the physics stays consistent. Each action's phases are short on top of that. Damping is springy during an action (`damping: 0.2`) and heavy once it ends (`settleDamping: 0.6`), so the coil overshoots once or twice and snaps still instead of ringing. Measured on the default coil, main motion and then fully still:

| Action | Main motion | Fully still |
| --- | --- | --- |
| Push | 0.30 s | 0.56 s |
| Pop | 0.48 s | 0.72 s |
| Bounce | 0.59 s | 0.74 s |
| Slinky | 0.43 s | 0.65 s |
| Walk (1 step) | 0.23 s | 0.47 s |

Pop and bounce squeeze no deeper than 0.75 units, so a longer coil jumps about as high and as fast. The timings hold from 1.5 to 8 turns; at 1.5 turns, slinky (0.81 s) and bounce (0.77 s) run slightly over.

Users with reduced motion get no idle breathing, no idle spin and no autoplay. Actions still run when triggered on purpose.

## How the rig works

- **Bones:** the root has 24 joints as direct children, evenly spaced up the axis at bind time. Each vertex is skinned to the two joints bracketing its height. The joints are siblings rather than a parent chain, so any pose can be written directly: uneven compression, arcs, landing on the other end.
- **Twist:** the idle spin turns each joint about its own axis rather than turning the whole rig, so the direction the coil bends and walks in doesn't rotate with it.
- **Axial motion:** each joint follows one sim node. Squeeze the nodes and the coils between them close up. Joints also scale radially with local compression (a slight bulge when squeezed, slimmer when stretched).
- **Bend:** the backbone is a circular arc of the coil's current length, planted at the bottom node. `lean` is a damped spring, used for wobble after a push. While walking, the bend sweeps 0 → π (the free end arches over and lands). The sim then flips which end is the bottom, and the bend sweeps π → 0 (the trailing end gathers up). After every step the coil stands on its other end, like a real slinky.
- **Slinky drop:** the coil is softened while the top is lifted, so it can't lift its own base. When it's released, the top collapses onto the bottom, which stays put until the wave arrives. The coil then re-stiffens.

## Plan: what's done, what's next

1. **Done: procedural model + rig + sim.**
2. **Done: fit to the mark.** `spring-fit.ts` searched turns, coil radius, wire radius, phase, handedness, camera elevation and roll, the stack's lean, and placement. It scores the overlap of the coil's silhouette with the SVG (chamfer distance to get close, then intersection over union). With a round wire the result is 3.02 turns, left-handed, coil radius 0.37 of its height, wire radius 0.028, seen from 32° above with the image rolled 18°, and the stack leaning back as it rises. Overlap with the SVG is about 68% (IoU). The rest is hand-drawing that a real helix can't produce: the mark's back arcs on the left swing wider than any projected circle, and its gaps and fillets are drawn.

   On top of the fit, deliberately:
   - **Thicker wire** (0.034), for a thick-noodle feel.
   - **Longer ends.** In the spirit of the mark, the top and bottom rings should read as complete. Both ends carry on round at the same pitch until, seen from the mark's angle, each tip stops one wire thickness short of the neighbouring loop (4 wire radii between centrelines): +0.056 turn at the bottom and +0.154 at the top. So the coil is 3.23 turns and 1.07 tall. `LOGOMARK_VIEW.axisHeight` keeps the fitted span centred where it was.

   `pose="logomark"` freezes the coil in this pose. Getting closer to the drawing needs a non-circular, slightly irregular loop: see step 3.
3. **Authored hero asset.** Export the `.glb`, then in Blender: add UVs, push the back-left arcs out to the mark's hand-drawn shape (use the logomark camera from `spring-logomark.ts` and the SVG as a background reference), and bake an AO/curvature map for the cream and ceramic finishes. Re-import, keeping the same joint names so the sim still drives it.
4. **Site integration.** Possible placements: next to the "Let's talk" CTA (idle, pops on hover), as the loading/transition element between pages (walks across), and as the 404. Lazy-load three.js only when the stage scrolls into view. Show the SVG mark as a poster until the first frame renders. Keep it to one stage per viewport.
5. **Direct manipulation.** Drag the top to stretch it (drive `holdTop` from the pointer), let scroll velocity compress it, and nudge it when the cursor passes by.

## Dev hooks

In development, `window.__spring` exposes `sim`, `rig`, `camera`, `controls`, `spin` (a ref; set `.current` to change the idle spin), `advance(seconds)` (steps the sim deterministically; useful when the tab is throttled) and `exportInfo()` (round-trips the `.glb` through `GLTFLoader` and reports bones and clips).

`window.__springFit.run()` reruns the logomark fit (about a minute; progress in `__springFit.status`). `__springFit.result` holds `{ coil, view, iou, overlay }`, where `overlay` is a PNG data URL: SVG only in red, coil only in blue, both in black. Fits are always 1 unit tall and centred at mid-height (`axisHeight: 0.5`). To copy one across, redo the end extension above: add the extra turns at the same pitch (height = turns ÷ fitted turns), shift `phase` by the bottom extension, and set `axisHeight` to the fitted span's mid-height inside the longer coil. Then update `DEFAULT_COIL` (`spring-rig.ts`) and `LOGOMARK_VIEW` (`spring-logomark.ts`). Pass `{ from: { coil, view } }` to refine from a known fit instead of searching from scratch. On `/spring`, the **Logomark** button shows the pose and **Compare with SVG** lays the mark over it in carrot.
