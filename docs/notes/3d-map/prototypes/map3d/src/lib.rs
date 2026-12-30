//! map3d prototype: turns a 2D map (walls, doors, raised areas, roofs, props) into
//! 3D triangles, rasterises a fog mask into a texture, and slides a camera along walls.
//! Plain C ABI (no wasm-bindgen): the JS side copies a Float32Array in and reads
//! the output arrays straight out of the module's memory.
//!
//! World units are feet: x = map x, z = map y (down the picture), y = up.

use std::cell::RefCell;

// ---------- memory shared with JS ----------

#[no_mangle]
pub extern "C" fn alloc(bytes: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(bytes);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

#[no_mangle]
pub unsafe extern "C" fn dealloc(p: *mut u8, bytes: usize) {
    drop(Vec::from_raw_parts(p, 0, bytes));
}

#[derive(Default, Clone)]
struct Mesh {
    pos: Vec<f32>,
    nor: Vec<f32>,
    uv: Vec<f32>,
    idx: Vec<u32>,
}

const GROUPS: usize = 24;

#[derive(Default)]
struct Out {
    meshes: Vec<Mesh>,
    /// props: [kind, x, z, w, d, h, rot, base] per instance
    props: Vec<f32>,
    /// doors: [hinge_x, hinge_z, len, angle, top, bottom, open, style] per door
    doors: Vec<f32>,
    fog: Vec<u8>,
    fog_w: usize,
    fog_h: usize,
}

thread_local! {
    static OUT: RefCell<Out> = RefCell::new(Out::default());
    static WALLS: RefCell<Vec<[f32; 4]>> = RefCell::new(Vec::new());
}

// Material groups (what texture a triangle uses).
const M_GROUND: usize = 0; // the map picture, draped in map space
const M_WALL: usize = 1; // + style 0..7
const M_SIDE: usize = 9; // sides of raised areas
const M_ROOF: usize = 10; // + material 0..4
const M_WATER: usize = 15;
const M_DOOR: usize = 16;
const M_CEILING: usize = 17;
const M_DECK: usize = 18;
const M_STAIRS: usize = 19;
const M_TOP: usize = 20; // tops of raised areas (picture, draped)

// ---------- small geometry helpers ----------

fn push_quad(m: &mut Mesh, p: [[f32; 3]; 4], n: [f32; 3], uv: [[f32; 2]; 4]) {
    let base = (m.pos.len() / 3) as u32;
    for i in 0..4 {
        m.pos.extend_from_slice(&p[i]);
        m.nor.extend_from_slice(&n);
        m.uv.extend_from_slice(&uv[i]);
    }
    m.idx.extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
}

/// A box standing along the segment (x1,z1)-(x2,z2), `t` thick, from y0 to y1.
/// Texture coordinates in feet / tile so neighbouring pieces line up.
fn wall_box(m: &mut Mesh, x1: f32, z1: f32, x2: f32, z2: f32, y0: f32, y1: f32, t: f32, tile: f32, ends: bool) {
    let dx = x2 - x1;
    let dz = z2 - z1;
    let len = (dx * dx + dz * dz).sqrt();
    if len < 1e-4 || y1 <= y0 {
        return;
    }
    let (ux, uz) = (dx / len, dz / len);
    // Normal to the left and right, and run a little past each end so corners close.
    let (nx, nz) = (-uz * t / 2.0, ux * t / 2.0);
    let ext = t / 2.0;
    let (ax, az) = (x1 - ux * ext, z1 - uz * ext);
    let (bx, bz) = (x2 + ux * ext, z2 + uz * ext);
    let l = len + 2.0 * ext;
    let (u0, u1) = (0.0, l / tile);
    let (v0, v1) = (y0 / tile, y1 / tile);
    // left face
    push_quad(m, [[ax + nx, y0, az + nz], [bx + nx, y0, bz + nz], [bx + nx, y1, bz + nz], [ax + nx, y1, az + nz]], [-uz, 0.0, ux], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
    // right face
    push_quad(m, [[bx - nx, y0, bz - nz], [ax - nx, y0, az - nz], [ax - nx, y1, az - nz], [bx - nx, y1, bz - nz]], [uz, 0.0, -ux], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
    // top
    push_quad(m, [[ax + nx, y1, az + nz], [bx + nx, y1, bz + nz], [bx - nx, y1, bz - nz], [ax - nx, y1, az - nz]], [0.0, 1.0, 0.0], [[u0, 0.0], [u1, 0.0], [u1, t / tile], [u0, t / tile]]);
    if ends {
        let tv = t / tile;
        push_quad(m, [[ax - nx, y0, az - nz], [ax + nx, y0, az + nz], [ax + nx, y1, az + nz], [ax - nx, y1, az - nz]], [-ux, 0.0, -uz], [[0.0, v0], [tv, v0], [tv, v1], [0.0, v1]]);
        push_quad(m, [[bx + nx, y0, bz + nz], [bx - nx, y0, bz - nz], [bx - nx, y1, bz - nz], [bx + nx, y1, bz + nz]], [ux, 0.0, uz], [[0.0, v0], [tv, v0], [tv, v1], [0.0, v1]]);
    }
}

fn area2(p: &[[f32; 2]]) -> f32 {
    let mut s = 0.0;
    for i in 0..p.len() {
        let a = p[i];
        let b = p[(i + 1) % p.len()];
        s += a[0] * b[1] - b[0] * a[1];
    }
    s
}

fn in_tri(p: [f32; 2], a: [f32; 2], b: [f32; 2], c: [f32; 2]) -> bool {
    let c1 = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    let c2 = (c[0] - b[0]) * (p[1] - b[1]) - (c[1] - b[1]) * (p[0] - b[0]);
    let c3 = (a[0] - c[0]) * (p[1] - c[1]) - (a[1] - c[1]) * (p[0] - c[0]);
    (c1 >= 0.0 && c2 >= 0.0 && c3 >= 0.0) || (c1 <= 0.0 && c2 <= 0.0 && c3 <= 0.0)
}

/// Ear clipping: triangles (indices into `p`) of a simple polygon (any winding).
fn triangulate(p: &[[f32; 2]]) -> Vec<[usize; 3]> {
    let n = p.len();
    let mut out = Vec::new();
    if n < 3 {
        return out;
    }
    let ccw = area2(p) > 0.0;
    let mut v: Vec<usize> = (0..n).collect();
    let mut guard = 0;
    while v.len() > 3 && guard < 10 * n {
        guard += 1;
        let m = v.len();
        let mut clipped = false;
        for i in 0..m {
            let (ia, ib, ic) = (v[(i + m - 1) % m], v[i], v[(i + 1) % m]);
            let (a, b, c) = (p[ia], p[ib], p[ic]);
            let cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
            if (cr > 0.0) != ccw || cr.abs() < 1e-9 {
                continue; // reflex or flat corner
            }
            if v.iter().any(|&j| j != ia && j != ib && j != ic && in_tri(p[j], a, b, c)) {
                continue;
            }
            out.push([ia, ib, ic]);
            v.remove(i);
            clipped = true;
            break;
        }
        if !clipped {
            break; // not simple: give up on the rest
        }
    }
    if v.len() == 3 {
        out.push([v[0], v[1], v[2]]);
    }
    out
}

/// A flat polygon at height y facing up (or down), texture in map space (picture UVs).
fn flat_poly(m: &mut Mesh, p: &[[f32; 2]], y: f32, up: bool, map_w: f32, map_h: f32) {
    let base = (m.pos.len() / 3) as u32;
    for q in p {
        m.pos.extend_from_slice(&[q[0], y, q[1]]);
        m.nor.extend_from_slice(&[0.0, if up { 1.0 } else { -1.0 }, 0.0]);
        m.uv.extend_from_slice(&[q[0] / map_w, q[1] / map_h]);
    }
    let ccw = area2(p) > 0.0;
    for t in triangulate(p) {
        // Facing up in a y-up world with z down the picture: clockwise in (x, z) seen from above.
        let flip = ccw == up;
        if flip {
            m.idx.extend_from_slice(&[base + t[0] as u32, base + t[2] as u32, base + t[1] as u32]);
        } else {
            m.idx.extend_from_slice(&[base + t[0] as u32, base + t[1] as u32, base + t[2] as u32]);
        }
    }
}

/// The sides of a polygon from y0 up to y1 (outward faces).
fn poly_sides(m: &mut Mesh, p: &[[f32; 2]], y0: f32, y1: f32, tile: f32, inward: bool) {
    let ccw = area2(p) > 0.0;
    let n = p.len();
    let mut run = 0.0;
    for i in 0..n {
        let (a, b) = (p[i], p[(i + 1) % n]);
        let (dx, dz) = (b[0] - a[0], b[1] - a[1]);
        let len = (dx * dx + dz * dz).sqrt();
        if len < 1e-4 {
            continue;
        }
        // Outward normal of an edge of a polygon wound `ccw` in (x, z).
        let (mut nx, mut nz) = if ccw { (dz / len, -dx / len) } else { (-dz / len, dx / len) };
        if inward {
            nx = -nx;
            nz = -nz;
        }
        let (u0, u1) = (run / tile, (run + len) / tile);
        run += len;
        let (v0, v1) = (y0 / tile, y1 / tile);
        let quad = [[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]];
        // Wind so the face points along (nx, nz).
        let e = [b[0] - a[0], 0.0, b[1] - a[1]];
        let up = [0.0, 1.0, 0.0];
        let face = [e[1] * up[2] - e[2] * up[1], e[2] * up[0] - e[0] * up[2], e[0] * up[1] - e[1] * up[0]];
        if face[0] * nx + face[2] * nz > 0.0 {
            push_quad(m, quad, [nx, 0.0, nz], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
        } else {
            push_quad(m, [quad[1], quad[0], quad[3], quad[2]], [nx, 0.0, nz], [[u1, v0], [u0, v0], [u0, v1], [u1, v1]]);
        }
    }
}

// ---------- reading the input ----------

struct Reader<'a> {
    d: &'a [f32],
    i: usize,
}
impl<'a> Reader<'a> {
    fn f(&mut self) -> f32 {
        let v = self.d.get(self.i).copied().unwrap_or(0.0);
        self.i += 1;
        v
    }
    fn n(&mut self) -> usize {
        self.f().max(0.0) as usize
    }
    fn pts(&mut self, n: usize, k: f32) -> Vec<[f32; 2]> {
        (0..n).map(|_| [self.f() * k, self.f() * k]).collect()
    }
}

/// Build the scene. Input (f32s, map pixels unless said):
///   header: px_per_ft, map_w, map_h, ceiling_ft (-1: open sky)
///   walls: n, then n × [x1, y1, x2, y2, kind (0 wall, 1 low, 2 window, 3 arch), style, bottom_ft, top_ft]
///   doors: n, then n × [x1, y1, x2, y2, open, locked, bottom_ft, top_ft]
///   raised: n, then n × [count, height_ft, bridge, ground_ft, then count × (x, y)]
///   roofs: n, then n × [count, height_ft, material, then count × (x, y)]
///   climbs: n, then n × [kind (0 stairs, 1 ladder), x1, y1, z1_ft, x2, y2, z2_ft]
///   props: n, then n × [kind, x, y, w_px, h_px, rot_deg, base_ft, height_ft]
/// Returns the number of material groups.
#[no_mangle]
pub unsafe extern "C" fn build(ptr: *const f32, len: usize) -> u32 {
    let d = std::slice::from_raw_parts(ptr, len);
    let mut r = Reader { d, i: 0 };
    let k = 1.0 / r.f().max(0.0001); // px -> ft
    let map_w = r.f() * k;
    let map_h = r.f() * k;
    let ceiling = r.f();
    let mut meshes = vec![Mesh::default(); GROUPS];
    let t = 1.0; // wall thickness, ft
    let tile = 6.0; // wall texture repeat, ft
    let mut segs: Vec<[f32; 4]> = Vec::new();

    // Ground: one big quad over the map (the picture), facing up.
    flat_poly(&mut meshes[M_GROUND], &[[0.0, 0.0], [map_w, 0.0], [map_w, map_h], [0.0, map_h]], 0.0, true, map_w, map_h);

    let nw = r.n();
    for _ in 0..nw {
        let (x1, z1, x2, z2) = (r.f() * k, r.f() * k, r.f() * k, r.f() * k);
        let kind = r.f() as i32;
        let style = (r.f() as usize).min(7);
        let (bottom, top) = (r.f(), r.f());
        let m = &mut meshes[M_WALL + style];
        match kind {
            1 => wall_box(m, x1, z1, x2, z2, bottom, bottom + 3.0, t * 0.6, tile, true), // low wall, fence
            2 => {
                // window: a sill and a lintel, open between 3 and 7 ft
                wall_box(m, x1, z1, x2, z2, bottom, bottom + 3.0, t, tile, true);
                wall_box(m, x1, z1, x2, z2, bottom + 7.0, top, t, tile, true);
            }
            3 => wall_box(m, x1, z1, x2, z2, bottom + 8.0, top, t, tile, true), // archway: a lintel
            _ => wall_box(m, x1, z1, x2, z2, bottom, top, t, tile, true),
        }
        if kind != 3 && kind != 2 {
            segs.push([x1, z1, x2, z2]);
        }
        if kind == 2 {
            segs.push([x1, z1, x2, z2]); // windows still block movement
        }
    }

    let nd = r.n();
    let mut doors = Vec::new();
    for _ in 0..nd {
        let (x1, z1, x2, z2) = (r.f() * k, r.f() * k, r.f() * k, r.f() * k);
        let open = r.f();
        let _locked = r.f();
        let (bottom, top) = (r.f(), r.f());
        // The lintel above the door, and the door leaf (drawn by JS from this, so it can swing).
        wall_box(&mut meshes[M_WALL], x1, z1, x2, z2, bottom + 7.0, top, t, tile, true);
        let len = ((x2 - x1).powi(2) + (z2 - z1).powi(2)).sqrt();
        let angle = (z2 - z1).atan2(x2 - x1);
        doors.extend_from_slice(&[x1, z1, len, angle, bottom + 7.0, bottom, open, 0.0]);
        // The leaf: shut along the doorway, or open, swung 90 degrees from its first end.
        if open < 0.5 {
            wall_box(&mut meshes[M_DOOR], x1, z1, x2, z2, bottom, bottom + 7.0, 0.25, 4.0, true);
        } else {
            let (ex, ez) = (x1 - (z2 - z1), z1 + (x2 - x1));
            wall_box(&mut meshes[M_DOOR], x1, z1, ex, ez, bottom, bottom + 7.0, 0.25, 4.0, true);
        }
        if open < 0.5 {
            segs.push([x1, z1, x2, z2]);
        }
    }

    let nr = r.n();
    for _ in 0..nr {
        let count = r.n();
        let h = r.f();
        let bridge = r.f() > 0.5;
        let ground = r.f();
        let p = r.pts(count, k);
        if p.len() < 3 {
            continue;
        }
        if bridge {
            flat_poly(&mut meshes[M_DECK], &p, h, true, map_w, map_h);
            flat_poly(&mut meshes[M_DECK], &p, h - 1.0, false, map_w, map_h);
            poly_sides(&mut meshes[M_DECK], &p, h - 1.0, h, 4.0, false);
        } else if h >= ground {
            flat_poly(&mut meshes[M_TOP], &p, h, true, map_w, map_h);
            poly_sides(&mut meshes[M_SIDE], &p, ground, h, tile, false);
        } else {
            // A pit: its floor down at h and its sides facing in (the ground over it is cut away by a mask).
            flat_poly(&mut meshes[M_TOP], &p, h, true, map_w, map_h);
            poly_sides(&mut meshes[M_SIDE], &p, h, ground, tile, true);
        }
    }

    let nf = r.n();
    for _ in 0..nf {
        let count = r.n();
        let h = r.f();
        let mat = (r.f() as usize).min(4);
        let p = r.pts(count, k);
        if p.len() < 3 {
            continue;
        }
        let m = &mut meshes[M_ROOF + mat];
        // A slab a foot thick: underside (the ceiling inside), top, edges. Rectangles get a gable.
        flat_poly(m, &p, h, false, map_w, map_h);
        if p.len() == 4 {
            gable(m, &p, h + 1.0);
        } else {
            flat_poly(m, &p, h + 1.0, true, map_w, map_h);
        }
        poly_sides(m, &p, h, h + 1.0, 4.0, false);
    }

    if ceiling > 0.0 {
        flat_poly(&mut meshes[M_CEILING], &[[0.0, 0.0], [map_w, 0.0], [map_w, map_h], [0.0, map_h]], ceiling, false, map_w, map_h);
    }

    let nc = r.n();
    for _ in 0..nc {
        let kind = r.f() as i32;
        let (x1, z1, y1) = (r.f() * k, r.f() * k, r.f());
        let (x2, z2, y2) = (r.f() * k, r.f() * k, r.f());
        if kind == 0 {
            stairs(&mut meshes[M_STAIRS], x1, z1, y1, x2, z2, y2);
        } else {
            // a ladder: two rails and rungs
            let (dx, dz) = (x2 - x1, z2 - z1);
            let len = (dx * dx + dz * dz).sqrt().max(0.01);
            let (px, pz) = (-dz / len * 0.8, dx / len * 0.8);
            let (lo, hi) = (y1.min(y2), y1.max(y2));
            let (tx, tz) = if y2 > y1 { (x2, z2) } else { (x1, z1) };
            for s in [-1.0f32, 1.0] {
                wall_box(&mut meshes[M_STAIRS], tx + px * s, tz + pz * s, tx + px * s + 0.15, tz + pz * s + 0.15, lo, hi, 0.15, 2.0, true);
            }
            let mut y = lo + 1.0;
            while y < hi {
                wall_box(&mut meshes[M_STAIRS], tx - px, tz - pz, tx + px, tz + pz, y, y + 0.12, 0.12, 2.0, false);
                y += 1.0;
            }
        }
    }

    let np = r.n();
    let mut props = Vec::with_capacity(np * 8);
    for _ in 0..np {
        let kind = r.f();
        let (x, z) = (r.f() * k, r.f() * k);
        let (w, dd) = (r.f() * k, r.f() * k);
        let rot = r.f();
        let base = r.f();
        let h = r.f();
        props.extend_from_slice(&[kind, x, z, w, dd, h, rot, base]);
    }

    OUT.with(|o| {
        let mut o = o.borrow_mut();
        o.meshes = meshes;
        o.props = props;
        o.doors = doors;
    });
    WALLS.with(|w| *w.borrow_mut() = segs);
    GROUPS as u32
}

/// A gable roof over a four-cornered roof: the ridge along the longer side.
fn gable(m: &mut Mesh, p: &[[f32; 2]], y: f32) {
    let e01 = ((p[1][0] - p[0][0]).powi(2) + (p[1][1] - p[0][1]).powi(2)).sqrt();
    let e12 = ((p[2][0] - p[1][0]).powi(2) + (p[2][1] - p[1][1]).powi(2)).sqrt();
    // Corners a, b, c, d with a-b the long side.
    let (a, b, c, dd) = if e01 >= e12 { (p[0], p[1], p[2], p[3]) } else { (p[1], p[2], p[3], p[0]) };
    let short = if e01 >= e12 { e12 } else { e01 };
    let rise = short * 0.45;
    let mid = |u: [f32; 2], v: [f32; 2]| [(u[0] + v[0]) / 2.0, (u[1] + v[1]) / 2.0];
    let r1 = mid(a, dd);
    let r2 = mid(b, c);
    let ridge_y = y + rise;
    let tile = 5.0;
    for (s1, s2) in [(a, b), (c, dd)] {
        let (q1, q2) = if s1 == a { (r2, r1) } else { (r1, r2) };
        let pts = [[s1[0], y, s1[1]], [s2[0], y, s2[1]], [q1[0], ridge_y, q1[1]], [q2[0], ridge_y, q2[1]]];
        let u = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]];
        let v = [pts[3][0] - pts[0][0], pts[3][1] - pts[0][1], pts[3][2] - pts[0][2]];
        let mut n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-6);
        n = [n[0] / l, n[1] / l, n[2] / l];
        let len = (u[0] * u[0] + u[2] * u[2]).sqrt();
        let up = (short / 2.0).hypot(rise);
        if n[1] >= 0.0 {
            push_quad(m, pts, n, [[0.0, 0.0], [len / tile, 0.0], [len / tile, up / tile], [0.0, up / tile]]);
        } else {
            push_quad(m, [pts[1], pts[0], pts[3], pts[2]], [-n[0], -n[1], -n[2]], [[len / tile, 0.0], [0.0, 0.0], [0.0, up / tile], [len / tile, up / tile]]);
        }
    }
}

