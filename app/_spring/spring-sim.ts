/**
 * Spring physics for the Something's Working coil.
 *
 * The coil is modelled as a 1D chain of point masses along its own axis
 * (node 0 is whichever end is currently on the ground). Neighbouring nodes
 * are joined by damped springs, coils cannot pass through each other
 * (a "solid" spacing), and the bottom node collides with the floor. Every
 * slinky behaviour — sag, compression waves, the collapse after a stretch,
 * the launch after a squeeze — falls out of that chain rather than being
 * keyframed.
 *
 * On top of the axial chain, a few low-dimensional states drive the shape:
 *  - `lean` bends the whole coil into an arc (a damped spring, for wobbles)
 *  - `spin` rotates it about the vertical axis
 *  - `walk` takes over the bend to arch the coil end over end
 *
 * This file is framework-free (no three.js) so it can run headless for
 * baking animation clips or tests.
 */

export type SpringActionName = 'push' | 'pop' | 'bounce' | 'slinky' | 'walk';

export interface SpringSimConfig {
  /** Number of axial nodes. Matches the bone count of the rig. */
  nodes: number;
  /** Rest length of the coil along its axis, in world units. */
  restLength: number;
  /** Whole-coil axial stiffness (force per unit compression of the coil). */
  stiffness: number;
  /** Total mass of the coil. */
  mass: number;
  /** Gravity, world units / s². */
  gravity: number;
  /** Damping ratio of each internal segment (0–1) during actions. Low = ringing. */
  damping: number;
  /**
   * Damping ratio once an action has finished: high, so the coil overshoots
   * once or twice and snaps still instead of ringing on (cartoon timing).
   */
  settleDamping: number;
  /** Damping against the air, per second. */
  airDamping: number;
  /** Fully compressed segment length as a fraction of rest spacing. */
  solidRatio: number;
  /** Lean (bend) natural frequency, rad/s. */
  leanFrequency: number;
  /** Lean damping ratio. */
  leanDamping: number;
  /** Simulation substeps per second (of simulated time). */
  substepRate: number;
  /**
   * Simulated seconds per real second. Everything (springs, gravity, hover,
   * action timings) runs this much faster, which keeps the physics
   * consistent while making every action short and snappy: cartoon timing.
   */
  tempo: number;
}

export const DEFAULT_SIM_CONFIG: SpringSimConfig = {
  nodes: 24,
  restLength: 1,
  stiffness: 42,
  mass: 1,
  gravity: 6,
  damping: 0.2,
  settleDamping: 0.6,
  airDamping: 1,
  solidRatio: 0.2,
  leanFrequency: 7.5,
  leanDamping: 0.5,
  substepRate: 1200,
  tempo: 3,
};

type Task = (sim: SpringSim, dt: number) => boolean;

const easeInOut = (t: number) =>
  t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

export class SpringSim {
  readonly config: SpringSimConfig;
  readonly n: number;
  /** Rest spacing between neighbouring nodes. */
  readonly spacing: number;

  /** Axial positions (height above floor while upright), bottom node first. */
  readonly u: Float64Array;
  /** Axial velocities. */
  readonly v: Float64Array;
  private readonly acc: Float64Array;

  /** True when the rig's tip end (not its base) is the bottom node. */
  inverted = false;
  /** Horizontal position of the bottom node along the walk axis. */
  x = 0;
  /** Signed bend of the whole coil, radians (positive leans toward +x). */
  lean = 0;
  leanVelocity = 0;
  /** Yaw about the vertical axis, radians. */
  spin = 0;
  spinVelocity = 0;
  /** Rest-length multiplier the springs relax toward. */
  stretch = 1;

  /** Bend that overrides `lean` while walking. */
  walkBend: { bend: number; dir: number } | null = null;
  /** Height of the top node above the floor, when held. */
  topHold: number | null = null;
  /** Multiplier on stiffness; actions soften the coil temporarily. */
  softness = 1;
  /** Pin the bottom node to the floor (walking). */
  bottomPinned = false;
  gravityOn = true;
  /**
   * Multiplier on gravity, set by the stage (not by actions). A floating coil
   * eases this to 0 while idle so it hangs evenly spaced instead of sagging.
   */
  gravityScale = 1;
  /**
   * 0–1, set by the stage alongside `gravityScale`. Pulls the whole coil back
   * to resting height (base on the floor) with a critically damped spring,
   * so a weightless coil doesn't drift off after an action.
   */
  hover = 0;
  /** Gentle idle breathing amplitude (fraction of rest length). */
  idleAmplitude = 0.012;

  time = 0;
  private tasks: Task[] = [];
  private accumulator = 0;

