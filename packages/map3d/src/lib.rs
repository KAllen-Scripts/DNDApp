//! map3d: the 3D map's number-crunching, compiled to WebAssembly (docs/spec/map-3d.md).
//! It knows no game rules: the page asks the shared rules what a player sees and hands the shapes over.
//!
//! Plain C-style exports, no generated glue: the page (map/3d/module.js) copies numbers into the
//! module's memory with alloc(), calls a function, and reads the answer straight out of memory.
//! After changing anything here, run `npm run build:map3d` and commit the new map3d.wasm.

mod fog;
mod light;
mod shapes;
mod walk;

/// Goes up whenever an export or its input changes. module.js refuses any other number, so an old
/// cached script never talks to a new module (Cloudflare can keep .js files for hours).
#[no_mangle]
pub extern "C" fn abi_version() -> u32 {
    3
}

/// Room for `count` f32s, for the page to write an input into. Give it back with free_input().
#[no_mangle]
pub extern "C" fn alloc_input(count: usize) -> *mut f32 {
    Box::into_raw(vec![0f32; count].into_boxed_slice()) as *mut f32
}

/// # Safety
/// `ptr` and `count` must be from one alloc_input() call, and not freed before.
#[no_mangle]
pub unsafe extern "C" fn free_input(ptr: *mut f32, count: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, count)));
}

/// Reads an input's numbers in order. Past the end it gives zeros, and a count is never more than the
/// numbers left, so a broken input paints less, not more, and can't ask for endless memory.
pub(crate) struct Reader<'a> {
    pub data: &'a [f32],
    pub at: usize,
}

impl Reader<'_> {
    pub fn number(&mut self) -> f32 {
        let value = self.data.get(self.at).copied().unwrap_or(0.0);
        self.at += 1;
        value
    }

    pub fn count(&mut self) -> usize {
        let wanted = self.number().max(0.0) as usize;
        wanted.min(self.data.len().saturating_sub(self.at))
    }

    /// A count, then that many x, y pairs, scaled.
    pub fn points(&mut self, sx: f32, sy: f32) -> Vec<[f32; 2]> {
        let n = self.count();
        (0..n).map(|_| [self.number() * sx, self.number() * sy]).collect()
    }
}