/// Steps from (x1, z1) at y1 to (x2, z2) at y2, 4 ft wide, about 0.75 ft each.
fn stairs(m: &mut Mesh, x1: f32, z1: f32, y1: f32, x2: f32, z2: f32, y2: f32) {
    let (lo, hi, sx, sz, ex, ez) = if y1 <= y2 { (y1, y2, x1, z1, x2, z2) } else { (y2, y1, x2, z2, x1, z1) };
    let steps = (((hi - lo) / 0.75).ceil() as usize).clamp(1, 80);
    let (dx, dz) = (ex - sx, ez - sz);
    let len = (dx * dx + dz * dz).sqrt().max(0.01);
    let (ux, uz) = (dx / len, dz / len);
    let (px, pz) = (-uz * 2.0, ux * 2.0);
    for i in 0..steps {
        let f0 = i as f32 / steps as f32;
        let f1 = (i + 1) as f32 / steps as f32;
        let y = lo + (hi - lo) * f1;
        let (cx0, cz0) = (sx + dx * f0, sz + dz * f0);
        let (cx1, cz1) = (sx + dx * f1, sz + dz * f1);
        // a step: a box across the stair, from lo to its height
        let (mx0, mz0, mx1, mz1) = (cx0, cz0, cx1, cz1);
        wall_box(m, mx0 + px, mz0 + pz, mx0 - px, mz0 - pz, lo, y, (mx1 - mx0).hypot(mz1 - mz0).max(0.05), 2.0, true);
    }
}

