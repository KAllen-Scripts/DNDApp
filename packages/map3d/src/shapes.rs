//! Builds the 3D shapes of a map (walls with their openings, raised ground, roofs, stairs) as triangles.
//! Everything is in feet: x is the map's x, z the map's y (down the picture), y is up.

use crate::Reader;
use std::cell::RefCell;

type Point = [f32; 2];

/// Triangles that share a material.
#[derive(Default)]
struct Mesh {
    position: Vec<f32>,
    normal: Vec<f32>,
    uv: Vec<f32>,
    index: Vec<u32>,
}

// The materials, in order (module.js GROUPS lists the same ones).
const GROUND: usize = 0;
const WALL: usize = 1; // + the wall's style, 0 to 7
const SIDE: usize = 9; // the sides of raised and sunken ground
const ROOF: usize = 10; // + the roof's material, 0 to 4
const CEILING: usize = 15;
const DECK: usize = 16; // bridges
const STAIRS: usize = 17;
const TOP: usize = 18; // raised and sunken ground
const GROUPS: usize = 19;

const WALL_THICK: f32 = 1.0;
const LOW_WALL: f32 = 3.0; // a low wall or fence, and a window's sill
const DOOR_TOP: f32 = 7.0; // also the top of a window
const ARCH_TOP: f32 = 8.0;
const DECK_THICK: f32 = 1.0;
const ROOF_THICK: f32 = 0.5;
const STEP: f32 = 0.75;
const STAIR_WIDTH: f32 = 4.0;
const FLAT_ROOF: usize = 4; // stone roofs are flat (a tower's top); the others are pitched
const TILE: f32 = 6.0; // a texture repeats every so many feet

thread_local! {
    static MESHES: RefCell<Vec<Mesh>> = const { RefCell::new(Vec::new()) };
}

/// Build a map's shapes; read them with mesh_count() and mesh_data(). Returns how many materials there are.
///
/// Input, in feet: the map's width and height, its ceiling (0: open sky), then five lists, each a count and its items:
///   walls: x1, z1, x2, z2, kind, style, bottom, top
///     kind 0 wall, 1 low wall, 2 window, 3 archway, 4 one-way (only its blind side shows), 5 the wall over a door
///   ground: height, bridge (1 or 0), point count, points
///   sides (where the ground drops): x1, z1, x2, z2, bottom, top; each faces right of the way from 1 to 2 on the map
///   roofs: height, material, point count, points
///   climbs: kind (0 stairs, 1 ladder), bottom x, z and height, top x, z and height
///
/// # Safety
/// `ptr` must point at `len` f32s (alloc_input).
#[no_mangle]
pub unsafe extern "C" fn build_shapes(ptr: *const f32, len: usize) -> usize {
    let meshes = build(std::slice::from_raw_parts(ptr, len));
    MESHES.with(|m| *m.borrow_mut() = meshes);
    GROUPS
}

/// How many numbers a material has of `what`: 0 positions, 1 normals, 2 texture coordinates, 3 indices.
#[no_mangle]
pub extern "C" fn mesh_count(group: usize, what: u32) -> usize {
    MESHES.with(|m| {
        m.borrow().get(group).map_or(0, |m| match what {
            0 => m.position.len(),
            1 => m.normal.len(),
            2 => m.uv.len(),
            _ => m.index.len(),
        })
    })
}

/// Where they are (f32s; indices are u32s). They stay there until the next build_shapes().
#[no_mangle]
pub extern "C" fn mesh_data(group: usize, what: u32) -> *const u8 {
    MESHES.with(|m| {
        m.borrow().get(group).map_or(std::ptr::null(), |m| match what {
            0 => m.position.as_ptr() as *const u8,
            1 => m.normal.as_ptr() as *const u8,
            2 => m.uv.as_ptr() as *const u8,
            _ => m.index.as_ptr() as *const u8,
        })
    })
}

