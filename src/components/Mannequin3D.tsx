'use dom';
/**
 * A mannequin wearing the chosen garments, drawn with three.js inside an Expo DOM component (a web
 * view), so no native 3D module is needed. The shapes come from features/studio/figure.ts. Each garment
 * has its own photo projected onto the front; the back takes its average colour. A preview, not a fit.
 */
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { isolate } from '../features/studio/cutout';
import { bodySteps, garmentSteps, topEase, type Steps, type Surface } from '../features/studio/figure';
import type { BodyModel, Shape } from '../features/studio/models';
import { inTurns, keep } from '../features/studio/turns';

export interface WornItem {
  id: string;
  shape: Shape;
  /** data: URI of a small copy of the photo. */
  photo: string | null;
  color: string;
}

/** building: a shape is on its way; ready: the look is complete; failed: this phone cannot draw it. */
export type FigureState = 'building' | 'ready' | 'failed';

interface Props {
  body: BodyModel;
  items: WornItem[];
  /** Degrees around the mannequin: 0 front, 90 side, 180 back. */
  angle: number;
  /** Bumped on every angle button press, so the same angle applies again after a drag. */
  turn?: number;
  onState?: (state: FigureState) => Promise<void>;
  skin: string;
  dom?: import('expo/dom').DOMProps;
}

interface Look {
  map: THREE.Texture | null;
  color: THREE.Color;
}

function toGeometry(s: Surface) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(s.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(s.normal, 3));
  g.setAttribute('color', new THREE.BufferAttribute(s.color, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(s.uv, 2));
  return g.setIndex(new THREE.BufferAttribute(s.index, 1));
}

/** Cloth that shows the photo where it faces forward and fades to the plain colour round the sides. */
function clothMaterial({ map, color }: Look) {
  const material = new THREE.MeshStandardMaterial({ map, color: map ? 0xffffff : color, roughness: 0.9, vertexColors: true });
  if (map) {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.backColor = { value: color };
      shader.vertexShader = `varying float vFront;\n${shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFront = normal.z;')}`;
      shader.fragmentShader = `uniform vec3 backColor;\nvarying float vFront;\n${shader.fragmentShader.replace(
        '#include <map_fragment>',
        '#include <map_fragment>\ndiffuseColor.rgb = mix(backColor, diffuseColor.rgb, smoothstep(-0.15, 0.15, vFront));',
      )}`;
    };
  }
  return material;
}

/** A pale round stand with a painted contact shadow: far cheaper than a real one. */
function stand() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const blot = (x: number, y: number, rx: number, ry: number, alpha: number) => {
    ctx.setTransform(rx, 0, 0, ry, x, y);
    const soft = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    soft.addColorStop(0, `rgba(30,24,54,${alpha})`);
    soft.addColorStop(0.5, `rgba(30,24,54,${alpha * 0.45})`);
    soft.addColorStop(1, 'rgba(30,24,54,0)');
    ctx.fillStyle = soft;
    ctx.fillRect(-1, -1, 2, 2);
  };
  blot(128, 132, 118, 96, 0.4);
  blot(103, 140, 30, 48, 0.5);
  blot(153, 140, 30, 48, 0.5);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const group = new THREE.Group();
  group.add(new THREE.Mesh(new THREE.CylinderGeometry(0.47, 0.48, 0.014, 64).translate(0, -0.014, 0), new THREE.MeshStandardMaterial({ color: 0xe6e2ef, roughness: 0.95 })));
  group.add(new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.88).rotateX(-Math.PI / 2).translate(0, -0.0055, 0), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false })));
  return group;
}

/** Shapes and photos kept for reuse. One in use may be let go of: three.js then uploads it again. */
const KEPT_SHAPES = 24, KEPT_LOOKS = 12;

/** Resolves after the browser has drawn a frame. */
const painted = () => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done)));

async function loadLook(item: WornItem): Promise<Look> {
  if (!item.photo) return { map: null, color: new THREE.Color(item.color) };
  const img = new Image();
  img.src = item.photo;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, img.width, img.height);
  const { average, box } = isolate(data.data, img.width, img.height);
  if (box.width < 1) throw new Error('No garment left in the photo');
  ctx.putImageData(data, 0, 0);
  const cut = document.createElement('canvas');
  cut.width = box.width;
  cut.height = box.height;
  cut.getContext('2d')!.drawImage(canvas, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
  const map = new THREE.CanvasTexture(cut);
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, color: new THREE.Color(`rgb(${average.join(',')})`) };
}