// ---------- reading the output ----------

#[no_mangle]
pub extern "C" fn group_count(g: usize, what: u32) -> u32 {
    OUT.with(|o| {
        let o = o.borrow();
        let m = match o.meshes.get(g) {
            Some(m) => m,
            None => return 0,
        };
        (match what {
            0 => m.pos.len(),
            1 => m.nor.len(),
            2 => m.uv.len(),
            _ => m.idx.len(),
        }) as u32
    })
}

#[no_mangle]
pub extern "C" fn group_ptr(g: usize, what: u32) -> *const u8 {
    OUT.with(|o| {
        let o = o.borrow();
        let m = match o.meshes.get(g) {
            Some(m) => m,
            None => return std::ptr::null(),
        };
        match what {
            0 => m.pos.as_ptr() as *const u8,
            1 => m.nor.as_ptr() as *const u8,
            2 => m.uv.as_ptr() as *const u8,
            _ => m.idx.as_ptr() as *const u8,
        }
    })
}

#[no_mangle]
pub extern "C" fn props_ptr() -> *const f32 {
    OUT.with(|o| o.borrow().props.as_ptr())
}
#[no_mangle]
pub extern "C" fn props_len() -> u32 {
    OUT.with(|o| o.borrow().props.len() as u32)
}
#[no_mangle]
pub extern "C" fn doors_ptr() -> *const f32 {
    OUT.with(|o| o.borrow().doors.as_ptr())
}
#[no_mangle]
pub extern "C" fn doors_len() -> u32 {
    OUT.with(|o| o.borrow().doors.len() as u32)
}

