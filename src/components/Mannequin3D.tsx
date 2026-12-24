'use dom';
/**
 * A mannequin wearing the chosen garments, drawn with three.js inside an Expo DOM component (a web
 * view), so no native 3D module is needed. Each garment is a shell around the body with its own photo
 * projected onto the front; the back takes the garment's average colour. A preview, not a fit.
 */
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { isolate } from '../features/studio/cutout';
import type { BodyModel, Shape } from '../features/studio/models';

export interface WornItem {
  id: string;
  shape: Shape;
  /** data: URI of a small copy of the photo. */
  photo: string | null;
  color: string;
}

interface Props {
  body: BodyModel;
  items: WornItem[];
  /** Degrees around the mannequin: 0 front, 90 side, 180 back. */
  angle: number;
  /** Bumped on every angle button press, so the same angle applies again after a drag. */
  turn?: number;
  /** Called if the web view cannot draw 3D. */
  onFail?: () => Promise<void>;
  skin: string;
  dom?: import('expo/dom').DOMProps;
}

interface Look {
  map: THREE.Texture | null;
  color: THREE.Color;
}

const DEPTH = 0.68; // bodies are wider than they are deep
const LAYER: Partial<Record<Shape, number>> = { trousers: 1, shorts: 1, skirt: 2, tank: 2, tee: 3, dress: 3, gown: 3, jumpsuit: 2, kurtaSet: 3, kurta: 3, shirt: 4, vest: 5, jacket: 6, coat: 7 };

/** Body half-width at a height given as a fraction of total height (feet at 0). */
function widthAt(b: BodyModel, f: number): number {
  const points: [number, number][] = [[0.47, b.hip * 0.82], [0.52, b.hip], [0.62, b.waist], [0.72, b.chest], [0.8, b.shoulder * 0.92], [0.835, b.shoulder * 0.45], [0.85, 0.045]];
  if (f <= points[0]![0]) return points[0]![1];
  for (let i = 1; i < points.length; i++) {
    const [y1, r1] = points[i]!;
    const [y0, r0] = points[i - 1]!;
    if (f <= y1) return r0 + ((r1 - r0) * (f - y0)) / (y1 - y0);
  }
  return 0.045;
}

/** A surface of revolution between two heights; `flare` widens it towards the hem for skirts. */
function shell(b: BodyModel, from: number, to: number, ease: number, flare: number, start: number, length: number) {
  const points: THREE.Vector2[] = [];
  for (let i = 0; i <= 24; i++) {
    const f = from + ((to - from) * i) / 24;
    let r = widthAt(b, f) + ease;
    if (flare && f < 0.54) r = Math.max(r, b.hip + ease + (flare * (0.54 - f)) / 0.54);
    points.push(new THREE.Vector2(r, f * b.height));
  }
  return new THREE.LatheGeometry(points, 32, start, length).scale(1, 1, DEPTH);
}

/** A tapered tube from `top` down to `bottom`. */
function tube(top: THREE.Vector3, bottom: THREE.Vector3, rTop: number, rBottom: number, start: number, length: number) {
  const axis = top.clone().sub(bottom);
  const g = new THREE.CylinderGeometry(rTop, rBottom, axis.length(), 20, 1, true, start, length);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize()));
  const mid = top.clone().add(bottom).multiplyScalar(0.5);
  return g.translate(mid.x, mid.y, mid.z);
}

const arm = (b: BodyModel, side: number) => ({
  top: new THREE.Vector3(side * b.shoulder * 0.9, b.height * 0.8, 0),
  bottom: new THREE.Vector3(side * (b.shoulder + 0.09), b.height * 0.47, 0),
  r: 0.036 + b.chest * 0.08,
});
const leg = (b: BodyModel, side: number) => ({
  top: new THREE.Vector3(side * b.hip * 0.48, b.height * 0.51, 0),
  bottom: new THREE.Vector3(side * b.hip * 0.5, b.height * 0.045, 0),
  r: b.thigh,
});

