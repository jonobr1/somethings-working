'use client';

import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import type * as THREE_NS from 'three';
import type { SpringActionName, SpringSim } from './spring-sim';
import type { CoilOptions, SpringRig } from './spring-rig';

export type SpringFinish = 'midnight' | 'carrot' | 'chrome' | 'forest' | 'sky' | 'cream';

/**
 * `float`: hanging in mid-air at the centre of the stage, tilted to the
 * logomark's angle, turning slowly about its own axis. Simulated.
 * `logomark`: frozen in the fitted pose and seen through the fitted
 * (orthographic) camera, so the silhouette lands where
 * `public/brand/logomark.svg` would be drawn (contained in the stage box,
 * like `object-fit: contain`).
 */
export type SpringPose = 'float' | 'logomark';

interface FinishSpec {
  color: string;
  roughness: number;
  metalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  sheen?: number;
}

/** Brand colours from the Figma foundations page. */
const FINISHES: Record<SpringFinish, FinishSpec> = {
  midnight: { color: '#020202', roughness: 0.36, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08 },
  carrot: { color: '#FA7E1C', roughness: 0.42, metalness: 0, clearcoat: 0.7, clearcoatRoughness: 0.18 },
  chrome: { color: '#e8e6e1', roughness: 0.12, metalness: 1, clearcoat: 0, clearcoatRoughness: 0 },
  forest: { color: '#556F19', roughness: 0.5, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.25 },
  sky: { color: '#83B6E2', roughness: 0.45, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.2 },
  cream: { color: '#FFF8EF', roughness: 0.55, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.3, sheen: 0.4 },
};

export interface SpringHandle {
  play: (action: SpringActionName, options?: Record<string, number>) => void;
  stop: () => void;
  reset: () => void;
  /** Put the camera back at the logomark's angle. */
  resetView: () => void;
  /** Download-ready .glb of the rigged coil with baked clips. */
  exportGLB: () => Promise<Blob>;
  readonly busy: boolean;
}

export interface SpringStageProps {
  ref?: Ref<SpringHandle>;
  className?: string;
  finish?: SpringFinish;
  /** Cycle through actions on its own (skipped for reduced-motion users). */
  autoplay?: boolean;
  /** Pop when clicked (a click, not an orbit drag). */
  interactive?: boolean;
  /** Keep the coil centred as it walks. */
  follow?: boolean;
  /** World units that always fit in view; the coil is about 1.1 tall. */
  frame?: number;
  /** Drag to orbit, scroll or pinch to zoom. */
  orbit?: boolean;
  /** Show a lil-gui panel of material, lighting, shape and motion settings. */
  gui?: boolean;
  /** Idle turn about the coil's own axis, radians per second. */
  spin?: number;
  /** Accessible label for the canvas. */
  label?: string;
  /** `logomark` freezes the coil in the mark's pose; actions are ignored. */
  pose?: SpringPose;
}

const AUTOPLAY: Array<[SpringActionName, Record<string, number>?]> = [
  ['bounce'],
  ['push', { direction: 1 }],
  ['walk', { steps: 1, direction: 1 }],
  ['pop'],
  ['slinky'],
  ['push', { direction: -1 }],
  ['walk', { steps: 1, direction: -1 }],
];