// ---------- the fog mask as a texture ----------

/// Rasterise fog shapes into a w × h texture (one byte per texel; starts hidden = 0, so a
/// failure to draw shows nothing rather than everything). Shapes, in map pixels, applied in order:
///   [type (0 rect, 1 polygon, 2 rings even-odd, 3 polygon clipped by a second polygon), value,
///    rect: x, y, w, h | polygon: count, points | rings: ring count, then each ring: count, points |
///    clipped: count, points, clip count, clip points]
/// `sx`, `sy`: texels per map pixel.
#[no_mangle]
pub unsafe extern "C" fn fog(ptr: *const f32, len: usize, w: usize, h: usize, sx: f32, sy: f32) -> *const u8 {
    let d = std::slice::from_raw_parts(ptr, len);
    let mut r = Reader { d, i: 0 };
    let mut tex = vec![0u8; w * h];
    let mut cover = vec![0u8; w * h];
    let mut clipm = vec![0u8; w * h];
    let n = r.n();
    for _ in 0..n {
        let kind = r.f() as i32;
        let value = r.f().clamp(0.0, 255.0) as u8;
        match kind {
            0 => {
                let (x, y, rw, rh) = (r.f() * sx, r.f() * sy, r.f() * sx, r.f() * sy);
                let x0 = (x.floor().max(0.0) as usize).min(w);
                let x1 = ((x + rw).ceil().max(0.0) as usize).min(w);
                let y0 = (y.floor().max(0.0) as usize).min(h);
                let y1 = ((y + rh).ceil().max(0.0) as usize).min(h);
                for row in y0..y1 {
                    tex[row * w + x0..row * w + x1].fill(value);
                }
            }
            1 | 3 => {
                let c = r.n();
                let p: Vec<[f32; 2]> = (0..c).map(|_| [r.f() * sx, r.f() * sy]).collect();
                // Only the rows and columns the shape covers are touched (a sight area is a small part of the map).
                let b = bounds(&[&p], w, h);
                clear(&mut cover, w, b);
                fill_rings(&mut cover, w, h, &[p]);
                if kind == 3 {
                    let c2 = r.n();
                    let q: Vec<[f32; 2]> = (0..c2).map(|_| [r.f() * sx, r.f() * sy]).collect();
                    clear(&mut clipm, w, b);
                    fill_rings(&mut clipm, w, h, &[q]);
                    for row in b.2..b.3 {
                        for i in row * w + b.0..row * w + b.1 {
                            cover[i] &= clipm[i];
                        }
                    }
                }
                apply(&mut tex, &cover, w, b, value);
            }
            2 => {
                let rings = r.n();
                let mut all = Vec::new();
                for _ in 0..rings {
                    let c = r.n();
                    all.push((0..c).map(|_| [r.f() * sx, r.f() * sy]).collect::<Vec<_>>());
                }
                let refs: Vec<&Vec<[f32; 2]>> = all.iter().collect();
                let b = bounds(&refs, w, h);
                clear(&mut cover, w, b);
                fill_rings(&mut cover, w, h, &all);
                apply(&mut tex, &cover, w, b, value);
            }
            _ => break,
        }
    }
    OUT.with(|o| {
        let mut o = o.borrow_mut();
        o.fog = tex;
        o.fog_w = w;
        o.fog_h = h;
        o.fog.as_ptr()
    })
}