/** The pieces of one garment, built for one half (front or back) of the body. */
function garment(shape: Shape, b: BodyModel, start: number, length: number): THREE.BufferGeometry[] {
  const h = b.height;
  const ease = 0.006 + (LAYER[shape] ?? 1) * 0.004;
  const torso = (from: number, to: number, flare = 0) => shell(b, from, to, ease, flare, start, length);
  // A sphere's angles start a quarter turn away from a cylinder's.
  const ball = (r: number) => new THREE.SphereGeometry(r, 20, 14, start + Math.PI / 2, length);
  const sleeves = (part: number) =>
    [-1, 1].flatMap((s) => {
      const a = arm(b, s);
      const end = a.top.clone().lerp(a.bottom, part);
      // The cap covers the shoulder joint.
      return [tube(a.top, end, a.r + ease, a.r * (1 - 0.35 * part) + ease, start, length), ball(a.r + ease).translate(a.top.x, a.top.y, 0)];
    });
  const legs = (part: number) =>
    [-1, 1].map((s) => {
      const l = leg(b, s);
      const end = l.top.clone().lerp(l.bottom, part);
      return tube(l.top, end, l.r + ease, l.r * (1 - 0.5 * part) + ease, start, length);
    });
  switch (shape) {
    case 'tank': return [torso(0.56, 0.8)];
    case 'tee': return [torso(0.53, 0.845), ...sleeves(0.36)];
    case 'shirt': return [torso(0.52, 0.845), ...sleeves(0.95)];
    case 'vest': return [torso(0.53, 0.82)];
    case 'jacket': return [torso(0.52, 0.845), ...sleeves(0.97)];
    case 'coat': return [torso(0.3, 0.845, 0.07), ...sleeves(0.98)];
    case 'trousers': return [torso(0.47, 0.62), ...legs(1)];
    case 'shorts': return [torso(0.47, 0.62), ...legs(0.45)];
    case 'skirt': return [torso(0.3, 0.63, 0.13)];
    case 'dress': return [torso(0.3, 0.82, 0.13)];
    case 'gown': return [torso(0.05, 0.82, 0.22), ...sleeves(0.3)];
    case 'kurta': return [torso(0.3, 0.845, 0.05), ...sleeves(0.95)];
    case 'kurtaSet': return [torso(0.3, 0.845, 0.05), ...sleeves(0.95), ...legs(1)];
    case 'jumpsuit': return [torso(0.47, 0.8), ...legs(1)];
    case 'shoes':
      return [-1, 1].map((s) => ball(0.06).scale(1, 0.75, 1.9).translate(leg(b, s).bottom.x, 0.045, 0.045));
    case 'hat':
      return [
        new THREE.CylinderGeometry(h * 0.052, h * 0.058, h * 0.045, 28, 1, false, start, length).translate(0, h * 0.975, 0),
        new THREE.CylinderGeometry(h * 0.085, h * 0.085, 0.008, 28, 1, false, start, length).translate(0, h * 0.953, 0),
      ];
    case 'bag':
      return [new THREE.CylinderGeometry(0.11, 0.13, 0.2, 24, 1, false, start, length).scale(1, 1, 0.45).translate(b.shoulder + 0.17, h * 0.4, 0)];
    case 'belt': return [shell(b, 0.595, 0.62, 0.04, 0, start, length)];
    case 'scarf': return [new THREE.TorusGeometry(0.075, 0.028, 12, 40).rotateX(Math.PI / 2).translate(0, h * 0.835, 0)];
  }
}

/** Lay the photo flat across everything in front, as if it were projected from the viewer. */
function project(parts: THREE.BufferGeometry[]) {
  const box = new THREE.Box3();
  for (const g of parts) {
    g.computeBoundingBox();
    box.union(g.boundingBox!);
  }
  const size = box.getSize(new THREE.Vector3());
  for (const g of parts) {
    const pos = g.getAttribute('position');
    const uv = g.getAttribute('uv');
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - box.min.x) / size.x, (pos.getY(i) - box.min.y) / size.y);
  }
}

async function loadLook(item: WornItem): Promise<Look> {
  const plain = { map: null, color: new THREE.Color(item.color) };
  if (!item.photo) return plain;
  const img = new Image();
  img.src = item.photo;
  try {
    await img.decode();
  } catch {
    return plain;
  }
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, img.width, img.height);
  const { average, box } = isolate(data.data, img.width, img.height);
  ctx.putImageData(data, 0, 0);
  const cut = document.createElement('canvas');
  cut.width = box.width;
  cut.height = box.height;
  cut.getContext('2d')!.drawImage(canvas, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
  const map = new THREE.CanvasTexture(cut);
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, color: new THREE.Color(`rgb(${average.join(',')})`) };
}

