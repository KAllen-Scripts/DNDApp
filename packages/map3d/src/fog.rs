//! Paints a player's fog into a texture: one byte per spot on the map.

use crate::Reader;
use std::cell::RefCell;

thread_local! {
    static TEXTURE: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// Columns x0..x1 and rows y0..y1 of the texture.
#[derive(Clone, Copy)]
pub(crate) struct Area {
    pub x0: usize,
    pub x1: usize,
    pub y0: usize,
    pub y1: usize,
}

/// Paint shapes, in order, into a `width` x `height` texture that starts at 0 (never seen), so
/// anything that goes wrong hides the map rather than showing it. Returns where the texture is; it
/// stays there until the next call. `sx`, `sy`: texels per map pixel.
///
/// Input: shape count, then for each shape its kind and value (0 to 255), then
///   kind 0, a rectangle: x, y, width, height
///   kind 1, a polygon: point count, points
///   kind 2, rings filled even-odd (a ring inside another is a hole): ring count, each: point count, points
///   kind 3, a polygon where a second one covers it too: both as in kind 1
///
/// # Safety
/// `ptr` must point at `len` f32s (alloc_input).
#[no_mangle]
pub unsafe extern "C" fn paint_fog(ptr: *const f32, len: usize, width: usize, height: usize, sx: f32, sy: f32) -> *const u8 {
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
    let mut clip = vec![0u8; width * height];
    for _ in 0..input.count() {
        let kind = input.number() as i32;
        let value = input.number().clamp(0.0, 255.0) as u8;
        if kind == 0 {
            let (x, y) = (input.number() * sx, input.number() * sy);
            let (w, h) = (input.number() * sx, input.number() * sy);
            if !(w > 0.0 && h > 0.0) {
                continue; // empty, inside out or not a number
            }
            let area = area_of(&[vec![[x, y], [x + w, y + h]]], width, height);
            for row in area.y0..area.y1 {
                texture[row * width + area.x0..row * width + area.x1].fill(value);
            }
            continue;
        }
        let rings = match kind {
            1 | 3 => vec![input.points(sx, sy)],
            2 => (0..input.count()).map(|_| input.points(sx, sy)).collect(),
            _ => break, // not a shape: the rest can't be read either
        };
        // Only the shape's own rows and columns are touched: a player's sight is a small part of the map.
        let area = area_of(&rings, width, height);
        fill_rings(&mut cover, width, area, &rings);
        if kind == 3 {
            fill_rings(&mut clip, width, area, &[input.points(sx, sy)]);
        }
        for row in area.y0..area.y1 {
            for i in row * width + area.x0..row * width + area.x1 {
                if cover[i] != 0 && (kind != 3 || clip[i] != 0) {
                    texture[i] = value;
                }
            }
        }
    }
    texture
}

/// The texels some rings cover, kept inside the texture.
pub(crate) fn area_of(rings: &[Vec<[f32; 2]>], width: usize, height: usize) -> Area {
    let (mut x0, mut x1, mut y0, mut y1) = (f32::MAX, f32::MIN, f32::MAX, f32::MIN);
    for p in rings.iter().flatten() {
        x0 = x0.min(p[0]);
        x1 = x1.max(p[0]);
        y0 = y0.min(p[1]);
        y1 = y1.max(p[1]);
    }
    let inside = |v: f32, most: usize| (v.max(0.0) as usize).min(most);
    let (x0, y0) = (inside(x0.floor(), width), inside(y0.floor(), height));
    Area { x0, x1: inside(x1.ceil(), width).max(x0), y0, y1: inside(y1.ceil(), height).max(y0) }
}

/// Mark the texels of `area` whose middle is inside the rings (even-odd), and clear the others.
pub(crate) fn fill_rings(mask: &mut [u8], width: usize, area: Area, rings: &[Vec<[f32; 2]>]) {
    let mut crossings: Vec<f32> = Vec::new();
    for row in area.y0..area.y1 {
        mask[row * width + area.x0..row * width + area.x1].fill(0);
        let y = row as f32 + 0.5;
        crossings.clear();
        for ring in rings {
            for (i, a) in ring.iter().enumerate() {
                let b = ring[(i + 1) % ring.len()];
                if (a[1] > y) != (b[1] > y) {
                    crossings.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
                }
            }
        }
        crossings.sort_by(f32::total_cmp);
        for pair in crossings.chunks_exact(2) {
            let column = |x: f32| ((x - 0.5).ceil().max(0.0) as usize).clamp(area.x0, area.x1);
            let (from, to) = (column(pair[0]), column(pair[1]));
            if to > from {
                mask[row * width + from..row * width + to].fill(1);
            }
        }
    }
}