/// The texel rectangle (columns c0..c1, rows r0..r1) that some rings cover, clamped to the texture.
fn bounds(rings: &[&Vec<[f32; 2]>], w: usize, h: usize) -> (usize, usize, usize, usize) {
    let (mut x0, mut x1, mut y0, mut y1) = (f32::MAX, f32::MIN, f32::MAX, f32::MIN);
    for ring in rings {
        for p in ring.iter() {
            x0 = x0.min(p[0]);
            x1 = x1.max(p[0]);
            y0 = y0.min(p[1]);
            y1 = y1.max(p[1]);
        }
    }
    if x0 > x1 {
        return (0, 0, 0, 0);
    }
    let c = |v: f32, m: usize| (v.max(0.0) as usize).min(m);
    (c(x0.floor(), w), c(x1.ceil() + 1.0, w), c(y0.floor(), h), c(y1.ceil() + 1.0, h))
}

fn clear(buf: &mut [u8], w: usize, b: (usize, usize, usize, usize)) {
    for row in b.2..b.3 {
        buf[row * w + b.0..row * w + b.1].fill(0);
    }
}

fn apply(tex: &mut [u8], cover: &[u8], w: usize, b: (usize, usize, usize, usize), value: u8) {
    for row in b.2..b.3 {
        for i in row * w + b.0..row * w + b.1 {
            if cover[i] != 0 {
                tex[i] = value;
            }
        }
    }
}