function mannequin(b: BodyModel, skin: THREE.Material): THREE.Object3D {
  const group = new THREE.Group();
  const add = (g: THREE.BufferGeometry) => group.add(new THREE.Mesh(g, skin));
  const h = b.height;
  add(shell(b, 0.47, 0.85, 0, 0, 0, Math.PI * 2));
  add(new THREE.CylinderGeometry(0.042, 0.05, h * 0.05, 20).translate(0, h * 0.865, 0));
  add(new THREE.SphereGeometry(h * 0.058, 28, 20).scale(0.88, 1.12, 0.95).translate(0, h * 0.937, 0));
  for (const s of [-1, 1]) {
    const a = arm(b, s);
    add(tube(a.top, a.bottom, a.r, a.r * 0.62, 0, Math.PI * 2));
    add(new THREE.SphereGeometry(a.r, 16, 12).translate(a.top.x, a.top.y, 0));
    add(new THREE.SphereGeometry(a.r * 0.75, 14, 10).scale(0.8, 1.4, 0.6).translate(a.bottom.x, a.bottom.y - a.r * 0.7, 0));
    const l = leg(b, s);
    add(tube(l.top, l.bottom, l.r, l.r * 0.45, 0, Math.PI * 2));
    add(new THREE.SphereGeometry(0.045, 16, 12).scale(1, 0.7, 2).translate(l.bottom.x, 0.035, 0.04));
  }
  add(new THREE.CylinderGeometry(0.34, 0.36, 0.015, 48).translate(0, -0.008, 0));
  return group;
}

export default function Mannequin3D({ body, items, angle, turn, onFail, skin }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; draw: () => void } | null>(null);
  const looks = useRef(new Map<string, Promise<Look>>());
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setFailed(true);
      void onFail?.();
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8178, 2.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.1);
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 30);
    camera.add(sun); // the light follows the viewer, so no side is left in the dark
    sun.position.set(0.5, 0.6, 1);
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
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => {
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      view.current = null;
    };
  }, []);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const a = (angle * Math.PI) / 180;
    const distance = 4.15; // fits the tall body wearing a hat
    v.controls.target.set(0, 0.95, 0);
    v.camera.position.set(Math.sin(a) * distance, 0.95, Math.cos(a) * distance);
    v.controls.update();
    v.draw();
  }, [angle, turn]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    let current = true;
    const group = new THREE.Group();
    const skinMaterial = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.85 });
    group.add(mannequin(body, skinMaterial));
    v.scene.add(group);
    v.draw();
    for (const item of items) {
      const key = `${item.id}|${item.color}|${item.photo?.length ?? 0}`;
      if (!looks.current.has(key)) looks.current.set(key, loadLook(item));
      void looks.current.get(key)!.then((look) => {
        if (!current) return;
        const front = garment(item.shape, body, -Math.PI / 2, Math.PI);
        const back = garment(item.shape, body, Math.PI / 2, Math.PI);
        // A scarf is one closed ring: it has no halves.
        if (item.shape === 'scarf') back.length = 0;
        if (look.map) project(front);
        const face = new THREE.MeshStandardMaterial({ map: look.map, color: look.map ? 0xffffff : look.color, roughness: 0.9, side: THREE.DoubleSide });
        const rear = new THREE.MeshStandardMaterial({ color: look.color, roughness: 0.9, side: THREE.DoubleSide });
        for (const g of front) group.add(new THREE.Mesh(g, face));
        for (const g of back) group.add(new THREE.Mesh(g, rear));
        v.draw();
      });
    }
    return () => {
      current = false;
      v.scene.remove(group);
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
    };
  }, [body, items, skin]);

  return (
    <div ref={host} style={{ width: '100%', height: '100vh', minHeight: 320, overflow: 'hidden', touchAction: 'none', font: '14px sans-serif', color: '#8a8178' }}>
      {failed ? <p style={{ padding: 16, textAlign: 'center' }}>This phone cannot draw 3D here. The rest of the app is unaffected.</p> : null}
    </div>
  );
}