fn build(data: &[f32]) -> Vec<Mesh> {
    let mut input = Reader { data, at: 0 };
    let mut meshes: Vec<Mesh> = (0..GROUPS).map(|_| Mesh::default()).collect();
    let map = [input.number().max(0.01), input.number().max(0.01)];
    let ceiling = input.number();
    let whole = [[0.0, 0.0], [map[0], 0.0], map, [0.0, map[1]]];
    meshes[GROUND].flat(&whole, 0.0, true, map);
    if ceiling > 0.0 {
        meshes[CEILING].flat(&whole, ceiling, false, [TILE, TILE]);
    }

    for _ in 0..input.count() {
        let (a, b) = (input.point(), input.point());
        let kind = input.number() as i32;
        let style = (input.number().max(0.0) as usize).min(SIDE - WALL - 1);
        let (bottom, top) = (input.number(), input.number());
        let wall = &mut meshes[WALL + style];
        match kind {
            1 => wall.standing(a, b, WALL_THICK * 0.6, bottom, top.min(bottom + LOW_WALL)),
            2 => {
                wall.standing(a, b, WALL_THICK, bottom, top.min(bottom + LOW_WALL));
                wall.standing(a, b, WALL_THICK, bottom + DOOR_TOP, top);
            }
            3 => wall.standing(a, b, WALL_THICK, bottom + ARCH_TOP, top),
            4 => wall.side(a, b, bottom, top),
            5 => wall.standing(a, b, WALL_THICK, bottom + DOOR_TOP, top),
            _ => wall.standing(a, b, WALL_THICK, bottom, top),
        }
    }

    for _ in 0..input.count() {
        let height = input.number();
        let bridge = input.number() > 0.5;
        let points = input.points(1.0, 1.0);
        if points.len() < 3 {
            continue;
        }
        if bridge {
            let deck = &mut meshes[DECK];
            deck.flat(&points, height, true, [TILE, TILE]);
            deck.flat(&points, height - DECK_THICK, false, [TILE, TILE]);
            deck.rim(&points, height - DECK_THICK, height);
        } else {
            meshes[TOP].flat(&points, height, true, map);
        }
    }

    for _ in 0..input.count() {
        let (a, b) = (input.point(), input.point());
        let (bottom, top) = (input.number(), input.number());
        meshes[SIDE].side(a, b, bottom, top);
    }

    for _ in 0..input.count() {
        let height = input.number();
        let material = (input.number().max(0.0) as usize).min(CEILING - ROOF - 1);
        let points = input.points(1.0, 1.0);
        if points.len() < 3 {
            continue;
        }
        let roof = &mut meshes[ROOF + material];
        roof.flat(&points, height, false, [TILE, TILE]); // seen from inside
        roof.rim(&points, height, height + ROOF_THICK);
        if points.len() == 4 && material != FLAT_ROOF {
            roof.gable(&points, height + ROOF_THICK);
        } else {
            roof.flat(&points, height + ROOF_THICK, true, [TILE, TILE]);
        }
    }

    for _ in 0..input.count() {
        let ladder = input.number() > 0.5;
        let (a, low) = (input.point(), input.number());
        let (b, high) = (input.point(), input.number());
        // From the bottom to the top, whichever way it was drawn.
        let (a, low, b, high) = if low <= high { (a, low, b, high) } else { (b, high, a, low) };
        if !(high - low > 0.1) {
            continue;
        }
        if ladder {
            meshes[STAIRS].ladder(a, b, low, high);
        } else {
            meshes[STAIRS].stairs(a, b, low, high);
        }
    }
    meshes
}

/// From a to b: the way there (one foot long) and how far it is.
fn way(a: Point, b: Point) -> (Point, f32) {
    let (dx, dz) = (b[0] - a[0], b[1] - a[1]);
    let length = dx.hypot(dz);
    if length > 1e-4 {
        ([dx / length, dz / length], length)
    } else {
        ([1.0, 0.0], 0.0)
    }
}

/// Twice a polygon's area; more than 0 when its points go clockwise on the map.
fn area(p: &[Point]) -> f32 {
    p.iter().enumerate().map(|(i, a)| (a, p[(i + 1) % p.len()])).map(|(a, b)| a[0] * b[1] - b[0] * a[1]).sum()
}