/// Scanline fill, even-odd over all rings, sampling each texel at its centre.
fn fill_rings(buf: &mut [u8], w: usize, h: usize, rings: &[Vec<[f32; 2]>]) {
    let mut ymin = f32::MAX;
    let mut ymax = f32::MIN;
    for ring in rings {
        for p in ring {
            ymin = ymin.min(p[1]);
            ymax = ymax.max(p[1]);
        }
    }
    if ymin > ymax {
        return;
    }
    let r0 = (ymin.floor().max(0.0) as usize).min(h);
    let r1 = (ymax.ceil().max(0.0) as usize).min(h);
    let mut xs: Vec<f32> = Vec::new();
    for row in r0..r1 {
        let y = row as f32 + 0.5;
        xs.clear();
        for ring in rings {
            let n = ring.len();
            for i in 0..n {
                let a = ring[i];
                let b = ring[(i + 1) % n];
                if (a[1] > y) != (b[1] > y) {
                    xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
                }
            }
        }
        xs.sort_by(|p, q| p.partial_cmp(q).unwrap_or(std::cmp::Ordering::Equal));
        for pair in xs.chunks(2) {
            if pair.len() < 2 {
                break;
            }
            let x0 = ((pair[0] - 0.5).ceil().max(0.0) as usize).min(w);
            let x1 = ((pair[1] - 0.5).ceil().max(0.0) as usize).min(w);
            if x1 > x0 {
                buf[row * w + x0..row * w + x1].fill(1);
            }
        }
    }
}

