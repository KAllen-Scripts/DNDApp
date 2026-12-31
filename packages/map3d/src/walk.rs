//! Keeps someone walking out of the walls: they slide along them, and never go through.
//! What counts as a wall is the page's business (shared/map-walk.js); here they're only lines, in feet.

use crate::Reader;
use std::cell::RefCell;

type Line = [f32; 4];

thread_local! {
    static WALLS: RefCell<Vec<Line>> = const { RefCell::new(Vec::new()) };
    static PLACE: RefCell<[f32; 2]> = const { RefCell::new([0.0; 2]) };
}

/// Input: x1, y1, x2, y2 for each wall, in place of the last ones.
/// # Safety
/// `ptr` and `count` must be from alloc_input().
#[no_mangle]
pub unsafe extern "C" fn set_walls(ptr: *const f32, count: usize) {
    let mut input = Reader { data: std::slice::from_raw_parts(ptr, count), at: 0 };
    let walls = (0..count / 4).map(|_| [input.number(), input.number(), input.number(), input.number()]).collect();
    WALLS.with(|w| *w.borrow_mut() = walls);
}

/// Move someone `radius` wide from (x, y) by (dx, dy). Returns where they end up: two f32s, until the next call.
#[no_mangle]
pub extern "C" fn walk(x: f32, y: f32, dx: f32, dy: f32, radius: f32) -> *const f32 {
    let end = WALLS.with(|w| {
        let walls = w.borrow();
        // In short steps, so a slow frame doesn't reach past a corner.
        let steps = ((dx.hypot(dy) / (radius * 0.5).max(0.1)).ceil()).clamp(1.0, 100.0);
        let mut at = [x, y];
        for _ in 0..steps as usize {
            at = step(&walls, at, [dx / steps, dy / steps], radius);
        }
        at
    });
    PLACE.with(|p| {
        *p.borrow_mut() = end;
        p.as_ptr() as *const f32
    })
}

fn step(walls: &[Line], from: [f32; 2], by: [f32; 2], radius: f32) -> [f32; 2] {
    let mut at = [from[0] + by[0], from[1] + by[1]];
    if !(at[0].is_finite() && at[1].is_finite()) {
        return from;
    }
    // Pushed out of each wall it's too close to; a few times, as one can push it into another.
    for _ in 0..4 {
        let mut moved = false;
        for wall in walls {
            let near = nearest(at, wall);
            let (ox, oy) = (at[0] - near[0], at[1] - near[1]);
            let far = ox.hypot(oy);
            if far < radius && far > 1e-6 {
                at[0] += ox / far * (radius - far);
                at[1] += oy / far * (radius - far);
                moved = true;
            }
        }
        if !moved {
            break;
        }
    }
    if walls.iter().any(|wall| crosses(from, at, wall)) {
        return from;
    }
    at
}

fn nearest(p: [f32; 2], w: &Line) -> [f32; 2] {
    let (dx, dy) = (w[2] - w[0], w[3] - w[1]);
    let len = dx * dx + dy * dy;
    let t = if len > 0.0 { (((p[0] - w[0]) * dx + (p[1] - w[1]) * dy) / len).clamp(0.0, 1.0) } else { 0.0 };
    [w[0] + dx * t, w[1] + dy * t]
}

/// Touching counts, as in the shared rules.
fn crosses(a: [f32; 2], b: [f32; 2], w: &Line) -> bool {
    if a == b {
        return false;
    }
    let side = |p: [f32; 2], q: [f32; 2], r: [f32; 2]| (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    let (c, d) = ([w[0], w[1]], [w[2], w[3]]);
    side(a, b, c) * side(a, b, d) <= 0.0 && side(c, d, a) * side(c, d, b) <= 0.0 && !(side(c, d, a) == 0.0 && side(c, d, b) == 0.0)
}