fn turn(a: Point, b: Point, c: Point) -> f32 {
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

/// A simple polygon as triangles (three of its corners each), by cutting off one ear at a time.
fn triangles(p: &[Point]) -> Vec<[usize; 3]> {
    let clockwise = area(p) > 0.0;
    let mut left: Vec<usize> = (0..p.len()).collect();
    let mut out = Vec::new();
    while left.len() > 3 {
        let n = left.len();
        let ear = (0..n).find(|&i| {
            let (a, b, c) = (left[(i + n - 1) % n], left[i], left[(i + 1) % n]);
            let t = turn(p[a], p[b], p[c]);
            let inside = |q: Point| {
                let (u, v, w) = (turn(p[a], p[b], q), turn(p[b], p[c], q), turn(p[c], p[a], q));
                (u >= 0.0 && v >= 0.0 && w >= 0.0) || (u <= 0.0 && v <= 0.0 && w <= 0.0)
            };
            t.abs() > 1e-6 && (t > 0.0) == clockwise && !left.iter().any(|&j| j != a && j != b && j != c && inside(p[j]))
        });
        // No ear: a flat corner is dropped, and a polygon that crosses itself is given up on.
        let Some(i) = ear.or_else(|| (0..n).find(|&i| turn(p[left[(i + n - 1) % n]], p[left[i]], p[left[(i + 1) % n]]).abs() <= 1e-6)) else {
            return out;
        };
        if ear.is_some() {
            out.push([left[(i + n - 1) % n], left[i], left[(i + 1) % n]]);
        }
        left.remove(i);
    }
    out.push([left[0], left[1], left[2]]);
    out
}

impl Reader<'_> {
    fn point(&mut self) -> Point {
        [self.number(), self.number()]
    }
}

impl Mesh {
    /// Four corners, anticlockwise seen from the front.
    fn quad(&mut self, corners: [[f32; 3]; 4], normal: [f32; 3], uv: [[f32; 2]; 4]) {
        let first = (self.position.len() / 3) as u32;
        for i in 0..4 {
            self.position.extend(corners[i]);
            self.normal.extend(normal);
            self.uv.extend(uv[i]);
        }
        self.index.extend([0, 1, 2, 0, 2, 3].map(|i| first + i));
    }

    /// An upright face from a to b that shows to the right of the way from a to b on the map.
    /// The texture is laid along the line it's on, so pieces of one wall carry on from each other.
    fn side(&mut self, a: Point, b: Point, bottom: f32, top: f32) {
        let (d, length) = way(a, b);
        if length == 0.0 || !(top > bottom) {
            return;
        }
        let u = (a[0] * d[0] + a[1] * d[1]) / TILE;
        let (u1, v0, v1) = (u + length / TILE, bottom / TILE, top / TILE);
        self.quad(
            [[a[0], bottom, a[1]], [b[0], bottom, b[1]], [b[0], top, b[1]], [a[0], top, a[1]]],
            [-d[1], 0.0, d[0]],
            [[u, v0], [u1, v0], [u1, v1], [u, v1]],
        );
    }

    /// A slab standing on the line from a to b, reaching half its thickness past each end so corners close.
    fn standing(&mut self, a: Point, b: Point, thick: f32, bottom: f32, top: f32) {
        let (d, length) = way(a, b);
        if length == 0.0 || !(top > bottom) {
            return;
        }
        let h = thick / 2.0;
        let at = |p: Point, along: f32, across: f32| [p[0] + d[0] * along - d[1] * across, p[1] + d[1] * along + d[0] * across];
        // Clockwise on the map.
        let corners = [at(a, -h, -h), at(b, h, -h), at(b, h, h), at(a, -h, h)];
        self.rim(&corners, bottom, top);
        self.flat(&corners, top, true, [TILE, TILE]);
        if bottom > 0.0 {
            self.flat(&corners, bottom, false, [TILE, TILE]); // under a lintel
        }
    }

    /// The outsides of a polygon's edges.
    fn rim(&mut self, p: &[Point], bottom: f32, top: f32) {
        let clockwise = area(p) > 0.0;
        for (i, &a) in p.iter().enumerate() {
            let b = p[(i + 1) % p.len()];
            if clockwise {
                self.side(b, a, bottom, top);
            } else {
                self.side(a, b, bottom, top);
            }
        }
    }