/// Light in map space: for each light [x, y, bright_px, dim_px, count, points...] (its area already cut
/// by walls, from lightPolygons), 255 in bright light easing to about half at the bright edge and
/// to 0 at the end of dim light; the brightest light wins. Same texel scale as fog().
#[no_mangle]
pub unsafe extern "C" fn light(ptr: *const f32, len: usize, w: usize, h: usize, sx: f32, sy: f32) -> *const u8 {
    let d = std::slice::from_raw_parts(ptr, len);
    let mut r = Reader { d, i: 0 };
    let mut tex = vec![0u8; w * h];
    let mut cover = vec![0u8; w * h];
    let n = r.n();
    for _ in 0..n {
        let (cx, cy) = (r.f() * sx, r.f() * sy);
        let (bright, dim) = (r.f() * sx, r.f() * sx);
        let c = r.n();
        let p: Vec<[f32; 2]> = (0..c).map(|_| [r.f() * sx, r.f() * sy]).collect();
        cover.fill(0);
        fill_rings(&mut cover, w, h, &[p]);
        let reach = bright + dim;
        let x0 = ((cx - reach).floor().max(0.0) as usize).min(w);
        let x1 = ((cx + reach).ceil().max(0.0) as usize).min(w);
        let y0 = ((cy - reach).floor().max(0.0) as usize).min(h);
        let y1 = ((cy + reach).ceil().max(0.0) as usize).min(h);
        for row in y0..y1 {
            for col in x0..x1 {
                let i = row * w + col;
                if cover[i] == 0 {
                    continue;
                }
                let dist = ((col as f32 + 0.5 - cx).powi(2) + (row as f32 + 0.5 - cy).powi(2)).sqrt();
                let v = if dist <= bright {
                    1.0 - 0.45 * (dist / bright.max(1e-3)).powi(2)
                } else if dist <= reach {
                    0.55 * (1.0 - (dist - bright) / dim.max(1e-3))
                } else {
                    0.0
                };
                let b = (v.clamp(0.0, 1.0) * 255.0) as u8;
                if b > tex[i] {
                    tex[i] = b;
                }
            }
        }
    }
    OUT.with(|o| {
        let mut o = o.borrow_mut();
        o.fog = tex; // reuses the same output slot; copy it out before the next call
        o.fog.as_ptr()
    })
}

