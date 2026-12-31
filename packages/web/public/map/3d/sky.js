/**
 * What's behind and round the 3D map: its sky, its daylight and the land past its edge (shared/map-sky.js
 * says which). `BACKGROUND` is a shader function every surface shares: a spot never seen is painted with
 * what's behind it, by the direction it's looked at in and nothing else, so it can't show it's there.
 */
import * as THREE from '/vendor/three/three.module.js';
import { floorArt } from '/shared/map-art-library.js';
import { isDark, outsideOf } from '/shared/map-sky.js';

/**
 * top, low: the sky overhead and at the horizon. sun, sunny, ambient, bright: the daylight. lamp: how much
 * the map's own lights show against it. way: where the sun or moon is. disc: its colour, size and glow.
 * clouds: their colour and how much of the sky they cover. stars, veil: how many stars, and coloured mist among them.
 */
const LOOKS = {
  clear: { top: 0x4f86c6, low: 0xcfdde8, sun: 0xfff1dc, sunny: 0.7, ambient: 0x8a94a6, bright: 0.75, lamp: 0.2, way: [-0.4, 0.8, -0.3], disc: [0xfffbe8, 0.035, 0.5], clouds: [0xffffff, 0.12] },
  cloudy: { top: 0x5f8fc9, low: 0xd3dbe2, sun: 0xfff1dc, sunny: 0.5, ambient: 0x8f98a8, bright: 0.8, lamp: 0.25, way: [-0.4, 0.8, -0.3], disc: [0xfffbe8, 0.035, 0.35], clouds: [0xf4f6f8, 0.55] },
  overcast: { top: 0x7d8683, low: 0xa9b0ad, sun: 0xffffff, sunny: 0.15, ambient: 0x929b95, bright: 0.72, lamp: 0.45, way: [-0.4, 0.8, -0.3], clouds: [0x969e9b, 0.85] },
  storm: { top: 0x2b323b, low: 0x6d7880, sun: 0xcfdcec, sunny: 0.12, ambient: 0x7d8b98, bright: 0.6, lamp: 0.7, way: [-0.3, 0.85, -0.4], clouds: [0x3a424c, 0.9] },
  sunset: { top: 0x3d3f6b, low: 0xe0966a, sun: 0xffb27a, sunny: 0.55, ambient: 0x9a8290, bright: 0.65, lamp: 0.55, way: [-0.85, 0.2, -0.35], disc: [0xffd9a0, 0.05, 0.8], clouds: [0xc97a78, 0.4] },
  night: { top: 0x050818, low: 0x1a2342, sun: 0x9db4e6, sunny: 0.2, ambient: 0x6f82b8, bright: 0.42, lamp: 0.95, way: [-0.5, 0.6, -0.55], disc: [0xe9eefc, 0.045, 0.25], clouds: [0x1c2540, 0.25], stars: 1 },
  bloodmoon: { top: 0x12040a, low: 0x4a1414, sun: 0xe08070, sunny: 0.25, ambient: 0xa06464, bright: 0.45, lamp: 0.9, way: [-0.5, 0.45, -0.6], disc: [0xd8452f, 0.09, 0.45], clouds: [0x2a0a10, 0.4], stars: 0.5 },
  astral: { top: 0x0a0620, low: 0x35206a, sun: 0xc9b4ff, sunny: 0.25, ambient: 0x9080c8, bright: 0.6, lamp: 0.8, way: [0.3, 0.7, -0.5], stars: 1.6, veil: 1 },
  ash: { top: 0x1d1210, low: 0xb4502a, sun: 0xff9a66, sunny: 0.3, ambient: 0xa07060, bright: 0.6, lamp: 0.7, way: [-0.6, 0.35, -0.5], clouds: [0x2c201d, 0.7] },
  none: { top: 0, low: 0, sun: 0xffffff, sunny: 0.3, ambient: 0xb4aca0, bright: 0.72, lamp: 0.4, way: [-0.4, 0.8, -0.3] },
};
const DARK = { sun: 0, sunny: 0, ambient: 0x505a78, bright: 0.12, lamp: 1.05 };

/** kind: what shows on the horizon (the shader's `land`), far: its colour. floor: the ground past the edge, as one of the map's own floors (map-design.js FLOORS); the sea is only colour. */
const GROUNDS = {
  mist: { kind: 0, far: 0 },
  grass: { kind: 1, floor: 'g', far: 0x55683c },
  hills: { kind: 2, floor: 'g', far: 0x52643a },
  forest: { kind: 3, floor: 'o', far: 0x2b4426 },
  mountains: { kind: 4, floor: 'G', far: 0x6d7078 },
  desert: { kind: 2, floor: 'a', far: 0xc09c62 },
  snow: { kind: 4, floor: 'n', far: 0xa9b6c2 },
  sea: { kind: 5, far: 0x24587a },
  town: { kind: 6, floor: 'c', far: 0x584b42 },
  ash: { kind: 4, floor: 'q', far: 0x2a2424 },
};