    /// A flat polygon facing up or down. `tile`: how many feet the texture covers each way.
    fn flat(&mut self, p: &[Point], height: f32, up: bool, tile: Point) {
        let first = (self.position.len() / 3) as u32;
        for q in p {
            self.position.extend([q[0], height, q[1]]);
            self.normal.extend([0.0, if up { 1.0 } else { -1.0 }, 0.0]);
            self.uv.extend([q[0] / tile[0], q[1] / tile[1]]);
        }
        let clockwise = area(p) > 0.0;
        for [a, b, c] in triangles(p) {
            let (b, c) = if clockwise == up { (c, b) } else { (b, c) };
            self.index.extend([a, b, c].map(|i| first + i as u32));
        }
    }

    /// A pitched roof over four corners: two slopes up to a ridge along the longer way, and a wall under each end.
    fn gable(&mut self, p: &[Point], eaves: f32) {
        // Clockwise, starting with a long side.
        let mut c = [p[0], p[1], p[2], p[3]];
        if area(&c) < 0.0 {
            c.reverse();
        }
        if way(c[0], c[1]).1 < way(c[1], c[2]).1 {
            c.rotate_left(1);
        }
        let middle = |a: Point, b: Point| [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0];
        let half = way(c[1], c[2]).1 / 2.0;
        let rise = half * 0.9;
        let (start, end) = (middle(c[3], c[0]), middle(c[1], c[2]));
        let up = |q: Point, y: f32| [q[0], y, q[1]];
        for (a, b, ridge_a, ridge_b) in [(c[0], c[1], start, end), (c[2], c[3], end, start)] {
            let (d, length) = way(a, b);
            let slope = half.hypot(rise).max(1e-4);
            let (u, v) = (length / TILE, slope / TILE);
            self.quad(
                [up(b, eaves), up(a, eaves), up(ridge_a, eaves + rise), up(ridge_b, eaves + rise)],
                [d[1] * rise / slope, half / slope, -d[0] * rise / slope],
                [[u, 0.0], [0.0, 0.0], [0.0, v], [u, v]],
            );
        }
        for (a, b, ridge) in [(c[1], c[2], end), (c[3], c[0], start)] {
            let (d, length) = way(a, b);
            let first = (self.position.len() / 3) as u32;
            for (q, y, u) in [(b, eaves, length), (a, eaves, 0.0), (ridge, eaves + rise, length / 2.0)] {
                self.position.extend(up(q, y));
                self.normal.extend([d[1], 0.0, -d[0]]);
                self.uv.extend([u / TILE, (y - eaves) / TILE]);
            }
            self.index.extend([first, first + 1, first + 2]);
        }
    }

    /// Solid steps from a up to b.
    fn stairs(&mut self, a: Point, b: Point, low: f32, high: f32) {
        let (d, length) = way(a, b);
        let steps = ((high - low) / STEP).ceil().clamp(1.0, 80.0);
        let deep = length.max(0.5) / steps;
        for i in 0..steps as usize {
            let along = (i as f32 + 0.5) * deep;
            let middle = [a[0] + d[0] * along, a[1] + d[1] * along];
            let half = STAIR_WIDTH / 2.0 - deep / 2.0; // standing() reaches half a step past each end
            let across = |s: f32| [middle[0] - d[1] * half * s, middle[1] + d[0] * half * s];
            self.standing(across(-1.0), across(1.0), deep, low, low + (high - low) * (i + 1) as f32 / steps);
        }
    }

    /// Two rails and rungs against the upper end.
    fn ladder(&mut self, a: Point, b: Point, low: f32, high: f32) {
        let (d, _) = way(a, b);
        let across = |s: f32| [b[0] - d[1] * s, b[1] + d[0] * s];
        for s in [-0.8, 0.8] {
            self.standing(across(s - 0.02), across(s + 0.02), 0.2, low, high + 2.0);
        }
        for i in 1..=((high - low) as usize).min(200) {
            let y = low + i as f32;
            self.standing(across(-0.7), across(0.7), 0.12, y - 0.12, y);
        }
    }
}