export default function SpringStage({
  ref,
  className,
  finish = 'midnight',
  autoplay = false,
  interactive = true,
  follow = true,
  frame = 2.8,
  orbit = false,
  gui = false,
  spin = 0.45,
  label = 'Something’s Working spring',
  pose = 'float',
}: SpringStageProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const simRef = useRef<SpringSim | null>(null);
  const rigRef = useRef<SpringRig | null>(null);
  const materialRef = useRef<THREE_NS.MeshPhysicalMaterial | null>(null);
  const queued = useRef<Array<[SpringActionName, Record<string, number> | undefined]>>([]);
  const poseRef = useRef<SpringPose>(pose);
  /** Logomark pose renders only when something changed. */
  const dirtyRef = useRef(true);
  const spinRef = useRef(spin);
  const resetViewRef = useRef<() => void>(() => {});
  /** Lets the GUI follow finish changes made outside it. */
  const finishChangedRef = useRef<() => void>(() => {});

  useImperativeHandle(
    ref,
    () => ({
      play(action, options) {
        if (poseRef.current === 'logomark') return;
        if (simRef.current) simRef.current.play(action, options);
        else queued.current.push([action, options]);
      },
      stop() {
        simRef.current?.stop();
      },
      reset() {
        simRef.current?.reset();
      },
      resetView() {
        resetViewRef.current();
      },
      async exportGLB() {
        const rig = rigRef.current;
        if (!rig) throw new Error('Spring is not ready yet');
        const { exportSpringGLB } = await import('./spring-export');
        return exportSpringGLB(rig);
      },
      get busy() {
        return simRef.current?.busy ?? false;
      },
    }),
    [],
  );

  useEffect(() => {
    spinRef.current = spin;
  }, [spin]);

  // Finish changes don't rebuild the scene.
  useEffect(() => {
    const material = materialRef.current;
    if (!material) return;
    applyFinish(material, finish);
    finishChangedRef.current();
    dirtyRef.current = true;
  }, [finish]);

  // Switching pose restarts the sim from rest.
  useEffect(() => {
    if (poseRef.current === pose) return;
    poseRef.current = pose;
    dirtyRef.current = true;
    simRef.current?.stop();
    simRef.current?.reset();
  }, [pose]);

  useEffect(() => {
    let disposed = false;
    let frameId = 0;
    let cleanup = () => {};

    async function mount() {
      const host = hostRef.current;
      if (!host) return;
      const THREE = await import('three');
      const { RoomEnvironment } = await import('three/examples/jsm/environments/RoomEnvironment.js');
      const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
      const { SpringSim } = await import('./spring-sim');
      const { createSpringRig, createPoseBuffers, solvePose, applyPose, solidRatio, DEFAULT_COIL } = await import(
        './spring-rig'
      );
      const { LOGOMARK_VIEW, setLogomarkCamera, applyLogomarkPose, logomarkTilt } = await import(
        './spring-logomark'
      );
      const GUI = gui ? (await import('lil-gui')).default : null;
      if (disposed) return;

      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.NeutralToneMapping;
      renderer.toneMappingExposure = 1;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      const canvas = renderer.domElement;
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', label);
      canvas.style.display = 'block';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.touchAction = orbit ? 'none' : '';
      host.appendChild(canvas);

      const scene = new THREE.Scene();
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.035).texture;
      scene.environment = envTexture;
      scene.environmentIntensity = 0.9;

      const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 100);
      const markCamera = new THREE.OrthographicCamera();

      // Key light for form and self-shadowing (coils shade the ones below);
      // the room environment fills.
      const key = new THREE.DirectionalLight(0xffffff, 1.6);
      key.position.set(-2.2, 4.5, 3);
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.camera.left = -2.5;
      key.shadow.camera.right = 2.5;
      key.shadow.camera.top = 2.5;
      key.shadow.camera.bottom = -2.5;
      key.shadow.camera.near = 0.5;
      key.shadow.camera.far = 12;
      key.shadow.radius = 4;
      key.shadow.bias = -0.0004;
      key.shadow.normalBias = 0.01;
      scene.add(key, key.target);
      const rim = new THREE.DirectionalLight(0xfff1e0, 0.8);
      rim.position.set(3, 2, -3);
      scene.add(rim);

      const material = new THREE.MeshPhysicalMaterial();
      applyFinish(material, finish);
      materialRef.current = material;

      // tilt: the logomark's roll, applied to the coil so the camera can
      //       orbit normally (identity in the logomark pose, whose camera
      //       rolls instead).
      // offset: centres the coil and keeps it centred while it walks.
      const tilt = new THREE.Group();
      const offset = new THREE.Group();
      tilt.add(offset);
      scene.add(tilt);
      const tiltFloat = logomarkTilt(THREE);

      // Both are replaced when the GUI changes the wire's length or radius.
      let rig = createSpringRig(material);
      offset.add(rig.mesh);
      rigRef.current = rig;

      function createSim(r: SpringRig) {
        const s = new SpringSim({
          nodes: r.options.bones,
          restLength: r.options.height,
          solidRatio: solidRatio(r.options),
        });
        // Floating: no sag while idle, and a hover that holds it in place.
        // Actions bring gravity back (see tick).
        s.gravityScale = 0;
        s.hover = 1;
        if (reducedMotion) s.idleAmplitude = 0;
        s.reset();
        return s;
      }
      let sim = createSim(rig);
      simRef.current = sim;
      for (const [action, options] of queued.current) sim.play(action, options);
      queued.current = [];

      const pose = createPoseBuffers(sim.n);
      let twist = 0;
      let followX = 0;
      let followY = 0;

      /* Camera + orbit ---------------------------------------------------- */
      const elev = THREE.MathUtils.degToRad(LOGOMARK_VIEW.elevation);
      const viewDir = new THREE.Vector3(0, Math.sin(elev), Math.cos(elev));
      const fitDistance = () => {
        // Fit `frame` vertically and ~0.8 of it horizontally (portrait
        // screens), growing with the coil when it's longer than the default.
        const span = frame * Math.max(1, rig.options.height / DEFAULT_COIL.height);
        const halfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        return Math.max(span / 2 / halfFov, (span * 0.8) / 2 / (halfFov * camera.aspect));
      };
      let fitted = 0;
      const controls = new OrbitControls(camera, canvas);
      controls.enabled = orbit;
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.enablePan = false;
      controls.rotateSpeed = 0.7;
      controls.target.set(0, 0, 0);
      function resetView() {
        fitted = fitDistance();
        controls.target.set(0, 0, 0);
        camera.position.copy(viewDir).multiplyScalar(fitted);
        camera.up.set(0, 1, 0);
        camera.lookAt(controls.target);
        controls.minDistance = fitted * 0.35;
        controls.maxDistance = fitted * 3;
        controls.update();
        dirtyRef.current = true;
      }
      resetViewRef.current = resetView;

      function resize() {
        const { clientWidth: w, clientHeight: h } = host!;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        if (!fitted) resetView();
        else refit();
        dirtyRef.current = true;
      }
      // Keep the user's orbit and relative zoom; refit to the box and coil.
      function refit() {
        const next = fitDistance();
        camera.position.sub(controls.target).multiplyScalar(next / fitted).add(controls.target);
        controls.minDistance = next * 0.35;
        controls.maxDistance = next * 3;
        fitted = next;
      }

      /** Rebuild the coil, skeleton and sim with new shape options, at the same pitch. */
      function rebuild(changes: Partial<CoilOptions>) {
        const pitch = rig.options.height / rig.options.turns;
        const options = { ...rig.options, ...changes };
        options.height = options.turns * pitch;
        const next = createSpringRig(material, options);
        offset.remove(rig.mesh);
        rig.mesh.geometry.dispose();
        rig.mesh.skeleton.dispose();
        rig = next;
        offset.add(rig.mesh);
        rigRef.current = rig;
        sim = createSim(rig);
        simRef.current = sim;
        followX = followY = 0;
        refit();
        dirtyRef.current = true;
      }
      const resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(host);
      resize();

      /* GUI --------------------------------------------------------------- */
      let destroyGui = () => {};
      if (GUI) {
        const panel = new GUI({ title: 'Spring' });
        if (window.innerWidth < 720) panel.close();
        const hex = (c: THREE_NS.Color) => `#${c.getHexString(THREE.SRGBColorSpace)}`;
        const proxy = {
          color: hex(material.color),
          sheenColor: hex(material.sheenColor),
          wireRadius: rig.options.wireRadius,
          wireLength: rig.options.turns,
        };
        const m = panel.addFolder('Material');
        m.addColor(proxy, 'color').name('colour').onChange((v: string) => material.color.set(v));
        m.add(material, 'roughness', 0, 1, 0.01);
        m.add(material, 'metalness', 0, 1, 0.01);
        m.add(material, 'clearcoat', 0, 1, 0.01);
        m.add(material, 'clearcoatRoughness', 0, 1, 0.01).name('clearcoat roughness');
        m.add(material, 'specularIntensity', 0, 1, 0.01).name('specular');
        m.add(material, 'ior', 1, 2.333, 0.01).name('IOR');
        m.add(material, 'sheen', 0, 1, 0.01);
        m.add(material, 'sheenRoughness', 0, 1, 0.01).name('sheen roughness');
        m.addColor(proxy, 'sheenColor').name('sheen colour').onChange((v: string) => material.sheenColor.set(v));
        m.add(material, 'iridescence', 0, 1, 0.01);
        m.add(material, 'iridescenceIOR', 1, 2.333, 0.01).name('iridescence IOR');
        m.add(material, 'envMapIntensity', 0, 3, 0.01).name('reflections');
        const l = panel.addFolder('Light');
        l.add(renderer, 'toneMappingExposure', 0.2, 2.5, 0.01).name('exposure');
        l.add(scene, 'environmentIntensity', 0, 3, 0.01).name('environment');
        l.add(key, 'intensity', 0, 5, 0.01).name('key light');
        l.add(rim, 'intensity', 0, 5, 0.01).name('rim light');
        const sh = panel.addFolder('Shape');
        sh.add(proxy, 'wireRadius', 0.01, 0.08, 0.001)
          .name('wire radius')
          .onChange((r: number) => rebuild({ wireRadius: r }));
        // In turns, at the same pitch: longer wire, taller spring. Whole-turn
        // changes keep the ends where the logomark has them.
        sh.add(proxy, 'wireLength', 1.25, 8.25, 0.01)
          .name('wire length (turns)')
          .onChange((turns: number) => rebuild({ turns }));
        const mo = panel.addFolder('Motion');
        mo.add(spinRef, 'current', -3, 3, 0.01).name('idle spin');
        panel.add({ resetView }, 'resetView').name('reset view');
        panel.onChange(() => (dirtyRef.current = true));
        finishChangedRef.current = () => {
          proxy.color = hex(material.color);
          proxy.sheenColor = hex(material.sheenColor);
          panel.controllersRecursive().forEach((c) => c.updateDisplay());
        };
        destroyGui = () => {
          finishChangedRef.current = () => {};
          panel.destroy();
        };
      }

      if (process.env.NODE_ENV !== 'production') {
        // Dev-only: step the sim deterministically from the console.
        (window as unknown as { __spring?: unknown }).__spring = {
          get sim() {
            return sim;
          },
          get rig() {
            return rig;
          },
          camera,
          controls,
          /** Idle spin (rad/s); same value the GUI's "idle spin" edits. */
          spin: spinRef,
          advance(seconds: number) {
            for (let t = 0; t < seconds; t += 1 / 60) sim.step(1 / 60);
          },
          async exportInfo() {
            const { exportSpringGLB } = await import('./spring-export');
            const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
            const blob = await exportSpringGLB(rig);
            const gltf = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '');
            let skinned = 0;
            let bones = 0;
            gltf.scene.traverse((o) => {
              if ((o as THREE_NS.SkinnedMesh).isSkinnedMesh) {
                skinned++;
                bones = (o as THREE_NS.SkinnedMesh).skeleton.bones.length;
              }
            });
            return {
              bytes: blob.size,
              skinned,
              bones,
              clips: gltf.animations.map((c) => `${c.name} ${c.duration.toFixed(2)}s/${c.tracks.length}`),
            };
          },
        };
        // Dev-only: fit the coil + logomark camera to the SVG (see spring-fit.ts).
        const fit: {
          status: string;
          result: unknown;
          run: (options?: object) => Promise<unknown>;
          module: () => Promise<unknown>;
        } = {
          status: 'idle',
          result: null,
          module: () => import('./spring-fit'),
          async run(options = {}) {
            const { fitLogomark } = await import('./spring-fit');
            fit.status = 'running';
            fit.result = await fitLogomark({ ...options, log: (m) => ((fit.status = m), console.log(m)) });
            fit.status = 'done';
            return fit.result;
          },
        };
        (window as unknown as { __springFit?: unknown }).__springFit = fit;
      }

      // Autoplay: one action at a time, with a breath between.
      let autoplayIndex = 0;
      let idleFor = 0;

      let visible = true;
      const io = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        if (visible && !frameId) frameId = requestAnimationFrame(tick);
      });
      io.observe(host);

      // Click to pop — but not at the end of an orbit drag.
      let downAt: [number, number] | null = null;
      const onPointerDown = (e: PointerEvent) => {
        downAt = [e.clientX, e.clientY];
      };
      const onClick = (e: MouseEvent) => {
        const moved = downAt ? Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) : 0;
        downAt = null;
        if (moved > 4 || poseRef.current === 'logomark') return;
        if (!sim.busy) sim.play('pop');
      };
      if (interactive) {
        canvas.addEventListener('pointerdown', onPointerDown);
        canvas.addEventListener('click', onClick);
      }

      let last = performance.now();
      function tick(now: number) {
        frameId = 0;
        if (disposed || !visible || document.hidden) {
          last = now;
          return;
        }
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;

        if (poseRef.current === 'logomark') {
          canvas.style.cursor = '';
          if (dirtyRef.current) renderLogomark();
          frameId = requestAnimationFrame(tick);
          return;
        }
        canvas.style.cursor = interactive ? 'pointer' : orbit ? 'grab' : '';

        if (autoplay && !reducedMotion) {
          if (sim.busy) idleFor = 0;
          else if ((idleFor += dt) > 1.6) {
            const [action, options] = AUTOPLAY[autoplayIndex++ % AUTOPLAY.length];
            sim.play(action, options);
            idleFor = 0;
          }
        }

        // Weightless while floating. Actions need a floor to push off, so
        // gravity snaps on (and the hover off) the moment one starts, then
        // fades back out afterwards while the hover settles the coil.
        if (sim.busy) sim.gravityScale = 1;
        else sim.gravityScale *= Math.exp(-6 * dt);
        sim.hover = 1 - sim.gravityScale;

        // Turn about the coil's own axis; keep the same world direction
        // after a walk leaves it standing on its other end.
        if (!reducedMotion) twist += spinRef.current * dt * (sim.inverted ? -1 : 1);

        sim.step(dt);
        solvePose(sim, pose, 0.07, twist);
        applyPose(rig, pose);

        // Centre the coil (its rest middle) and keep it there while it walks.
        // Vertically, follow halfway, so a pop still reads as a jump but the
        // peak stays in frame.
        const mid = (sim.n >> 1) * 3;
        const rest = sim.config.restLength / 2;
        const targetX = follow ? pose.position[mid] : 0;
        const targetY = follow ? 0.5 * ((sim.u[0] + sim.u[sim.n - 1]) / 2 - rest) : 0;
        const ease = 1 - Math.exp(-2.2 * dt);
        followX += (targetX - followX) * ease;
        followY += (targetY - followY) * ease;
        tilt.quaternion.copy(tiltFloat);
        offset.position.set(-followX, -rest - followY, 0);

        controls.enabled = orbit;
        if (orbit) controls.update();
        renderer.render(scene, camera);
        frameId = requestAnimationFrame(tick);
      }

      // The fitted pose: joints at rest, sheared into the mark's lean.
      function renderLogomark() {
        dirtyRef.current = false;
        controls.enabled = false;
        applyLogomarkPose(rig);
        tilt.quaternion.identity();
        offset.position.set(0, -LOGOMARK_VIEW.axisHeight, 0);
        setLogomarkCamera(markCamera, new THREE.Vector3(), LOGOMARK_VIEW, host!.clientWidth || 1, host!.clientHeight || 1);
        renderer.render(scene, markCamera);
      }

      frameId = requestAnimationFrame(tick);
      const onVisibility = () => {
        if (!document.hidden && !frameId) frameId = requestAnimationFrame(tick);
      };
      document.addEventListener('visibilitychange', onVisibility);

      cleanup = () => {
        cancelAnimationFrame(frameId);
        resizeObserver.disconnect();
        io.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('click', onClick);
        destroyGui();
        controls.dispose();
        rig.mesh.geometry.dispose();
        material.dispose();
        envTexture.dispose();
        pmrem.dispose();
        renderer.dispose();
        canvas.remove();
        simRef.current = null;
        rigRef.current = null;
        materialRef.current = null;
        resetViewRef.current = () => {};
      };
    }

    mount();
    return () => {
      disposed = true;
      cleanup();
    };
    // Scene is built once; finish, pose and spin updates go through the effects above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoplay, interactive, follow, frame, orbit, gui, label]);

  return <div ref={hostRef} className={className} />;
}

function applyFinish(material: THREE_NS.MeshPhysicalMaterial, finish: SpringFinish) {
  const f = FINISHES[finish];
  material.color.set(f.color);
  material.roughness = f.roughness;
  material.metalness = f.metalness;
  material.clearcoat = f.clearcoat;
  material.clearcoatRoughness = f.clearcoatRoughness;
  material.sheen = f.sheen ?? 0;
  material.sheenRoughness = 0.6;
  material.sheenColor.set(0xffffff);
  material.specularIntensity = 1;
  material.ior = 1.5;
  material.iridescence = 0;
  material.iridescenceIOR = 1.3;
  material.envMapIntensity = 1;
  material.needsUpdate = true;
}
