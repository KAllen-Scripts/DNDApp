/**
 * Loads map3d.wasm (Rust, packages/map3d) and wraps its functions. The page, the /3d-check page and
 * the tests in Node all use it. docs/spec/map-3d.md.
 */
export const WASM_URL = '/map/3d/map3d.wasm';
/** Must be what the module's abi_version() says: a mismatch means an old cached file. */
export const ABI = 1;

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
  return {
    /**
     * The fog as a texture, one byte per spot: 0 where nothing was painted. `numbers`: the shapes
     * (packages/map3d/src/fog.rs says how); `sx`, `sy`: texels per map pixel.
     */
    paintFog(numbers, width, height, sx, sy) {
      const input = wasm.alloc_input(numbers.length);
      try {
        new Float32Array(wasm.memory.buffer, input, numbers.length).set(numbers);
        const at = wasm.paint_fog(input, numbers.length, width, height, sx, sy);
        return new Uint8Array(wasm.memory.buffer, at, width * height).slice();
      } finally {
        wasm.free_input(input, numbers.length);
      }
    },
  };
}
