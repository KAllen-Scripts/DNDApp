/**
 * What stands on the map, until things have models (Stage 3): a box or a drum the size of the thing
 * with its own picture from the map on top, and simple trees. One draw call per shape, however many there are.
 */
import * as THREE from '/vendor/three/three.module.js';
import { standing, feetPerPx } from '/shared/map-3d.js';
import { groundAt } from '/shared/map.js';
import { drawAsset } from '/shared/map-art.js';
import { artRef, propArt } from '/shared/map-art-library.js';
import { loadArt } from '../creator/art-loader.js';
import { surface } from './surface.js';

const TRUNK = 0x5a4030;
const FILL = 0.88; // things are a little smaller than their squares, like the outlines that block

/** A key for things that look the same from above; an uploaded one is cut from the map's own picture where it stands. */
const looksLike = (t) => (t.a === 'upload' ? `upload ${t.x},${t.y}` : [t.a, t.tint ?? '', t.flip ? 'f' : '', (t.w / t.h).toFixed(2)].join(' '));

/** The things' pictures on one sheet: { canvas, rects (key -> [u, v, width, height]), colours (key -> its usual colour) }. `mapPicture`: for uploads. */
function sheet(things, size, mapPicture, onPicture) {
  const kinds = new Map(things.map((t) => [looksLike(t), t]));
  const across = Math.max(1, Math.ceil(Math.sqrt(kinds.size)));
  const cell = Math.min(256, Math.floor(size / across));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = across * cell;
  const small = document.createElement('canvas');
  small.width = small.height = 8;
  const rects = new Map();
  const colours = new Map();
  const images = new Map();
  let i = 0;
  for (const [key, t] of kinds) {
    const [cx, cy] = [((i % across) + 0.5) * cell, (Math.floor(i / across) + 0.5) * cell];
    const px = (cell - 4) / Math.max(t.w, t.h); // sheet pixels per map pixel, with a gap between pictures
    rects.set(key, { t, cx, cy, px, rect: [cx - (t.w * px) / 2, cy - (t.h * px) / 2, t.w * px, t.h * px].map((v) => v / canvas.width) });
    i += 1;
  }
  const draw = () => {
    const g = canvas.getContext('2d');
    const s = small.getContext('2d', { willReadFrequently: true });
    if (!g || !s) return;
    g.clearRect(0, 0, canvas.width, canvas.height);
    for (const [key, { t, cx, cy, px, rect }] of rects) {
      g.save();
      g.beginPath();
      g.rect(cx - (t.w * px) / 2, cy - (t.h * px) / 2, t.w * px, t.h * px);
      g.clip();
      g.translate(cx, cy);
      if (t.a !== 'upload') drawAsset(g, { a: t.a, id: t.a, tint: t.tint, flip: t.flip, x: 0, y: 0, w: t.w * px, h: t.h * px, rot: 0 }, 1, images, { shadows: false });
      else if (mapPicture?.naturalWidth) {
        g.scale(px, px);
        g.rotate((-t.rot * Math.PI) / 180);
        g.drawImage(mapPicture, -t.x, -t.y);
      }
      g.restore();
      // Its usual colour, for its sides.
      s.clearRect(0, 0, 8, 8);
      s.drawImage(canvas, ...rect.map((v) => v * canvas.width), 0, 0, 8, 8);
      const data = s.getImageData?.(0, 0, 8, 8)?.data ?? [];
      const sum = [0, 0, 0, 0];
      for (let p = 0; p < data.length; p += 4) {
        for (let c = 0; c < 3; c += 1) sum[c] += data[p + c] * data[p + 3];
        sum[3] += data[p + 3];
      }
      colours.set(key, sum[3] ? new THREE.Color(...[0, 1, 2].map((c) => sum[c] / sum[3] / 255)) : new THREE.Color(0.5, 0.45, 0.4));
    }
  };
  // Drawn at once with the app's own drawings; photo pictures take their place as they arrive.
  let waiting = 0;
  for (const t of kinds.values()) {
    const art = propArt(t.a);
    if (art) {
      loadArt(art.file, (file, img) => {
        images.set(artRef(file), img);
        clearTimeout(waiting);
        waiting = setTimeout(() => { draw(); onPicture(); }, 60);
      });
    }
  }
  draw();
  return { canvas, rects, colours };
}

