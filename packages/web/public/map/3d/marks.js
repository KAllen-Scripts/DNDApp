/** Glowing marks in the 3D view: ways to other maps, and pings (a beam of light for as long as the 2D map shows it). */
import * as THREE from '/vendor/three/three.module.js';
import { feetPerPx } from '/shared/map-3d.js';
import { groundAt } from '/shared/map.js';

const LINK = 0x7ec8ff;

export function createMarks(draw) {
  const shape = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true).translate(0, 0.5, 0);
  const shown = new Map(); // key -> mesh
  const mark = (colour, strength) => new THREE.Mesh(shape, new THREE.ShaderMaterial({
    uniforms: { colour: { value: new THREE.Color().setStyle(colour, THREE.LinearSRGBColorSpace) }, strength: { value: strength } },
    vertexShader: 'varying float vUp; void main() { vUp = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying float vUp; uniform vec3 colour; uniform float strength; void main() { gl_FragColor = vec4(colour, strength * pow(1.0 - vUp, 1.6)); }',
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  }));
  return {
    /** `seen(x, y)`: 0 to 255; a mark out of sight isn't drawn. */
    update(map, signals, seen) {
      const k = feetPerPx(map);
      const want = new Map();
      for (const l of map.links ?? []) want.set(`link ${l.id}`, { x: l.x, y: l.y, colour: `#${LINK.toString(16)}`, wide: 1.6, tall: 7, strength: 0.3 });
      for (const s of signals) if (s.kind === 'ping' && s.map_id === map.id) want.set(`ping ${s.id}`, { x: s.points[0][0], y: s.points[0][1], colour: s.color ?? '#ffd34d', wide: 0.35, tall: 40, strength: 0.9 });
      for (const [key, mesh] of shown) {
        if (want.has(key)) continue;
        mesh.removeFromParent();
        mesh.material.dispose();
        shown.delete(key);
      }
      for (const [key, w] of want) {
        let mesh = shown.get(key);
        if (!mesh) {
          mesh = mark(w.colour, w.strength);
          mesh.renderOrder = 11; // over the sky
          shown.set(key, mesh);
          draw.add(mesh);
        }
        mesh.position.set(w.x * k, groundAt(map, w.x, w.y) + 0.05, w.y * k);
        mesh.scale.set(w.wide, w.tall, w.wide);
        mesh.visible = seen(w.x, w.y) > 128;
      }
    },
    shown: () => [...shown].filter(([, m]) => m.visible).map(([key]) => key),
    dispose() {
      for (const m of shown.values()) {
        m.removeFromParent();
        m.material.dispose();
      }
      shape.dispose();
    },
  };
}
