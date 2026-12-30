//! Paints where light falls into a texture: one byte per spot on the map.

use crate::fog::{area_of, fill_rings};
use crate::Reader;
use std::cell::RefCell;

thread_local! {
    static TEXTURE: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// Paint lights into a `width` x `height` texture that starts at 0 (dark); where they overlap the
/// brightest wins. 255 beside the light, a little over half at the end of its bright light, 0 at the end of its dim
/// light. Returns where the texture is; it stays there until the next call. `sx`, `sy`: texels per map pixel.
///
/// Input: light count, then for each its x, y, how far its bright light reaches and its dim light beyond that, and
/// the area it reaches past the walls: point count, points.
///
/// # Safety
/// `ptr` must point at `len` f32s (alloc_input).
#[no_mangle]
pub unsafe extern "C" fn paint_light(ptr: *const f32, len: usize, width: usize, height: usize, sx: f32, sy: f32) -> *const u8 {
    let texture = paint(std::slice::from_raw_parts(ptr, len), width, height, sx, sy);
    TEXTURE.with(|t| {
        *t.borrow_mut() = texture;
        t.borrow().as_ptr()
    })
}

fn paint(data: &[f32], width: usize, height: usize, sx: f32, sy: f32) -> Vec<u8> {
    let mut input = Reader { data, at: 0 };
    let mut texture = vec![0u8; width * height];
    let mut cover = vec![0u8; width * height];
    for _ in 0..input.count() {
        let (x, y) = (input.number() * sx, input.number() * sy);
        let (bright, dim) = (input.number() * sx, input.number() * sx);
        let rings = [input.points(sx, sy)];
        let area = area_of(&rings, width, height);
        fill_rings(&mut cover, width, area, &rings);
        for row in area.y0..area.y1 {
            for column in area.x0..area.x1 {
                let i = row * width + column;
                if cover[i] == 0 {
                    continue;
                }
                let away = (column as f32 + 0.5 - x).hypot(row as f32 + 0.5 - y);
                let light = if away <= bright {
                    1.0 - 0.45 * (away / bright.max(1e-3)).powi(2)
                } else {
                    0.55 * (1.0 - (away - bright) / dim.max(1e-3))
                };
                texture[i] = texture[i].max((light.clamp(0.0, 1.0) * 255.0) as u8);
            }
        }
    }
    texture
}