/** Everything standing on the map, as a group. `sheetSize`: the pictures' sheet, at most this many pixels a side. */
export function buildThings(shared, map, things, { sheetSize, mapPicture, onChange }) {
  const group = new THREE.Group();
  const k = feetPerPx(map);
  const lists = { box: [], round: [], tree: [], pine: [], trunk: [] };
  for (const t of things) {
    const s = standing(t.a);
    const item = { t, key: looksLike(t), ...s, ground: groundAt(map, t.x, t.y) };
    lists[s.shape].push(item);
    if (s.shape === 'tree' || s.shape === 'pine') lists.trunk.push(item);
  }
  if (!things.length) return group;
  const pictures = sheet(things, sheetSize, mapPicture, () => {
    texture.needsUpdate = true;
    paint();
    onChange();
  });
  const texture = new THREE.CanvasTexture(pictures.canvas);
  texture.flipY = false; // down the sheet is down the map
  texture.anisotropy = 4;

  const at = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const size = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const matrix = new THREE.Matrix4();
  // Each shape stands on y 0 and is one foot across and tall. place(item) says where it goes: [from, tall, width, depth].
  const SHAPES = {
    box: [() => new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), ({ t, from, tall }) => [from, tall, t.w * k * FILL, t.h * k * FILL]],
    round: [() => new THREE.CylinderGeometry(0.5, 0.5, 1, 12).translate(0, 0.5, 0), ({ t, from, tall }) => [from, tall, t.w * k * FILL, t.h * k * FILL]],
    tree: [() => new THREE.IcosahedronGeometry(0.5, 1).translate(0, 0.5, 0), ({ t, tall }) => [tall * 0.3, tall * 0.7, t.w * k * 0.95, t.h * k * 0.95]],
    pine: [() => new THREE.ConeGeometry(0.5, 1, 9).translate(0, 0.5, 0), ({ t, tall }) => [tall * 0.15, tall * 0.85, t.w * k * 0.95, t.h * k * 0.95]],
    trunk: [() => new THREE.CylinderGeometry(0.4, 0.5, 1, 7).translate(0, 0.5, 0), ({ t, tall }) => [0, tall * 0.45, ...Array(2).fill(Math.min(3, Math.max(0.7, t.w * k * 0.12)))]],
  };
  const meshes = [];
  for (const [shape, [geometry, place]] of Object.entries(SHAPES)) {
    const items = lists[shape];
    if (!items.length) continue;
    const topped = shape === 'box' || shape === 'round';
    const mesh = new THREE.InstancedMesh(geometry(), surface(shared, topped ? { picture: texture, defines: ['TOP_PICTURE'] } : {}), items.length);
    items.forEach((item, i) => {
      const [from, tall, w, d] = place(item);
      turn.setFromAxisAngle(up, (-item.t.rot * Math.PI) / 180);
      mesh.setMatrixAt(i, matrix.compose(at.set(item.t.x * k, item.ground + from, item.t.y * k), turn, size.set(w, tall, d)));
    });
    if (topped) mesh.geometry.setAttribute('rect', new THREE.InstancedBufferAttribute(new Float32Array(items.flatMap((x) => pictures.rects.get(x.key).rect)), 4));
    mesh.computeBoundingSphere();
    meshes.push([shape, mesh, items]);
    group.add(mesh);
  }
  const brown = new THREE.Color().setHex(TRUNK, THREE.LinearSRGBColorSpace);
  const colour = new THREE.Color();
  function paint() {
    for (const [shape, mesh, items] of meshes) {
      // Leaves differ a little from tree to tree.
      items.forEach((x, i) => mesh.setColorAt(i, shape === 'trunk' ? brown : colour.copy(pictures.colours.get(x.key)).multiplyScalar(shape === 'tree' || shape === 'pine' ? 0.9 + ((i * 37) % 20) / 60 : 0.85)));
      mesh.instanceColor.needsUpdate = true;
    }
  }
  paint();
  return group;
}