  constructor(config: Partial<SpringSimConfig> = {}) {
    this.config = { ...DEFAULT_SIM_CONFIG, ...config };
    this.n = this.config.nodes;
    this.spacing = this.config.restLength / (this.n - 1);
    this.u = new Float64Array(this.n);
    this.v = new Float64Array(this.n);
    this.acc = new Float64Array(this.n);
    this.reset();
  }

  /** Put the coil upright at rest, then let it settle under its own weight. */
  reset(settleSeconds = 1.5) {
    for (let i = 0; i < this.n; i++) {
      this.u[i] = i * this.spacing;
      this.v[i] = 0;
    }
    this.inverted = false;
    this.x = 0;
    this.lean = this.leanVelocity = 0;
    this.spin = this.spinVelocity = 0;
    this.stretch = 1;
    this.softness = 1;
    this.walkBend = null;
    this.topHold = null;
    this.bottomPinned = false;
    this.gravityOn = true;
    this.tasks = [];
    this.accumulator = 0;
    const idle = this.idleAmplitude;
    this.idleAmplitude = 0;
    for (let t = 0; t < settleSeconds; t += 1 / 60) this.step(1 / 60);
    this.idleAmplitude = idle;
    this.time = 0;
  }

  get busy() {
    return this.tasks.length > 0;
  }

  get length() {
    return this.u[this.n - 1] - this.u[0];
  }

  get airborne() {
    return this.u[0] > 1e-3;
  }

  /** Current bend used for posing: walking arc, or the lean wobble. */
  get bend(): { bend: number; dir: number } {
    if (this.walkBend) return this.walkBend;
    return { bend: Math.abs(this.lean), dir: this.lean >= 0 ? 1 : -1 };
  }

  /** Cancel queued actions and release any holds. */
  stop() {
    this.tasks = [];
    this.topHold = null;
    this.walkBend = null;
    this.bottomPinned = false;
    this.gravityOn = true;
    this.stretch = 1;
    this.softness = 1;
  }

  /** Queue an action. Actions run one after another. */
  play(action: SpringActionName, options: Record<string, number> = {}) {
    switch (action) {
      case 'push':
        this.tasks.push(pushTask(options.strength ?? 1, options.direction ?? 1));
        break;
      case 'pop':
        this.tasks.push(
          popTask({ strength: options.strength ?? 1, squeeze: 0.22, hold: 0.04, spin: true }),
        );
        break;
      case 'bounce': {
        // Pogo hops: quick shallow squeezes, each launched from the landing.
        const hops = options.hops ?? 2;
        for (let i = 0; i < hops; i++) {
          const strength = (options.strength ?? 1) * (0.62 - 0.06 * i);
          this.tasks.push(popTask({ strength, squeeze: 0.1, hold: 0.02, spin: false }));
        }
        break;
      }
      case 'slinky':
        this.tasks.push(slinkyTask(options.height ?? this.config.restLength * 1.7));
        break;
      case 'walk':
        this.tasks.push(walkTask(options.steps ?? 1, options.direction ?? 1));
        break;
    }
  }

  /** Advance the simulation by `dt` real seconds (any frame rate). */
  step(dt: number) {
    dt = Math.min(dt, 1 / 20) * this.config.tempo;
    const h = 1 / this.config.substepRate;
    this.accumulator += dt;
    while (this.accumulator >= h) {
      this.accumulator -= h;
      this.substep(h);
    }
  }

