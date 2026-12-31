/**
 * The 3D map's drawing with three.js: the shapes map3d builds, door leaves that swing, what stands on
 * the map, the sky, and the fog, light and pit textures every surface looks itself up in.
 */
import * as THREE from '/vendor/three/three.module.js';
import { MAP_ART, ART_URL } from '/shared/map-art-library.js';
import { bytes, plain, SHARED, sharedUniforms, surface } from './surface.js';
import { setSky, skyDome } from './sky.js';
import { buildThings } from './things.js';

/** Tests put a stand-in here: jsdom has no WebGL. */
export const drawing = {
  create: (canvas, { small = false } = {}) => new THREE.WebGLRenderer({ canvas, antialias: !small, powerPreference: 'high-performance' }),
};

const ROOF_ART = { thatch: 'floors/straw.webp', shingle: 'walls/wood.webp', slate: 'floors/dark-slabs.webp', tile: 'floors/bricks.webp', stone: 'floors/stone-tiles.webp' };
const GROUP_ART = { side: 'walls/cave.webp', ceiling: 'walls/stone.webp', deck: 'floors/wooden-boards.webp', stairs: 'floors/stone-tiles.webp' };
const DOOR_ART = 'walls/wood.webp';
const DOOR_THICK = 0.3;
const SWING_SECONDS = 0.4;

