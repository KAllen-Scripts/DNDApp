/**
 * Loads map3d.wasm (Rust, packages/map3d) and wraps its functions. The page, the /3d-check page and
 * the tests in Node all use it. docs/spec/map-3d.md.
 */
export const WASM_URL = '/map/3d/map3d.wasm';
/** Must be what the module's abi_version() says: a mismatch means an old cached file. */
export const ABI = 3;

/** The materials the shapes come in, in the module's order (packages/map3d/src/shapes.rs). */
export const WALL_STYLES_3D = ['stone', 'brick', 'wood', 'cave', 'palisade', 'hedge', 'iron', 'ruin'];
export const ROOFS_3D = ['thatch', 'shingle', 'slate', 'tile', 'stone'];
export const GROUPS = ['ground', ...WALL_STYLES_3D.map((s) => `wall:${s}`), 'side', ...ROOFS_3D.map((s) => `roof:${s}`), 'ceiling', 'deck', 'stairs', 'top'];

/** Start the module from its bytes, or from a fetch of it. */
export async function startMap3d(source = fetch(WASM_URL)) {
  let bytes = await source;
  if (bytes instanceof Response) {
    if (!bytes.ok) throw new Error(`the 3D module didn't load (${bytes.status})`);
    bytes = await bytes.arrayBuffer();
  }
  const { instance } = await WebAssembly.instantiate(bytes);
  const wasm = instance.exports;
  if (wasm.abi_version() !== ABI) throw new Error('the 3D module and the page are from different versions; reload the page');
  /** Copy the numbers into the module's memory for as long as `use(pointer, count)` runs. */
  const withInput = (numbers, use) => {
    const input = wasm.alloc_input(numbers.length);
    try {
      new Float32Array(wasm.memory.buffer, input, numbers.length).set(numbers);
      return use(input, numbers.length);
    } finally {
      wasm.free_input(input, numbers.length);
    }
  };
  const texture = (paint) => (numbers, width, height, sx, sy) => withInput(numbers, (ptr, count) => {
    const at = paint(ptr, count, width, height, sx, sy);
    return new Uint8Array(wasm.memory.buffer, at, width * height).slice();
  });
  return {
    /**
     * The fog as a texture, one byte per spot: 0 where nothing was painted. `numbers`: the shapes
     * (packages/map3d/src/fog.rs says how); `sx`, `sy`: texels per map pixel.
     */
    paintFog: texture(wasm.paint_fog),
    /** Where light falls, the same way: 0 is dark (packages/map3d/src/light.rs). */
    paintLight: texture(wasm.paint_light),
    /**
     * A map's shapes as triangles, a mesh per material that has any: [{ group (GROUPS), position,
     * normal, uv, index }]. `numbers`: what sceneNumbers makes (shared/map-3d.js), in feet.
     */
    buildShapes(numbers) {
      return withInput(numbers, (ptr, count) => {
        const groups = wasm.build_shapes(ptr, count);
        const read = (g, what, Type) => new Type(wasm.memory.buffer, wasm.mesh_data(g, what), wasm.mesh_count(g, what)).slice();
        return Array.from({ length: groups }, (_, g) => g).filter((g) => wasm.mesh_count(g, 3) > 0)
          .map((g) => ({ group: GROUPS[g], position: read(g, 0, Float32Array), normal: read(g, 1, Float32Array), uv: read(g, 2, Float32Array), index: read(g, 3, Uint32Array) }));
      });
    },
    /** The lines nobody can walk through (shared/map-walk.js walkWalls), in feet. */
    setWalls: (numbers) => withInput(numbers, wasm.set_walls),
    /** Where someone `radius` feet wide ends up going from (x, y) by (dx, dy): along the walls, never through them. */
    walk(x, y, dx, dy, radius) {
      const [ex, ey] = new Float32Array(wasm.memory.buffer, wasm.walk(x, y, dx, dy, radius), 2);
      return { x: ex, y: ey };
    },
  };
}