  private substep(h: number) {
    this.time += h;
    const task = this.tasks[0];
    if (task && task(this, h)) this.tasks.shift();

    const { n, u, v, acc, config } = this;
    const m = config.mass / n;
    const segments = n - 1;
    const k = config.stiffness * this.softness * segments;
    const zeta = this.tasks.length ? config.damping : config.settleDamping;
    const c = 2 * zeta * Math.sqrt(k * m);
    const breathe =
      this.idleAmplitude && !this.tasks.length
        ? 1 + this.idleAmplitude * Math.sin((this.time * 1.7) / config.tempo)
        : 1;
    const rest = this.spacing * this.stretch * breathe;
    const solid = this.spacing * config.solidRatio;

    acc.fill(this.gravityOn ? -config.gravity * this.gravityScale : 0);
    if (this.hover > 0) {
      let meanV = 0;
      for (let i = 0; i < n; i++) meanV += v[i] / n;
      const w = 6;
      const pull = this.hover * (-w * w * u[0] - 2 * w * meanV);
      for (let i = 0; i < n; i++) acc[i] += pull;
    }
    for (let i = 0; i < segments; i++) {
      const extension = u[i + 1] - u[i] - rest;
      const force = k * extension + c * (v[i + 1] - v[i]);
      acc[i] += force / m;
      acc[i + 1] -= force / m;
    }
    const air = Math.exp(-config.airDamping * h);
    for (let i = 0; i < n; i++) {
      v[i] = (v[i] + acc[i] * h) * air;
      u[i] += v[i] * h;
    }

    if (this.bottomPinned) {
      u[0] = 0;
      v[0] = 0;
    }
    this.applyTopHold();

    // Coils can't pass through each other: sweep up, then down. Touching
    // coils that are closing collide inelastically (equal masses share their
    // mean velocity), which conserves momentum. Copying one node's velocity
    // onto the other instead pumps energy in once the coil goes solid.
    for (let i = 0; i < segments; i++) {
      if (u[i + 1] < u[i] + solid) {
        u[i + 1] = u[i] + solid;
        if (v[i + 1] < v[i]) v[i] = v[i + 1] = (v[i] + v[i + 1]) / 2;
      }
    }
    this.applyTopHold();
    for (let i = segments - 1; i >= 0; i--) {
      if (u[i] > u[i + 1] - solid) {
        u[i] = u[i + 1] - solid;
        if (v[i] > v[i + 1]) v[i] = v[i + 1] = (v[i] + v[i + 1]) / 2;
      }
    }

    // Floor contact (inelastic: the coil itself supplies the bounce).
    for (let i = 0; i < n; i++) {
      if (u[i] < 0) {
        u[i] = 0;
        if (v[i] < 0) v[i] = 0;
      }
    }

    // Lean wobble and spin.
    const w = config.leanFrequency;
    const leanAcc = -w * w * this.lean - 2 * config.leanDamping * w * this.leanVelocity;
    this.leanVelocity += leanAcc * h;
    this.lean += this.leanVelocity * h;
    this.spin += this.spinVelocity * h;
    if (!this.airborne) this.spinVelocity *= Math.exp(-7 * h);
  }

  private applyTopHold() {
    if (this.topHold === null) return;
    const top = this.n - 1;
    this.u[top] = this.topHold;
    this.v[top] = 0;
  }

  /** Hold the top node at a height above the floor (null releases it). */
  holdTop(height: number | null) {
    this.topHold = height;
  }