// ---------- walking: slide a circle along the walls ----------

fn closest_on_seg(px: f32, pz: f32, s: &[f32; 4]) -> (f32, f32) {
    let (dx, dz) = (s[2] - s[0], s[3] - s[1]);
    let l2 = dx * dx + dz * dz;
    let t = if l2 > 0.0 { (((px - s[0]) * dx + (pz - s[1]) * dz) / l2).clamp(0.0, 1.0) } else { 0.0 };
    (s[0] + dx * t, s[1] + dz * t)
}

fn crosses(a: [f32; 2], b: [f32; 2], s: &[f32; 4]) -> bool {
    let cr = |ox: f32, oz: f32, ax: f32, az: f32, bx: f32, bz: f32| (ax - ox) * (bz - oz) - (az - oz) * (bx - ox);
    let d1 = cr(s[0], s[1], s[2], s[3], a[0], a[1]);
    let d2 = cr(s[0], s[1], s[2], s[3], b[0], b[1]);
    let d3 = cr(a[0], a[1], b[0], b[1], s[0], s[1]);
    let d4 = cr(a[0], a[1], b[0], b[1], s[2], s[3]);
    ((d1 > 0.0) != (d2 > 0.0)) && ((d3 > 0.0) != (d4 > 0.0))
}

/// Move a circle of `radius` (ft) from (x, z) by (dx, dz), sliding along walls and closed doors.
/// Writes the new position to out[0..2]. Never ends past a wall it started in front of.
#[no_mangle]
pub unsafe extern "C" fn walk(x: f32, z: f32, dx: f32, dz: f32, radius: f32, out: *mut f32) {
    WALLS.with(|walls| {
        let walls = walls.borrow();
        let mut px = x + dx;
        let mut pz = z + dz;
        for _ in 0..4 {
            let mut moved = false;
            for s in walls.iter() {
                let (cx, cz) = closest_on_seg(px, pz, s);
                let (ox, oz) = (px - cx, pz - cz);
                let dist = (ox * ox + oz * oz).sqrt();
                if dist < radius && dist > 1e-6 {
                    let push = radius - dist;
                    px += ox / dist * push;
                    pz += oz / dist * push;
                    moved = true;
                }
            }
            if !moved {
                break;
            }
        }
        // Never tunnel through a thin wall in one step.
        if walls.iter().any(|s| crosses([x, z], [px, pz], s)) {
            px = x;
            pz = z;
        }
        *out = px;
        *out.add(1) = pz;
    });
}