export function createDrawing(canvas, { small = false, onChange = () => {} } = {}) {
  const renderer = drawing.create(canvas, { small });
  // Pictures and colours go to the screen as they are, like the 2D map.
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  const shared = sharedUniforms();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.2, 2000);
  camera.rotation.order = 'YXZ';
  const loader = new THREE.TextureLoader();
  const pictures = new Map(); // art file -> texture, kept while the view is open

  /** Put a picture in a uniform (a material's `picture`), which keeps what it has until the picture has come. */
  function show(uniform, url, { repeat = true } = {}) {
    const use = (t) => {
      uniform.value = t;
      onChange();
    };
    const old = pictures.get(url);
    if (old) return old.image ? use(old) : old.waiting.push(use);
    const entry = { waiting: [use] };
    pictures.set(url, entry);
    loader.load(url, (t) => {
      if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      else {
        t.flipY = false; // down the picture is down the map
        t.needsUpdate = true;
      }
      t.anisotropy = small ? 4 : 8;
      pictures.set(url, t);
      for (const f of entry.waiting) f(t);
    }, undefined, () => pictures.delete(url));
    return null;
  }

  const ground = surface(shared, { picture: plain(110, 104, 94), defines: ['CUT_PITS'] });
  const tops = surface(shared, { picture: plain(110, 104, 94) });
  const materials = { ground, top: tops };
  const materialOf = (group) => {
    if (materials[group]) return materials[group];
    const [kind, name] = group.split(':');
    const art = kind === 'wall' ? MAP_ART.walls[name]?.file : kind === 'roof' ? ROOF_ART[name] : GROUP_ART[kind];
    const material = surface(shared, { picture: plain(128), defines: kind === 'roof' ? ['ABOVE_FOG'] : kind === 'ceiling' ? ['ROOMS_ONLY'] : [] });
    if (art) show(material.uniforms.picture, ART_URL + art);
    materials[group] = material;
    return material;
  };

  const shapes = new THREE.Group();
  const leaves = { mesh: null, doors: [], open: new Map() }; // open: door key -> how far (0 to 1)
  let things = new THREE.Group();
  scene.add(shapes, things, skyDome(shared, SHARED));

  const throwAway = (group) => {
    group.removeFromParent();
    group.traverse((o) => {
      o.geometry?.dispose();
      o.dispose?.(); // instances' own buffers
    });
  };

  const box = new THREE.Matrix4();
  const spin = new THREE.Matrix4();
  /** Put each leaf where it is now: hinged at its first end, a quarter turn when open. */
  function hang() {
    if (!leaves.mesh) return;
    leaves.doors.forEach((d, i) => {
      const angle = -Math.atan2(d.z2 - d.z1, d.x2 - d.x1) - (leaves.open.get(d.key) ?? 0) * (Math.PI / 2);
      spin.makeRotationY(angle).setPosition(d.x1, d.bottom, d.z1);
      box.makeScale(Math.hypot(d.x2 - d.x1, d.z2 - d.z1), d.top - d.bottom, DOOR_THICK);
      leaves.mesh.setMatrixAt(i, spin.multiply(box));
    });
    leaves.mesh.instanceMatrix.needsUpdate = true;
  }

  const draw = {
    renderer, camera, shared,

    /** The map's shapes (map3d.buildShapes) and door leaves (shared/map-3d.js sceneNumbers), in place of the last. */
    setShapes(meshes, doors) {
      for (const o of [...shapes.children]) throwAway(o);
      for (const m of meshes) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
        geometry.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
        geometry.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2));
        geometry.setIndex(new THREE.BufferAttribute(m.index, 1));
        shapes.add(new THREE.Mesh(geometry, materialOf(m.group)));
      }
      leaves.doors = doors;
      leaves.mesh = null;
      if (doors.length) {
        materials.door ??= (() => {
          const material = surface(shared, { picture: plain(120, 85, 50) });
          show(material.uniforms.picture, ART_URL + DOOR_ART);
          return material;
        })();
        leaves.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0), materials.door, doors.length);
        leaves.mesh.frustumCulled = false; // leaves move
        // The DM's secret doors are marked.
        doors.forEach((d, i) => leaves.mesh.setColorAt(i, d.secret ? new THREE.Color(1.2, 0.7, 1.6) : new THREE.Color(1, 1, 1)));
        shapes.add(leaves.mesh);
        hang();
      }
    },

    /** Swing the doors towards how they are now (`isOpen(key)`); `seconds` since the last call, or Infinity to put them there. True while any still moves. */
    swing(isOpen, seconds) {
      let moving = false;
      for (const d of leaves.doors) {
        const to = isOpen(d.key) ? 1 : 0;
        const now = leaves.open.get(d.key) ?? to;
        const next = now + Math.sign(to - now) * Math.min(Math.abs(to - now), seconds / SWING_SECONDS);
        if (next !== leaves.open.get(d.key)) moving = true;
        leaves.open.set(d.key, next);
      }
      if (moving) hang();
      return moving;
    },

    setThings(map, list, mapPicture) {
      throwAway(things);
      things = buildThings(shared, map, list, { sheetSize: small ? 1024 : 2048, mapPicture, onChange });
      scene.add(things);
    },

    /** The ground's picture. */
    setFloor(url) {
      for (const m of [ground, tops]) show(m.uniforms.picture, url, { repeat: false });
    },

    setSky: (map, list, { dm }) => setSky(shared, map, list, { dm, show: (uniform, art) => show(uniform, ART_URL + art) }),
    setSize: (width, depth) => shared.mapSize.value.set(width, depth),

    /** Put one of the `fog`, `light`, `pits` and `indoors` textures in place. */
    setTexture(name, data, width, height) {
      const t = shared[name].value;
      if (t.image.width === width && t.image.height === height) {
        t.image.data = data;
        t.needsUpdate = true;
        return;
      }
      t.dispose();
      shared[name].value = bytes(data, width, height);
    },

    /** What the graphics chip reads from the fog at a spot on the map (0 to 1 each way): 0 to 255. */
    probeFog(u, v) {
      const target = new THREE.WebGLRenderTarget(1, 1);
      const card = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
        uniforms: { fog: shared.fog, at: { value: new THREE.Vector2(u, v) } },
        vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: 'uniform sampler2D fog; uniform vec2 at; void main() { gl_FragColor = vec4(texture2D(fog, at).r, 0.0, 0.0, 1.0); }',
      }));
      card.frustumCulled = false;
      const px = new Uint8Array(4);
      try {
        renderer.setRenderTarget(target);
        renderer.render(new THREE.Scene().add(card), camera);
        renderer.readRenderTargetPixels(target, 0, 0, 1, 1, px);
      } finally {
        renderer.setRenderTarget(null);
        target.dispose();
        card.geometry.dispose();
        card.material.dispose();
      }
      return px[0];
    },

    add: (o) => scene.add(o),

    resize(width, height, pixels) {
      renderer.setPixelRatio(pixels);
      renderer.setSize(width, height, false);
      camera.aspect = width / Math.max(1, height);
      // A tall phone screen sees as far up and down as a wide one sees side to side.
      camera.fov = camera.aspect < 1 ? 85 : 65;
      camera.updateProjectionMatrix();
    },

    render: () => renderer.render(scene, camera),

    dispose() {
      throwAway(shapes);
      throwAway(things);
      for (const m of Object.values(materials)) m.dispose();
      for (const t of pictures.values()) t.dispose?.();
      for (const name of ['fog', 'light', 'pits', 'indoors']) shared[name].value.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
    },
  };
  return draw;
}