const grey = () => {
  const t = new THREE.DataTexture(new Uint8Array([110, 104, 94, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
};

export const skyUniforms = () => ({
  skyTop: { value: new THREE.Color() },
  skyLow: { value: new THREE.Color() },
  discColour: { value: new THREE.Color() },
  disc: { value: new THREE.Vector2() }, // its size, its glow
  clouds: { value: new THREE.Vector4() }, // colour, cover
  stars: { value: new THREE.Vector2() }, // how many, the veil among them
  land: { value: 0 },
  landPicture: { value: grey() },
  landTile: { value: 20 }, // feet its picture covers
  landFar: { value: new THREE.Color() },
});

/** Needs `indoors`, `mapSize`, `sunWay`, `sun` and `ambient` declared before it (surface.js SHARED). */
export const BACKGROUND = `
uniform vec3 skyTop; uniform vec3 skyLow; uniform vec3 discColour; uniform vec2 disc; uniform vec4 clouds; uniform vec2 stars;
uniform float land; uniform sampler2D landPicture; uniform float landTile; uniform vec3 landFar;
float dots(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float dots(vec2 p) { return dots(p.xyx); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(dots(i), dots(i + vec2(1, 0)), f.x), mix(dots(i + vec2(0, 1)), dots(i + vec2(1, 1)), f.x), f.y);
}
float rough(vec2 p) { return noise(p) * 0.5 + noise(p * 2.1 + 7.0) * 0.27 + noise(p * 4.3 + 3.0) * 0.15 + noise(p * 8.7) * 0.08; }
vec3 skyColour(vec3 way) {
  float up = max(way.y, 0.0);
  vec3 c = mix(skyLow, skyTop, smoothstep(0.0, 0.55, up));
  if (stars.x > 0.0) {
    if (stars.y > 0.0) {
      float mist = rough(way.xz * 2.2 + way.y * 1.7);
      c += (vec3(0.55, 0.2, 0.6) * smoothstep(0.45, 0.85, mist) + vec3(0.1, 0.35, 0.6) * smoothstep(0.5, 0.9, rough(way.zx * 2.6 - way.y))) * stars.y * 0.75 * smoothstep(0.0, 0.3, up);
    }
    vec3 at = way * 90.0; vec3 cell = floor(at);
    float star = dots(cell);
    c += step(1.0 - 0.012 * stars.x, star) * smoothstep(0.45, 0.05, length(fract(at) - 0.5)) * (0.4 + 0.6 * dots(cell + 9.0)) * smoothstep(0.02, 0.2, up);
  }
  float near = length(way - sunWay);
  c += discColour * disc.y * exp(-near * near * 14.0) * 0.6;
  c = mix(c, discColour, disc.x > 0.0 ? smoothstep(disc.x, disc.x * 0.9, near) : 0.0);
  if (clouds.a > 0.0) {
    float cover = smoothstep(1.0 - clouds.a, 1.35 - clouds.a, rough(way.xz / (up + 0.18) * 1.3 + 11.0) * 1.25);
    c = mix(c, clouds.rgb * (0.85 + 0.25 * noise(way.xz / (up + 0.18) * 4.0)), cover * smoothstep(0.0, 0.16, up) * 0.92);
  }
  return c;
}
/** How high the horizon stands that way (a slope), nearer or further off. */
float skyline(vec2 flat2, float nearer) {
  vec2 p = flat2 * (nearer > 0.5 ? 5.0 : 3.0) + nearer * 20.0;
  float high = 0.0;
  if (land < 1.5) high = rough(p) * 0.02;
  else if (land < 2.5) high = rough(p) * mix(0.16, 0.09, nearer);
  else if (land < 3.5) high = mix(0.09, 0.055, nearer) * (0.7 + 0.5 * noise(p)) + 0.018 * noise(flat2 * mix(130.0, 90.0, nearer));
  else if (land < 4.5) { float r = 1.0 - abs(2.0 * rough(p * 1.4) - 1.0); high = r * r * mix(0.42, 0.14, nearer); }
  else if (land > 5.5) {
    float turn = (atan(flat2.y, flat2.x) / 6.2831853 + 0.5) * mix(150.0, 90.0, nearer);
    float house = dots(vec2(floor(turn), nearer + 3.0));
    float roof = abs(fract(turn) - 0.5) * 2.0;
    high = mix(0.05, 0.03, nearer) + house * mix(0.07, 0.035, nearer) + (1.0 - roof) * 0.018 + step(0.93, house) * step(roof, 0.4) * 0.07;
  }
  return high;
}
vec3 background(vec3 way) {
  vec3 light = ambient + sun * sunWay.y;
  float flat1 = max(length(way.xz), 1e-4);
  float slope = way.y / flat1;
  vec3 c = skyLow;
  if (way.y < 0.0) {
    float far = max(cameraPosition.y, 0.0) / -way.y;
    vec2 spot = cameraPosition.xz + way.xz * far;
    vec2 at = spot / mapSize;
    if (at.x > 0.0 && at.y > 0.0 && at.x < 1.0 && at.y < 1.0) {
      // On the map itself: mist, or the dark of a room.
      c = skyLow * (1.0 - textureLod(indoors, at, 0.0).r);
    } else if (land > 0.5) {
      // The sharpness by how far off it is: next to the map's edge the usual way (by the pixels around) would go wrong.
      float blur = log2(max(1.0, far * sqrt(far / max(cameraPosition.y, 1.0)) / landTile));
      bool sea = land > 4.5 && land < 5.5;
      c = sea ? landFar * light * (0.8 + 0.4 * rough(spot * vec2(0.1, 0.25))) + skyLow * 0.25 * smoothstep(0.55, 0.8, noise(spot * vec2(0.3, 0.9))) * exp(-far * 0.01)
        : textureLod(landPicture, spot / landTile, blur).rgb * light * (0.8 + 0.4 * rough(spot * 0.03));
      // Into what stands on the horizon.
      c = mix(c, mix(landFar * light, skyLow, sea ? 0.7 : 0.3), 1.0 - exp(-far * 0.0014));
    }
  } else {
    c = skyColour(way);
    if (land > 0.5) {
      vec2 flat2 = way.xz / flat1;
      float back = skyline(flat2, 0.0);
      float front = skyline(flat2, 1.0);
      vec3 stone = landFar * light;
      if (land > 3.5 && land < 4.5) stone = mix(stone, vec3(0.92, 0.95, 1.0) * light, smoothstep(0.16, 0.24, slope + 0.05 * noise(flat2 * 14.0)) * step(0.3, landFar.r));
      c = mix(c, mix(stone, skyLow, 0.55), smoothstep(back + 0.0015, back, slope));
      c = mix(c, mix(landFar * light, skyLow, 0.3), smoothstep(front + 0.0015, front, slope));
    }
  }
  return c;
}`;

/**
 * Set the shared colours for a map and its scene list. The DM sees in the dark: dimly, but everything.
 * `show(uniform, art)` puts one of the map's pictures in place.
 */
export function setSky(shared, map, scene, { dm, show }) {
  const outside = outsideOf(map, scene);
  const dark = isDark(map);
  const look = LOOKS[outside.sky];
  const light = dark ? DARK : LOOKS[outside.light];
  const ground = GROUNDS[outside.land];
  const set = (uniform, hex, by = 1) => uniform.value.setHex(hex, THREE.LinearSRGBColorSpace).multiplyScalar(by);
  const [discColour, size, glow] = look.disc ?? [0, 0, 0];
  const [cloudColour, cover] = look.clouds ?? [0, 0];
  set(shared.skyTop, look.top);
  set(shared.skyLow, look.low);
  set(shared.discColour, discColour);
  shared.disc.value.set(size, glow);
  const cloud = new THREE.Color().setHex(cloudColour, THREE.LinearSRGBColorSpace);
  shared.clouds.value.set(cloud.r, cloud.g, cloud.b, cover);
  shared.stars.value.set(look.stars ?? 0, look.veil ?? 0);
  shared.sunWay.value.set(...look.way).normalize();
  shared.land.value = ground.kind;
  if (ground.floor) {
    const { file, tile } = floorArt(ground.floor);
    show(shared.landPicture, file);
    shared.landTile.value = tile * 5;
  }
  set(shared.landFar, ground.far);
  set(shared.sun, light.sun, light.sunny);
  set(shared.ambient, light.ambient, dark && dm ? 1.1 : light.bright);
  shared.lamp.value = light.lamp;
  // Rooms under a ceiling have their own light, unless it's dark everywhere.
  const inside = LOOKS.none;
  set(shared.roomSun, inside.sun, inside.sunny);
  set(shared.roomAmbient, inside.ambient, inside.bright);
  shared.roomLamp.value = inside.lamp;
  shared.roomLight.value = dark ? 0 : 1;
  shared.grey.value = dark && !dm ? 1 : 0;
}

export function skyDome(shared, declared) {
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: 'varying vec3 vWay; void main() { vWay = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `varying vec3 vWay; ${declared} ${BACKGROUND} void main() { gl_FragColor = vec4(min(background(normalize(vWay)), vec3(1.0)), 1.0); }`,
    side: THREE.BackSide, depthWrite: false, depthFunc: THREE.LessEqualDepth,
  }));
  dome.frustumCulled = false; // it's always round the camera, wherever that is
  dome.renderOrder = 10; // last, so only what's left is painted
  return dome;
}