  /**
   * Swap which end of the coil is the bottom node, keeping the shape.
   * Used when a walking coil lands on its free end.
   */
  flipEnds() {
    const { n, u, v } = this;
    const top = u[n - 1];
    const bottom = u[0];
    const nu = new Float64Array(n);
    const nv = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      nu[j] = bottom + (top - u[n - 1 - j]);
      nv[j] = -v[n - 1 - j];
    }
    u.set(nu);
    v.set(nv);
    this.inverted = !this.inverted;
  }

  /** Apply an axial velocity change, weighted toward the top of the coil. */
  impulse(amount: number, power = 2) {
    for (let i = 0; i < this.n; i++) {
      this.v[i] += amount * (i / (this.n - 1)) ** power;
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Actions                                                                     */
/* -------------------------------------------------------------------------- */

/** A shove from above and to the side: squash, then wobble back upright. */
function pushTask(strength: number, direction: number): Task {
  let fired = false;
  let t = 0;
  return (sim, dt) => {
    if (!fired) {
      sim.impulse(-2.4 * strength, 1.5);
      sim.leanVelocity += 5.5 * strength * direction;
      fired = true;
    }
    t += dt;
    return t > 0.9;
  };
}

interface PopOptions {
  strength: number;
  squeeze: number;
  hold: number;
  spin: boolean;
}

/** Squeeze the coil flat, hold, and let go — it launches itself. */
function popTask({ strength, squeeze, hold, spin }: PopOptions): Task {
  let t = 0;
  let start = 0;
  let released = false;
  let flown = false;
  let grounded = 0;
  return (sim, dt) => {
    // Wait until the coil is really standing on the floor: squeezing while
    // the base is still rebounding from the last hop crushes the coil
    // between the held top and the rising base, and it launches far too high.
    if (t === 0) {
      grounded = sim.airborne || Math.abs(sim.v[0]) > 0.05 ? 0 : grounded + dt;
      if (grounded < 0.03) return false;
      start = sim.u[sim.n - 1];
    }
    t += dt;
    // Squeeze no flatter than 30% of rest, and no deeper than 0.75 units, so
    // the launch height (and its timing and framing) doesn't depend on how
    // thin or long the coil is.
    const rest = sim.config.restLength;
    const solid = sim.spacing * sim.config.solidRatio * (sim.n - 1);
    const depth = Math.min(rest - Math.max(solid, 0.3 * rest), 0.75);
    const target = rest - depth * 0.92 * Math.min(1, strength);
    if (t < squeeze) {
      sim.holdTop(start + (target - start) * easeInOut(t / squeeze));
    } else if (t < squeeze + hold) {
      sim.holdTop(target);
    } else if (!released) {
      sim.holdTop(null);
      // A little extra kick so lighter squeezes still leave the floor.
      sim.impulse(1.4 * strength, 1);
      if (spin) sim.spinVelocity += (Math.random() < 0.5 ? -1 : 1) * 2 * Math.PI * 1.1;
      else sim.leanVelocity += (Math.random() - 0.5) * 1.6;
      released = true;
    }
    if (released && sim.airborne) flown = true;
    // Done once it has flown and landed (or, as a backstop, after 3 s).
    const after = t - squeeze - hold;
    return released && ((flown && !sim.airborne && after > 0.08) || after > 3);
  };
}

/**
 * The classic slinky: hold the top end, pull it up, let go. The top falls
 * and the bottom stays put until the compression wave arrives.
 */
function slinkyTask(height: number): Task {
  let t = 0;
  let start = 0;
  const lift = 0.35;
  const hold = 0.08;
  const fall = 0.3;
  const recover = 0.45;
  // Soft enough that the stretched coil can't lift its own base.
  const soft = 0.06;
  return (sim, dt) => {
    if (t === 0) start = sim.u[sim.n - 1];
    t += dt;
    if (t < lift) {
      const k = easeInOut(t / lift);
      sim.softness = 1 + (soft - 1) * Math.min(1, k * 3);
      sim.holdTop(start + (height - start) * k);
    } else if (t < lift + hold) {
      sim.holdTop(height + 0.03 * Math.sin((t - lift) * 16));
    } else if (t < lift + hold + fall) {
      sim.holdTop(null);
    } else if (t < lift + hold + fall + recover) {
      // Re-stiffen slowly, bleeding off energy so it rises instead of launching.
      const k = (t - lift - hold - fall) / recover;
      sim.softness = soft + (1 - soft) * easeInOut(k);
      const drag = Math.exp(-9 * dt);
      for (let i = 0; i < sim.n; i++) sim.v[i] *= drag;
    } else {
      sim.softness = 1;
    }
    return t > lift + hold + fall + recover + 0.1;
  };
}

/**
 * End-over-end walk. Each step has two halves:
 *  - over: the planted end stays put while the coil arches forward and
 *    stretches until the free end lands (bend 0 → π);
 *  - gather: the landed end becomes the anchor and the trailing end
 *    lifts and swings up behind it (bend π → 0).
 * The coil finishes each step upright on its other end.
 */
function walkTask(steps: number, direction: number): Task {
  const overTime = 0.38;
  const gatherTime = 0.3;
  const maxStretch = 1.9;
  let phase: 'enter' | 'over' | 'gather' | 'exit' = 'enter';
  let t = 0;
  let remaining = steps;
  return (sim, dt) => {
    t += dt;
    const stretchFor = (bend: number) => 1 + (maxStretch - 1) * Math.sin(bend / 2) ** 2;
    switch (phase) {
      case 'enter':
        sim.gravityOn = false;
        sim.bottomPinned = true;
        sim.lean = sim.leanVelocity = 0;
        sim.walkBend = { bend: 0, dir: direction };
        phase = 'over';
        t = 0;
        return false;
      case 'over': {
        const bend = Math.PI * easeInOut(t / overTime);
        sim.walkBend = { bend, dir: direction };
        sim.stretch = stretchFor(bend);
        if (t >= overTime) {
          // Free end has landed: it becomes the anchor.
          const radius = sim.length / Math.PI;
          sim.flipEnds();
          sim.x += direction * 2 * radius;
          sim.walkBend = { bend: Math.PI, dir: -direction };
          sim.impulse(-0.6, 1);
          phase = 'gather';
          t = 0;
        }
        return false;
      }
      case 'gather': {
        const bend = Math.PI * (1 - easeInOut(t / gatherTime));
        sim.walkBend = { bend, dir: -direction };
        sim.stretch = stretchFor(bend);
        if (t >= gatherTime) {
          sim.walkBend = { bend: 0, dir: direction };
          remaining--;
          phase = remaining > 0 ? 'over' : 'exit';
          t = 0;
        }
        return false;
      }
      case 'exit':
        sim.walkBend = null;
        sim.stretch = 1;
        sim.bottomPinned = false;
        sim.gravityOn = true;
        sim.leanVelocity -= direction * 0.8;
        return true;
    }
  };
}
