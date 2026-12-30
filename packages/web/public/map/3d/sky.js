/** The 3D map's sky and daylight, from the map's mood; black where there's no sky (a ceiling, a dungeon, the dark). */
import * as THREE from '/vendor/three/three.module.js';
import { SKY } from './surface.js';

// lamp: how much the map's own lights show against the daylight.
const MOODS = {
  day: { top: 0x5f8fc9, low: 0xcfd9e2, sun: 0xfff1dc, sunny: 0.7, ambient: 0x8a94a6, bright: 0.75, lamp: 0.2 },
  dusk: { top: 0x3d3f6b, low: 0xd98f68, sun: 0xffb27a, sunny: 0.5, ambient: 0x9a8290, bright: 0.65, lamp: 0.55 },
  night: { top: 0x060a1a, low: 0x18203c, sun: 0x9db4e6, sunny: 0.2, ambient: 0x6f82b8, bright: 0.42, lamp: 0.95 },
  gloom: { top: 0x6b736e, low: 0x99a099, sun: 0xffffff, sunny: 0.15, ambient: 0x929b95, bright: 0.72, lamp: 0.45 },
};
const INDOORS = { top: 0, low: 0, sun: 0xffffff, sunny: 0.3, ambient: 0xb4aca0, bright: 0.72, lamp: 0.4 };
const DARK = { top: 0, low: 0, sun: 0, sunny: 0, ambient: 0x505a78, bright: 0.12, lamp: 1.05 };

/** Is it dark on this map (Fog & sight's Darkness)? */
export const isDark = (map) => !!(map.fog?.enabled && map.fog.sight && map.fog.dark);

/** Set the shared colours for a map. The DM sees in the dark: dimly, but everything. */
export function setSky(shared, map, mood, { dm }) {
  const dark = isDark(map);
  const look = dark ? DARK : map.ceiling != null || mood === 'underground' ? INDOORS : MOODS[mood] ?? MOODS.day;
  const set = (uniform, hex, by = 1) => uniform.value.setHex(hex, THREE.LinearSRGBColorSpace).multiplyScalar(by);
  set(shared.skyTop, look.top);
  set(shared.skyLow, look.low);
  set(shared.sun, look.sun, look.sunny);
  set(shared.ambient, look.ambient, dark && dm ? 1.1 : look.bright);
  shared.lamp.value = look.lamp;
  shared.grey.value = dark && !dm ? 1 : 0;
}

export function skyDome(shared) {
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: 'varying vec3 vWay; void main() { vWay = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `varying vec3 vWay; ${SKY} void main() { gl_FragColor = vec4(skyColour(normalize(vWay)), 1.0); }`,
    side: THREE.BackSide, depthWrite: false, depthFunc: THREE.LessEqualDepth,
  }));
  dome.frustumCulled = false; // it's always round the camera, wherever that is
  dome.renderOrder = 10; // last, so only what's left is painted
  return dome;
}
