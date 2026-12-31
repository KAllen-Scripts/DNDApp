/**
 * How every surface of the 3D map is drawn (docs/spec/map-3d.md "Fog on surfaces"): its picture or
 * colour, the light that falls on it, and the viewer's fog, looked up on the map a little in front of
 * the surface. A spot never seen gets the colour of what's behind it (sky.js), so it isn't there.
 */
import * as THREE from '/vendor/three/three.module.js';
import { BACKGROUND, skyUniforms } from './sky.js';

/** One texel, so a texture has something in it before its picture arrives. */
export function plain(r, g = r, b = r) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}
/** A one-byte texture (fog, light, pits) starting at one value everywhere. */
export function bytes(data = new Uint8Array(1), width = 1, height = 1) {
  const t = new THREE.DataTexture(data, width, height, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** What all surfaces share: the fog starts hidden and there are no pits. */
export const sharedUniforms = () => ({
  fog: { value: bytes() },
  light: { value: bytes() },
  pits: { value: bytes() },
  indoors: { value: bytes() }, // where rooms are (map-sky.js roomsMask)
  mapSize: { value: new THREE.Vector2(1, 1) },
  sunWay: { value: new THREE.Vector3(-0.4, 0.8, -0.3).normalize() },
  sun: { value: new THREE.Color() },
  ambient: { value: new THREE.Color() },
  lamp: { value: 0 }, // how much the map's lights add
  grey: { value: 0 }, // 1: what's seen without light is seen by darkvision, in grey
  roomSun: { value: new THREE.Color() },
  roomAmbient: { value: new THREE.Color() },
  roomLamp: { value: 0 },
  roomLight: { value: 0 }, // 1: indoors has its own light
  ...skyUniforms(),
});

/** What the background is worked out from, besides its own colours. */
export const SHARED = 'uniform sampler2D indoors; uniform vec2 mapSize; uniform vec3 sunWay; uniform vec3 sun; uniform vec3 ambient;';

const VERTEX = `
varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormal; varying vec3 vColour;
#ifdef TOP_PICTURE
attribute vec4 rect; varying float vTop;
#endif
void main() {
  vUv = uv; vColour = vec3(1.0);
  vec4 p = vec4(position, 1.0); vec3 n = normal;
#ifdef USE_INSTANCING
  p = instanceMatrix * p; n = mat3(instanceMatrix) * n;
#endif
#ifdef USE_INSTANCING_COLOR
  vColour = instanceColor;
#endif
#ifdef TOP_PICTURE
  vTop = normal.y > 0.5 ? 1.0 : 0.0;
  vUv = rect.xy + (position.xz + 0.5) * rect.zw;
#endif
  vec4 w = modelMatrix * p;
  vWorld = w.xyz; vNormal = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAGMENT = `
uniform sampler2D picture; uniform vec3 colour;
uniform sampler2D fog; uniform sampler2D light; uniform sampler2D pits; uniform float lamp; uniform float grey;
uniform vec3 roomSun; uniform vec3 roomAmbient; uniform float roomLamp; uniform float roomLight;
varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormal; varying vec3 vColour;
#ifdef TOP_PICTURE
varying float vTop;
#endif
${SHARED}
${BACKGROUND}
void main() {
#ifdef ROOMS_ONLY
  if (texture2D(indoors, vWorld.xz / mapSize).r < 0.5) discard;
#endif
#ifdef CUT_PITS
  if (texture2D(pits, vWorld.xz / mapSize).r > 0.5) discard;
#endif
  vec3 base = colour * vColour;
#ifdef TOP_PICTURE
  vec4 top = texture2D(picture, vUv);
  base = mix(base, top.rgb, top.a * vTop);
#else
  base *= texture2D(picture, vUv).rgb;
#endif
  vec3 n = normalize(vNormal);
#ifdef DOUBLE_SIDED
  if (!gl_FrontFacing) n = -n;
#endif
  // A wall's face stands on the very edge of sight: what counts is the floor in front of it.
  vec2 at = (vWorld.xz + n.xz * 0.6) / mapSize;
  float seen = texture2D(fog, at).r;
  float lit = texture2D(light, at).r;
  float room = texture2D(indoors, at).r * roomLight;
  vec3 shown = base * (mix(ambient, roomAmbient, room) + mix(sun, roomSun, room) * max(dot(n, sunWay), 0.0) + vec3(1.0, 0.82, 0.58) * lit * mix(lamp, roomLamp, room));
  vec3 dim = vec3(dot(base, vec3(0.3, 0.59, 0.11)) * (0.4 + 0.12 * n.y));
  shown = mix(shown, dim, grey * (1.0 - smoothstep(0.0, 0.12, lit)));
  if (seen < 0.5) {
    vec3 hidden = background(normalize(vWorld - cameraPosition));
#ifdef ABOVE_FOG
    if (seen < 0.25) shown = mix(shown, hidden, 0.8 * grey);
#else
    shown = seen < 0.25 ? hidden : mix(hidden, shown * 0.4, 0.75);
#endif
  }
  gl_FragColor = vec4(min(shown, vec3(1.0)), 1.0);
}`;

/**
 * A material: `picture` (a texture) and `colour` it's tinted, and `defines`: CUT_PITS (the ground),
 * ROOMS_ONLY (a ceiling), ABOVE_FOG (roofs, which the 2D map also draws over the fog), DOUBLE_SIDED, TOP_PICTURE (instances with
 * a `rect` of the picture on top and their own colour on the sides).
 */
export function surface(shared, { picture = null, colour = 0xffffff, defines = [] } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, picture: { value: picture ?? plain(255) }, colour: { value: new THREE.Color().setHex(colour, THREE.LinearSRGBColorSpace) } },
    defines: Object.fromEntries(defines.map((d) => [d, 1])),
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: defines.includes('DOUBLE_SIDED') ? THREE.DoubleSide : THREE.FrontSide,
  });
}