export default function Mannequin3D({ body, items, angle, turn, onState, skin }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; draw: () => void } | null>(null);
  const looks = useRef(new Map<string, Promise<Look>>());
  const shapes = useRef(new Map<string, THREE.BufferGeometry>());
  const jobs = useRef(new Map<string, Steps>());
  const figure = useRef<THREE.Group | null>(null);
  const [failed, setFailed] = useState(false);
  /** True once a body stands there; the opening turn waits for it. */
  const [shown, setShown] = useState(false);
  /** Counts how often Android took the graphics memory away and gave it back. */
  const [restored, setRestored] = useState(0);
  const tell = (state: FigureState) => {
    setFailed(state === 'failed');
    void onState?.(state);
  };

  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      tell('failed');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0xa39cb4, 1.5), stand());
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 30);
    // A large key light, a weaker one opposite and one behind for the outline. They follow the viewer,
    // so no side is left in the dark.
    for (const [x, y, z, strength] of [[-12, 16, 20, 1.6], [18, 2, 12, 0.6], [4, 12, -20, 0.7]] as const) {
      const light = new THREE.DirectionalLight(0xffffff, strength);
      light.position.set(x, y, z);
      camera.add(light);
    }
    scene.add(camera);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.minPolarAngle = controls.maxPolarAngle = Math.PI / 2;
    controls.minDistance = 1.6;
    controls.maxDistance = 5;
    const draw = () => renderer.render(scene, camera); // only when something changes: no idle battery use
    controls.addEventListener('change', draw);
    const resize = () => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / Math.max(1, el.clientHeight);
      camera.updateProjectionMatrix();
      draw();
    };
    view.current = { renderer, scene, camera, controls, draw };
    // Android may drop the drawing context, mostly while the app is in the background. three.js asks for
    // it back; if it does not come while the user is looking, say so.
    let waiting = 0;
    const giveUp = () => {
      if (document.hidden) waiting = window.setTimeout(giveUp, 4000);
      else tell('failed');
    };
    renderer.domElement.addEventListener('webglcontextlost', () => {
      window.clearTimeout(waiting);
      waiting = window.setTimeout(giveUp, 4000);
      tell('building');
    });
    renderer.domElement.addEventListener('webglcontextrestored', () => {
      window.clearTimeout(waiting);
      draw();
      setRestored((n) => n + 1);
    });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => {
      window.clearTimeout(waiting);
      observer.disconnect();
      controls.dispose();
      for (const g of shapes.current.values()) g.dispose();
      shapes.current.clear();
      jobs.current.clear();
      figure.current = null;
      renderer.dispose();
      renderer.domElement.remove();
      view.current = null;
    };
  }, []);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const distance = 4.15; // fits the tall body wearing a hat
    // Moving the camera makes the controls report a change, and that draws.
    const place = (a: number, r: number) => {
      v.camera.position.set(Math.sin(a) * r, 0.95, Math.cos(a) * r);
      v.controls.update();
    };
    v.controls.target.set(0, 0.95, 0);
    const to = (angle * Math.PI) / 180;
    if (!shown || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return place(to, distance);
    // The first view is a full turn so the back is seen; later ones take the short way round.
    const from = turn ? Math.atan2(v.camera.position.x, v.camera.position.z) : to - Math.PI * 2;
    const delta = turn ? Math.atan2(Math.sin(to - from), Math.cos(to - from)) : to - from;
    // Start from wherever the user has zoomed to.
    const near = turn ? Math.hypot(v.camera.position.x, v.camera.position.z) : distance;
    const duration = turn ? 550 : 1600;
    let frame = 0;
    let began = 0;
    const step = (now: number) => {
      began ||= now;
      const p = Math.min(1, (now - began) / duration);
      const eased = 1 - (1 - p) ** 3;
      place(from + delta * eased, near + (distance - near) * eased);
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    // A finger on the figure takes over from the animation.
    const stop = () => cancelAnimationFrame(frame);
    v.controls.addEventListener('start', stop);
    return () => {
      stop();
      v.controls.removeEventListener('start', stop);
    };
  }, [angle, turn, shown]);

  // Every native render sends new but equal props; only a real change may rebuild the figure.
  const key = JSON.stringify([body.id, skin, items.map((i) => [i.id, i.shape, i.color, i.photo?.length])]);
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    let current = true;
    const wanted = () => current && view.current === v;
    const lookOf = (item: WornItem) => {
      const id = `${item.id}|${item.color}|${item.photo?.length ?? 0}`;
      // A photo that cannot be read leaves the garment its colour.
      const look = looks.current.get(id) ?? loadLook(item).catch(() => ({ map: null, color: new THREE.Color(item.color) }));
      return keep(looks.current, id, look, KEPT_LOOKS, (old) => void old.then(({ map }) => map?.dispose()));
    };
    const over = topEase(items.map((i) => i.shape));
    const garments = items.map((item) => {
      const round = item.shape === 'belt' || item.shape === 'scarf' ? over : 0;
      return { name: `${body.id}|${item.shape}|${round}`, item, steps: () => garmentSteps(item.shape, body, over) };
    });
    const missing = (name: string) => !shapes.current.has(name);
    // The body, then the garments that need no work, then one new garment after another.
    const parts = [
      { name: body.id, item: null, steps: () => bodySteps(body) },
      ...garments.filter((g) => !missing(g.name)),
      ...garments.filter((g) => missing(g.name)),
    ];
    // A build cut short by the next tap goes on where it stopped, unless its shape is no longer needed.
    for (const name of jobs.current.keys()) if (!parts.some((p) => p.name === name)) jobs.current.delete(name);

    // On the same body each piece appears as soon as it is ready. For another body the old figure stays
    // until the new one is dressed, so nobody sees it undress.
    const piecewise = !figure.current || figure.current.name === body.id;
    const next = new THREE.Group();
    next.name = body.id;
    const show = () => {
      const old = figure.current;
      if (old !== next) {
        if (old) v.scene.remove(old);
        v.scene.add(next);
        figure.current = next;
      }
      v.draw();
      // After the draw: the new materials now hold the compiled shaders the old ones shared with them.
      if (old && old !== next) for (const mesh of old.children) ((mesh as THREE.Mesh).material as THREE.Material).dispose();
      setShown(true);
    };

    const dress = async () => {
      for (const { name, item, steps } of parts) {
        if (missing(name)) {
          tell('building');
          if (piecewise && next.children.length) show();
          const job = jobs.current.get(name) ?? steps();
          jobs.current.set(name, job);
          // Longer turns while there is only the stand and nothing to drag.
          const made = await inTurns(job, wanted, painted, figure.current ? 10 : 24);
          if (!made) return;
          jobs.current.delete(name);
          shapes.current.set(name, toGeometry(made));
        }
        const geometry = keep(shapes.current, name, shapes.current.get(name)!, KEPT_SHAPES, (old) => old.dispose());
        const look = item && (await lookOf(item));
        const mesh = new THREE.Mesh(geometry, look ? clothMaterial(look) : new THREE.MeshStandardMaterial({ color: skin, roughness: 0.72, vertexColors: true }));
        // Compiling a shader takes long on a phone; this lets it happen beside the drawing.
        await v.renderer.compileAsync(mesh, v.camera, v.scene);
        if (!wanted()) return;
        next.add(mesh);
      }
      show();
      tell('ready');
    };
    dress().catch(() => {
      // Without a context everything fails, and its return starts this again.
      if (wanted() && !v.renderer.getContext().isContextLost()) tell('failed');
    });
    return () => {
      current = false;
    };
  }, [key, restored]);

  return (
    <div ref={host} style={{ width: '100%', height: '100vh', minHeight: 320, overflow: 'hidden', touchAction: 'none', font: '14px sans-serif', color: '#8a8178' }}>
      {failed ? <p style={{ position: 'absolute', top: 0, left: 0, right: 0, padding: 16, textAlign: 'center' }}>The 3D view could not be drawn. The rest of the app is unaffected.</p> : null}
    </div>
  );
}
