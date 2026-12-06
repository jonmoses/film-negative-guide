//! Frame detection.

use crate::types::{FrameStatus, Image16};
use crate::warp::{apply_homography, solve_homography};

pub const WORK_EDGE: usize = 800;
pub const RING: f64 = 0.02;
pub const MIN_DARK_RING: f64 = 0.5;
pub const MIN_COMPONENT_AREA: f64 = 0.01;
pub const MIN_OPENING_AREA: f64 = 0.10;
pub const BASE_PERCENTILE: f64 = 0.99;
pub const BORDER_RATIO: f64 = 0.90;
pub const SCANLINES: usize = 64;
pub const SPAN: f64 = 0.80;
pub const RUN: usize = 4;
pub const MAX_DEPTH: f64 = 0.40;
pub const RANSAC_ITERS: usize = 200;
pub const INLIER_PX: f64 = 3.0;
pub const MIN_INLIERS: usize = 16;
pub const MIN_CONFIDENCE: f64 = 0.4;
pub const BARE_LIGHT: f64 = 0.95;
pub const HOLE_ROW_FRACTION: f64 = 0.03;
pub const HOLE_DEPTH: f64 = 0.30;
pub const HOLE_MARGIN: f64 = 0.005;
/// A pixel inside a 35mm quadrilateral is holder (the gate's glowing edge, or the holder beyond it)
/// when both its luma and its blue-to-red ratio are at least this multiple of the quadrilateral's
/// median: the film between the hole rows is orange, the holder and its glow are not.
pub const HOLDER_RATIO: f64 = 1.25;

#[derive(Clone, Debug, PartialEq)]
pub struct Detection {
    pub corners: [[f32; 2]; 4],
    pub confidence: f32,
    pub status: FrameStatus,
}

type Pt = [f64; 2];

/// Working copy: RGB normalized 0..1 and luma.
struct Work {
    w: usize,
    h: usize,
    rgb: Vec<f64>,
    luma: Vec<f64>,
}

impl Work {
    fn bare(&self, x: usize, y: usize) -> bool {
        let i = (y * self.w + x) * 3;
        self.rgb[i].min(self.rgb[i + 1]).min(self.rgb[i + 2]) >= BARE_LIGHT
    }
}

fn downscale(img: &Image16) -> Work {
    let (sw, sh) = (img.width as usize, img.height as usize);
    let long = sw.max(sh);
    let (w, h, s) = if long <= WORK_EDGE {
        (sw, sh, 1.0)
    } else {
        let s = long as f64 / WORK_EDGE as f64;
        (((sw as f64 / s).round() as usize).max(1), ((sh as f64 / s).round() as usize).max(1), s)
    };
    let span = |o: usize, n: usize| {
        let a = ((o as f64 * s).floor() as usize).min(n - 1);
        let b = (((o + 1) as f64 * s).floor() as usize).clamp(a + 1, n);
        (a, b)
    };
    let mut rgb = vec![0.0; w * h * 3];
    let mut luma = vec![0.0; w * h];
    for oy in 0..h {
        let (y0, y1) = span(oy, sh);
        for ox in 0..w {
            let (x0, x1) = span(ox, sw);
            let mut acc = [0.0f64; 3];
            for y in y0..y1 {
                for x in x0..x1 {
                    let i = (y * sw + x) * 3;
                    for c in 0..3 {
                        acc[c] += img.data[i + c] as f64;
                    }
                }
            }
            let n = ((y1 - y0) * (x1 - x0)) as f64 * 65535.0;
            let o = oy * w + ox;
            for c in 0..3 {
                rgb[o * 3 + c] = acc[c] / n;
            }
            luma[o] = (rgb[o * 3] + rgb[o * 3 + 1] + rgb[o * 3 + 2]) / 3.0;
        }
    }
    Work { w, h, rgb, luma }
}

fn otsu(luma: &[f64]) -> f64 {
    let mut hist = [0usize; 256];
    for &l in luma {
        hist[((l * 256.0) as usize).min(255)] += 1;
    }
    let total = luma.len() as f64;
    let sum_all: f64 = hist.iter().enumerate().map(|(i, &n)| i as f64 * n as f64).sum();
    let (mut w0, mut sum0, mut best, mut best_k) = (0.0, 0.0, -1.0, 0usize);
    for (k, &n) in hist.iter().enumerate() {
        w0 += n as f64;
        sum0 += k as f64 * n as f64;
        let w1 = total - w0;
        if w0 == 0.0 || w1 == 0.0 {
            continue;
        }
        let d = sum0 / w0 - (sum_all - sum0) / w1;
        let var = w0 * w1 * d * d;
        if var > best {
            best = var;
            best_k = k;
        }
    }
    (best_k + 1) as f64 / 256.0
}

/// Bounding box (x0, y0, x1, y1), inclusive, of the union of large 4-connected components.
fn opening_box(m: &[bool], w: usize, h: usize) -> Option<[usize; 4]> {
    let min_area = (MIN_COMPONENT_AREA * (w * h) as f64).ceil() as usize;
    let mut seen = vec![false; w * h];
    let mut stack = Vec::new();
    let mut bx: Option<[usize; 4]> = None;
    for start in 0..w * h {
        if !m[start] || seen[start] {
            continue;
        }
        seen[start] = true;
        stack.push(start);
        let (mut count, mut b) = (0usize, [w, h, 0, 0]);
        while let Some(i) = stack.pop() {
            count += 1;
            let (x, y) = (i % w, i / w);
            b = [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)];
            let mut push = |j: usize| {
                if m[j] && !seen[j] {
                    seen[j] = true;
                    stack.push(j);
                }
            };
            if x > 0 {
                push(i - 1);
            }
            if x + 1 < w {
                push(i + 1);
            }
            if y > 0 {
                push(i - w);
            }
            if y + 1 < h {
                push(i + w);
            }
        }
        if count >= min_area {
            bx = Some(match bx {
                None => b,
                Some(a) => [a[0].min(b[0]), a[1].min(b[1]), a[2].max(b[2]), a[3].max(b[3])],
            });
        }
    }
    bx
}

const TOP: usize = 0;
const RIGHT: usize = 1;
const BOTTOM: usize = 2;
const LEFT: usize = 3;

/// Edge points of one side. Coordinates are pixel boundaries: pixel `i` spans `i..i + 1`.
/// The base level is taken per side, from the bright pixels the side's scanlines cross, because
/// the backlight and the film base are not even across a real scan.
/// Also returns how many of the points are the box edge itself (no border-like pixel on the line).
fn scan_side(luma: &[f64], m: &[bool], w: usize, b: [usize; 4], side: usize) -> (Vec<Pt>, usize) {
    let [x0, y0, x1, y1] = b;
    let horizontal = side == TOP || side == BOTTOM;
    let (a_lo, a_hi) = if horizontal { (x0, x1) } else { (y0, y1) };
    let (d_lo, d_hi) = if horizontal { (y0, y1) } else { (x0, x1) };
    let along = (a_hi - a_lo + 1) as f64;
    let depth = d_hi - d_lo + 1;
    let steps = ((MAX_DEPTH * depth as f64).floor() as usize).min(depth);
    let start = a_lo as f64 + along * (1.0 - SPAN) / 2.0;
    let end = a_lo as f64 + along * (1.0 + SPAN) / 2.0;
    let forward = side == TOP || side == LEFT;
    let at = |s: usize| if forward { d_lo + s } else { d_hi - s };
    let line_at = |k: usize| {
        let a = start + (end - start) * k as f64 / (SCANLINES - 1) as f64;
        (a.floor() as usize).clamp(a_lo, a_hi)
    };
    let idx = |a: usize, d: usize| if horizontal { d * w + a } else { a * w + d };
    let mut vals: Vec<f64> = Vec::new();
    for k in 0..SCANLINES {
        let a = line_at(k);
        for s in 0..steps {
            let i = idx(a, at(s));
            if m[i] {
                vals.push(luma[i]);
            }
        }
    }
    if vals.is_empty() {
        return (Vec::new(), 0);
    }
    vals.sort_by(|p, q| p.partial_cmp(q).unwrap());
    let base = vals[((BASE_PERCENTILE * (vals.len() - 1) as f64).floor() as usize).min(vals.len() - 1)];
    let mut pts = Vec::new();
    let mut at_box = 0usize;
    for k in 0..SCANLINES {
        let a = line_at(k);
        let mut seen_border = false;
        let mut run = 0usize;
        let mut found = None;
        for s in 0..steps {
            let is_border = luma[idx(a, at(s))] >= BORDER_RATIO * base;
            if !seen_border {
                seen_border = is_border;
                continue;
            }
            if is_border {
                run = 0;
            } else {
                run += 1;
                if run == RUN {
                    found = Some(at(s + 1 - RUN));
                    break;
                }
            }
        }
        let d = match (seen_border, found) {
            (false, _) => {
                at_box += 1;
                if forward {
                    d_lo as f64
                } else {
                    (d_hi + 1) as f64
                }
            }
            (true, Some(d)) => {
                if forward {
                    d as f64
                } else {
                    (d + 1) as f64
                }
            }
            (true, None) => continue,
        };
        let ac = a as f64 + 0.5;
        pts.push(if horizontal { [ac, d] } else { [d, ac] });
    }
    (pts, at_box)
}

/// A line `n . p = c` with unit normal `n`.
#[derive(Clone, Copy, Debug)]
struct Line {
    n: Pt,
    c: f64,
}

impl Line {
    fn through(p: Pt, q: Pt) -> Option<Line> {
        let (dx, dy) = (q[0] - p[0], q[1] - p[1]);
        let len = (dx * dx + dy * dy).sqrt();
        if len < 1e-9 {
            return None;
        }
        let n = [-dy / len, dx / len];
        Some(Line { n, c: n[0] * p[0] + n[1] * p[1] })
    }

    fn dist(&self, p: Pt) -> f64 {
        (self.n[0] * p[0] + self.n[1] * p[1] - self.c).abs()
    }

    /// Total least squares fit.
    fn fit(pts: &[Pt]) -> Line {
        let k = pts.len() as f64;
        let mx = pts.iter().map(|p| p[0]).sum::<f64>() / k;
        let my = pts.iter().map(|p| p[1]).sum::<f64>() / k;
        let (mut sxx, mut sxy, mut syy) = (0.0, 0.0, 0.0);
        for p in pts {
            let (dx, dy) = (p[0] - mx, p[1] - my);
            sxx += dx * dx;
            sxy += dx * dy;
            syy += dy * dy;
        }
        let theta = 0.5 * (2.0 * sxy).atan2(sxx - syy);
        let n = [-theta.sin(), theta.cos()];
        Line { n, c: n[0] * mx + n[1] * my }
    }

    fn intersect(&self, o: &Line) -> Option<Pt> {
        let det = self.n[0] * o.n[1] - self.n[1] * o.n[0];
        if det.abs() < 1e-9 {
            return None;
        }
        Some([(self.c * o.n[1] - self.n[1] * o.c) / det, (self.n[0] * o.c - self.c * o.n[0]) / det])
    }
}

/// RANSAC line fit; returns the refit line and its inlier count.
fn ransac(pts: &[Pt]) -> Option<(Line, usize)> {
    if pts.len() < 2 {
        return None;
    }
    let mut state: u64 = 1;
    let mut next = || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        state
    };
    let n = pts.len() as u64;
    let mut best: Option<(Line, usize)> = None;
    for _ in 0..RANSAC_ITERS {
        let i = (next() % n) as usize;
        let j = (next() % n) as usize;
        if i == j {
            continue;
        }
        let Some(line) = Line::through(pts[i], pts[j]) else { continue };
        let count = pts.iter().filter(|p| line.dist(**p) <= INLIER_PX).count();
        if best.map_or(true, |(_, c)| count > c) {
            best = Some((line, count));
        }
    }
    let (line, _) = best?;
    let inliers: Vec<Pt> = pts.iter().copied().filter(|p| line.dist(*p) <= INLIER_PX).collect();
    let refit = Line::fit(&inliers);
    Some((refit, inliers.len()))
}

fn side_len(a: Pt, b: Pt) -> f64 {
    ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)).sqrt()
}

/// A per-pixel test of the quadrilateral sampled into a rectangle, nearest pixel.
/// Returns the rectangle size, the mask and the map from rectangle to working coordinates.
fn sample_mask(work: &Work, q: &[Pt; 4], mut test: impl FnMut(usize, usize) -> bool) -> (usize, usize, Vec<bool>, [f64; 8]) {
    let rw = ((side_len(q[0], q[1]) + side_len(q[3], q[2])) / 2.0).round().max(1.0) as usize;
    let rh = ((side_len(q[0], q[3]) + side_len(q[1], q[2])) / 2.0).round().max(1.0) as usize;
    let (fw, fh) = (rw as f64, rh as f64);
    let hm = solve_homography([[0.0, 0.0], [fw, 0.0], [fw, fh], [0.0, fh]], *q);
    let mut mask = vec![false; rw * rh];
    for v in 0..rh {
        for u in 0..rw {
            let [x, y] = apply_homography(&hm, u as f64 + 0.5, v as f64 + 0.5);
            let xi = (x.floor().max(0.0) as usize).min(work.w - 1);
            let yi = (y.floor().max(0.0) as usize).min(work.h - 1);
            mask[v * rw + u] = test(xi, yi);
        }
    }
    (rw, rh, mask, hm)
}

/// Positions (in rectangle units) of the new near and far edges along one axis, from per-line
/// bare-light fractions. `None` when the edge does not move.
fn trim_axis(fracs: &[f64]) -> (Option<f64>, Option<f64>) {
    let n = fracs.len();
    let depth = ((HOLE_DEPTH * n as f64).ceil() as usize).min(n);
    let margin = HOLE_MARGIN * n as f64;
    let near = (0..depth).rev().find(|&r| fracs[r] >= HOLE_ROW_FRACTION).map(|r| (r + 1) as f64 + margin);
    let far = (n - depth..n).find(|&r| fracs[r] >= HOLE_ROW_FRACTION).map(|r| r as f64 - margin);
    (near, far)
}

/// Column fractions of a rectangle mask.
fn column_fracs(rw: usize, rh: usize, mask: &[bool]) -> Vec<f64> {
    (0..rw).map(|u| (0..rh).filter(|&v| mask[v * rw + u]).count() as f64 / rh as f64).collect()
}

/// The trimmed quadrilateral, and whether any bare light was inside the untrimmed one.
fn sprocket_trim(work: &Work, q: [Pt; 4]) -> ([Pt; 4], bool) {
    let mut q = q;
    let mut had_bare = false;
    for rows in [true, false] {
        let (rw, rh, mask, hm) = sample_mask(work, &q, |x, y| work.bare(x, y));
        if !mask.iter().any(|&b| b) {
            continue;
        }
        had_bare = true;
        let fracs: Vec<f64> = if rows {
            (0..rh).map(|v| mask[v * rw..(v + 1) * rw].iter().filter(|&&b| b).count() as f64 / rw as f64).collect()
        } else {
            column_fracs(rw, rh, &mask)
        };
        let n = fracs.len() as f64;
        let (near, far) = trim_axis(&fracs);
        let a = near.unwrap_or(0.0);
        let b = far.unwrap_or(n);
        if b <= a {
            continue;
        }
        let (fw, fh) = (rw as f64, rh as f64);
        let p = |u: f64, v: f64| apply_homography(&hm, u, v);
        q = if rows {
            [p(0.0, a), p(fw, a), p(fw, b), p(0.0, b)]
        } else {
            [p(a, 0.0), p(b, 0.0), p(b, fh), p(a, fh)]
        };
    }
    (q, had_bare)
}

/// Positions (in rectangle units) of the new near and far edges past the holder columns that run
/// in from each end: a run starts within `RUN` columns of the end and ends at the first gap of more
/// than `RUN` columns, so a bright part of the picture further in does not count.
fn trim_holder(fracs: &[f64]) -> (Option<f64>, Option<f64>) {
    let n = fracs.len();
    let depth = ((HOLE_DEPTH * n as f64).ceil() as usize).min(n);
    let margin = HOLE_MARGIN * n as f64;
    let walk = |order: Vec<usize>| -> Option<usize> {
        let mut last: Option<usize> = None;
        let mut gap = 0usize;
        for col in order {
            if fracs[col] >= HOLE_ROW_FRACTION {
                last = Some(col);
                gap = 0;
            } else {
                gap += 1;
                if gap > RUN {
                    break;
                }
            }
        }
        last
    };
    let near = walk((0..depth).collect()).map(|c| (c + 1) as f64 + margin);
    let far = walk((n - depth..n).rev().collect()).map(|c| c as f64 - margin);
    (near, far)
}

fn median(mut v: Vec<f64>) -> f64 {
    if v.is_empty() {
        return 0.0;
    }
    v.sort_by(|p, q| p.partial_cmp(q).unwrap());
    v[v.len() / 2]
}

/// Left and right of a 35mm strip whose lines met no border-like pixel: the side lies on the opening
/// box edge, which is set by the bare light above and below the strip and can be past the film gate,
/// leaving the holder and the gate's glowing edge inside. Each such side is made perpendicular to the
/// top and bottom (so the quadrilateral is a rotated rectangle, starting at its inner corner so it
/// stays inside the box), then moved inward past the run of columns from its end, within
/// `HOLE_DEPTH`, that have at least `HOLE_ROW_FRACTION` holder pixels (see `HOLDER_RATIO` and
/// `trim_holder`), as the hole rows are trimmed.
fn side_trim(work: &Work, q: [Pt; 4], left: bool, right: bool) -> [Pt; 4] {
    if !left && !right {
        return q;
    }
    let [tl, tr, br, bl] = q;
    let dir = [(tr[0] - tl[0]) + (br[0] - bl[0]), (tr[1] - tl[1]) + (br[1] - bl[1])];
    let len = dir[0].hypot(dir[1]);
    let (Some(top), Some(bottom)) = (Line::through(tl, tr), Line::through(bl, br)) else { return q };
    if len < 1e-9 {
        return q;
    }
    let u = [dir[0] / len, dir[1] / len];
    let dot = |p: Pt| u[0] * p[0] + u[1] * p[1];
    let mut lo = dot(tl).max(dot(bl));
    let mut hi = dot(tr).min(dot(br));
    if hi <= lo {
        return q;
    }
    let corners = |lo: f64, hi: f64| -> Option<[Pt; 4]> {
        let l = Line { n: u, c: lo };
        let r = Line { n: u, c: hi };
        let new = [top.intersect(&l)?, top.intersect(&r)?, bottom.intersect(&r)?, bottom.intersect(&l)?];
        Some([
            if left { new[0] } else { tl },
            if right { new[1] } else { tr },
            if right { new[2] } else { br },
            if left { new[3] } else { bl },
        ])
    };
    let Some(square) = corners(lo, hi) else { return q };
    let blue_red = |x: usize, y: usize| {
        let i = (y * work.w + x) * 3;
        work.rgb[i + 2] / work.rgb[i].max(1e-6)
    };
    let (mut lumas, mut ratios) = (Vec::new(), Vec::new());
    let _ = sample_mask(work, &square, |x, y| {
        lumas.push(work.luma[y * work.w + x]);
        ratios.push(blue_red(x, y));
        true
    });
    let (l_ref, br_ref) = (median(lumas), median(ratios));
    let (rw, rh, mask, _) = sample_mask(work, &square, |x, y| {
        work.luma[y * work.w + x] >= HOLDER_RATIO * l_ref && blue_red(x, y) >= HOLDER_RATIO * br_ref && !work.bare(x, y)
    });
    let (near, far) = trim_holder(&column_fracs(rw, rh, &mask));
    let (n, span, a) = (rw as f64, hi - lo, lo);
    if left {
        if let Some(near) = near {
            lo = a + span * near / n;
        }
    }
    if right {
        if let Some(far) = far {
            hi = a + span * far / n;
        }
    }
    if hi <= lo {
        return square;
    }
    corners(lo, hi).unwrap_or(square)
}

fn convex(q: &[Pt; 4]) -> bool {
    let mut sign = 0.0;
    for i in 0..4 {
        let (a, b, c) = (q[i], q[(i + 1) % 4], q[(i + 2) % 4]);
        let cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
        if cr.abs() < 1e-12 {
            return false;
        }
        if sign == 0.0 {
            sign = cr.signum();
        } else if cr.signum() != sign {
            return false;
        }
    }
    true
}

fn area(q: &[Pt; 4]) -> f64 {
    let mut s = 0.0;
    for i in 0..4 {
        let (a, b) = (q[i], q[(i + 1) % 4]);
        s += a[0] * b[1] - b[0] * a[1];
    }
    s.abs() / 2.0
}

fn fallback() -> Detection {
    Detection {
        corners: [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]],
        confidence: 0.2,
        status: FrameStatus::NeedsReview,
    }
}

fn normalized(q: &[Pt; 4], w: usize, h: usize) -> [[f32; 2]; 4] {
    q.map(|p| [(p[0] / w as f64).clamp(0.0, 1.0) as f32, (p[1] / h as f64).clamp(0.0, 1.0) as f32])
}

/// The detection, and the corners before the sprocket trim.
fn detect_traced(img: &Image16) -> (Detection, [[f32; 2]; 4]) {
    if img.width == 0 || img.height == 0 {
        let f = fallback();
        let c = f.corners;
        return (f, c);
    }
    let work = downscale(img);
    let (w, h) = (work.w, work.h);
    let t = otsu(&work.luma);
    let m: Vec<bool> = work.luma.iter().map(|&l| l > t).collect();

    let ring = ((RING * w.max(h) as f64).round() as usize).max(1);
    let (mut ring_n, mut ring_dark) = (0usize, 0usize);
    for y in 0..h {
        for x in 0..w {
            if x < ring || y < ring || x + ring >= w || y + ring >= h {
                ring_n += 1;
                if !m[y * w + x] {
                    ring_dark += 1;
                }
            }
        }
    }
    let fb = || {
        let f = fallback();
        let c = f.corners;
        (f, c)
    };
    if (ring_dark as f64) < MIN_DARK_RING * ring_n as f64 {
        return fb();
    }
    let Some(b) = opening_box(&m, w, h) else { return fb() };
    let [x0, y0, x1, y1] = b;
    if (((x1 - x0 + 1) * (y1 - y0 + 1)) as f64) < MIN_OPENING_AREA * (w * h) as f64 {
        return fb();
    }

    let box_line = |side: usize| match side {
        TOP => Line { n: [0.0, 1.0], c: y0 as f64 },
        BOTTOM => Line { n: [0.0, 1.0], c: (y1 + 1) as f64 },
        LEFT => Line { n: [1.0, 0.0], c: x0 as f64 },
        _ => Line { n: [1.0, 0.0], c: (x1 + 1) as f64 },
    };
    let mut forced = false;
    let mut confidence = f64::INFINITY;
    let mut lines = [box_line(TOP); 4];
    let mut on_box = [false; 4];
    for side in [TOP, RIGHT, BOTTOM, LEFT] {
        let (pts, at_box) = scan_side(&work.luma, &m, w, b, side);
        let fit = ransac(&pts);
        let inliers = fit.map_or(0, |(_, n)| n);
        on_box[side] = 2 * at_box > pts.len();
        lines[side] = match fit {
            Some((line, n)) if n >= MIN_INLIERS => line,
            _ => {
                forced = true;
                on_box[side] = true;
                box_line(side)
            }
        };
        confidence = confidence.min(inliers as f64 / SCANLINES as f64);
    }

    let pairs = [(TOP, LEFT), (TOP, RIGHT), (BOTTOM, RIGHT), (BOTTOM, LEFT)];
    let mut q = [[0.0f64; 2]; 4];
    for (i, (a, c)) in pairs.iter().enumerate() {
        let p = lines[*a].intersect(&lines[*c]).unwrap_or_else(|| {
            box_line(*a).intersect(&box_line(*c)).expect("box lines are perpendicular")
        });
        q[i] = [p[0].clamp(0.0, w as f64), p[1].clamp(0.0, h as f64)];
    }
    let untrimmed = normalized(&q, w, h);
    let (q, had_bare) = sprocket_trim(&work, q);
    let q = if had_bare { side_trim(&work, q, on_box[LEFT], on_box[RIGHT]) } else { q };
    let corners = normalized(&q, w, h);

    let nq = corners.map(|p| [p[0] as f64, p[1] as f64]);
    let ok = confidence >= MIN_CONFIDENCE && !forced && convex(&nq) && area(&nq) >= MIN_OPENING_AREA;
    let status = if ok { FrameStatus::Auto } else { FrameStatus::NeedsReview };
    (Detection { corners, confidence: confidence as f32, status }, untrimmed)
}

pub fn detect_frame(img: &Image16) -> Detection {
    detect_traced(img).0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Clone, Copy, Default)]
    struct ScanOpts {
        shadow: bool,
        printing: bool,
        pegs: bool,
    }

    fn hash(a: i64, b: i64) -> f64 {
        let mut z = (a as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ (b as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F);
        z ^= z >> 31;
        z = z.wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z ^= z >> 29;
        (z >> 11) as f64 / (1u64 << 53) as f64
    }

    fn texture(x: f64, y: f64, lo: f64, hi: f64) -> f64 {
        lo + (hi - lo) * hash((x / 8.0).floor() as i64, (y / 8.0).floor() as i64)
    }

    fn inside(q: &[[f64; 2]; 4], x: f64, y: f64) -> bool {
        let mut sign = 0.0;
        for i in 0..4 {
            let a = q[i];
            let b = q[(i + 1) % 4];
            let cr = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
            if cr == 0.0 {
                continue;
            }
            if sign == 0.0 {
                sign = cr.signum();
            } else if cr.signum() != sign {
                return false;
            }
        }
        true
    }

    fn to16(v: f64) -> u16 {
        (v.clamp(0.0, 1.0) * 65535.0).round() as u16
    }

    fn build(w: u32, h: u32, f: impl Fn(f64, f64) -> [f64; 3]) -> Image16 {
        let mut data = Vec::with_capacity((w * h * 3) as usize);
        for y in 0..h {
            for x in 0..w {
                let c = f(x as f64 + 0.5, y as f64 + 0.5);
                data.extend(c.map(to16));
            }
        }
        Image16 { width: w, height: h, data }
    }

    const BASE: [f64; 3] = [0.90, 0.80, 0.55];

    fn opening(w: u32, h: u32, m: f64) -> [f64; 4] {
        [m * w as f64, m * h as f64, (1.0 - m) * w as f64, (1.0 - m) * h as f64]
    }

    fn synthetic_scan(width: u32, height: u32, quad: [[f64; 2]; 4], opts: ScanOpts) -> Image16 {
        let o = opening(width, height, 0.12);
        let top = quad[0][1].min(quad[1][1]);
        let (ql, qr) = (quad[0][0], quad[1][0]);
        let bottom = quad[2][1].max(quad[3][1]);
        build(width, height, |x, y| {
            if opts.pegs && y >= height as f64 - 20.0 {
                for k in 0..4 {
                    let px = 200.0 + 250.0 * k as f64;
                    if x >= px && x < px + 30.0 {
                        return [1.0; 3];
                    }
                }
            }
            if x < o[0] || x >= o[2] || y < o[1] || y >= o[3] {
                return [0.05; 3];
            }
            if inside(&quad, x, y) {
                let shadow_x0 = ql + 0.35 * (qr - ql);
                let shadow_x1 = shadow_x0 + 0.30 * (qr - ql);
                if opts.shadow && y < top + 60.0 && x >= shadow_x0 && x < shadow_x1 {
                    return BASE;
                }
                let l = texture(x, y, 0.15, 0.60);
                return [l * 1.15, l, l * 0.85];
            }
            if opts.printing {
                let by = bottom + (o[3] - bottom) / 2.0 - 3.0;
                for k in 0..12 {
                    let bx = ql + 20.0 + 65.0 * k as f64;
                    if x >= bx && x < bx + 10.0 && y >= by && y < by + 6.0 {
                        return [0.2; 3];
                    }
                }
            }
            BASE
        })
    }

    struct Strip {
        img: Image16,
        /// Local y (relative to the center, before tilt) of each hole row's inner edge.
        inner_top: f64,
        inner_bottom: f64,
    }

    /// Width in pixels of the holder glow on each side of the gate in `synthetic_strip_glow`.
    const GLOW: f64 = 40.0;

    fn synthetic_strip(width: u32, height: u32, tilt_degrees: f64) -> Strip {
        strip_scan(width, height, tilt_degrees, false)
    }

    /// A strip whose holder glows just outside the left and right of the gate, bright enough to join
    /// the bright mask, so the opening box reaches past the gate.
    fn synthetic_strip_glow(width: u32, height: u32, tilt_degrees: f64) -> Strip {
        strip_scan(width, height, tilt_degrees, true)
    }

    fn strip_scan(width: u32, height: u32, tilt_degrees: f64, glow: bool) -> Strip {
        let o = opening(width, height, 0.10);
        let (cx, cy) = (width as f64 / 2.0, height as f64 / 2.0);
        let sh = 0.6 * (o[3] - o[1]);
        let row_top = -sh / 2.0 + 0.08 * sh;
        let row_bottom = sh / 2.0 - 0.08 * sh;
        let (s, c) = tilt_degrees.to_radians().sin_cos();
        let img = build(width, height, |x, y| {
            let glowing = glow && y >= o[1] && y < o[3] && ((x >= o[0] - GLOW && x < o[0]) || (x >= o[2] && x < o[2] + GLOW));
            if glowing {
                return [0.80, 0.74, 0.62];
            }
            if x < o[0] || x >= o[2] || y < o[1] || y >= o[3] {
                return [0.35; 3];
            }
            let (dx, dy) = (x - cx, y - cy);
            let lx = dx * c + dy * s;
            let ly = -dx * s + dy * c;
            if ly < -sh / 2.0 || ly >= sh / 2.0 {
                return [1.0; 3];
            }
            let in_hole_x = (lx + 3000.0).rem_euclid(30.0) < 14.0;
            if in_hole_x && ((ly - row_top).abs() < 5.0 || (ly - row_bottom).abs() < 5.0) {
                return [1.0; 3];
            }
            if ly > row_top + 9.0 && ly < row_bottom - 9.0 {
                let l = texture(lx + 3000.0, ly + 3000.0, 0.12, 0.28);
                return [l * 1.4, l, l * 0.6];
            }
            [0.30, 0.20, 0.12]
        });
        Strip { img, inner_top: row_top + 5.0, inner_bottom: row_bottom - 5.0 }
    }

    fn rect(x0: f64, y0: f64, x1: f64, y1: f64) -> [[f64; 2]; 4] {
        [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
    }

    fn rotated(q: [[f64; 2]; 4], deg: f64) -> [[f64; 2]; 4] {
        let cx = q.iter().map(|p| p[0]).sum::<f64>() / 4.0;
        let cy = q.iter().map(|p| p[1]).sum::<f64>() / 4.0;
        let (s, c) = deg.to_radians().sin_cos();
        q.map(|p| {
            let (dx, dy) = (p[0] - cx, p[1] - cy);
            [cx + dx * c - dy * s, cy + dx * s + dy * c]
        })
    }

    fn picture() -> [[f64; 2]; 4] {
        // Opening of a 1200 by 800 scan is 144..1056 by 96..704; picture 40 px inside.
        rect(184.0, 136.0, 1016.0, 664.0)
    }

    fn assert_corners(d: &Detection, truth: [[f64; 2]; 4], w: f64, h: f64, tol: f64) {
        for i in 0..4 {
            let (tx, ty) = (truth[i][0] / w, truth[i][1] / h);
            let (x, y) = (d.corners[i][0] as f64, d.corners[i][1] as f64);
            assert!(
                (x - tx).abs() <= tol && (y - ty).abs() <= tol,
                "corner {i}: got ({x:.4}, {y:.4}), want ({tx:.4}, {ty:.4}); {d:?}"
            );
        }
    }

    fn bare_inside(img: &Image16, d: &Detection) -> usize {
        let (w, h) = (img.width as f64, img.height as f64);
        let q = d.corners.map(|p| [p[0] as f64 * w, p[1] as f64 * h]);
        let mut n = 0;
        for y in 0..img.height {
            for x in 0..img.width {
                let i = ((y * img.width + x) * 3) as usize;
                let m = img.data[i].min(img.data[i + 1]).min(img.data[i + 2]) as f64 / 65535.0;
                if m >= BARE_LIGHT && inside(&q, x as f64 + 0.5, y as f64 + 0.5) {
                    n += 1;
                }
            }
        }
        n
    }

    #[test]
    fn frame_axis_aligned() {
        let d = detect_frame(&synthetic_scan(1200, 800, picture(), ScanOpts::default()));
        assert_eq!(d.status, FrameStatus::Auto, "{d:?}");
        assert_corners(&d, picture(), 1200.0, 800.0, 0.006);
    }

    #[test]
    fn frame_rotated() {
        let q = rotated(picture(), 1.5);
        let d = detect_frame(&synthetic_scan(1200, 800, q, ScanOpts::default()));
        assert_eq!(d.status, FrameStatus::Auto, "{d:?}");
        assert_corners(&d, q, 1200.0, 800.0, 0.006);
    }

    #[test]
    fn frame_clear_shadows() {
        let img = synthetic_scan(1200, 800, picture(), ScanOpts { shadow: true, ..Default::default() });
        let (d, untrimmed) = detect_traced(&img);
        assert_eq!(d.status, FrameStatus::Auto, "{d:?}");
        assert_corners(&d, picture(), 1200.0, 800.0, 0.008);
        assert_eq!(d.corners[0], untrimmed[0]);
        assert_eq!(d.corners[1], untrimmed[1]);
    }

    #[test]
    fn frame_edge_printing() {
        let img = synthetic_scan(1200, 800, picture(), ScanOpts { printing: true, ..Default::default() });
        let d = detect_frame(&img);
        assert_eq!(d.status, FrameStatus::Auto, "{d:?}");
        assert_corners(&d, picture(), 1200.0, 800.0, 0.008);
    }

    #[test]
    fn frame_holder_pegs() {
        let img = synthetic_scan(1200, 800, picture(), ScanOpts { pegs: true, ..Default::default() });
        assert_corners(&detect_frame(&img), picture(), 1200.0, 800.0, 0.006);
    }

    #[test]
    fn frame_strip_straight() {
        let s = synthetic_strip(1200, 800, 0.0);
        let d = detect_frame(&s.img);
        assert_eq!(bare_inside(&s.img, &d), 0, "{d:?}");
        let top = (d.corners[0][1] + d.corners[1][1]) as f64 / 2.0;
        let bottom = (d.corners[2][1] + d.corners[3][1]) as f64 / 2.0;
        let inner_top = (400.0 + s.inner_top) / 800.0;
        let inner_bottom = (400.0 + s.inner_bottom) / 800.0;
        assert!(top >= inner_top && top <= inner_top + 0.02, "top {top} vs {inner_top}; {d:?}");
        assert!(bottom <= inner_bottom && bottom >= inner_bottom - 0.02, "bottom {bottom} vs {inner_bottom}; {d:?}");
        for i in [0, 3] {
            assert!((d.corners[i][0] as f64 - 0.1).abs() <= 0.01, "{d:?}");
        }
        for i in [1, 2] {
            assert!((d.corners[i][0] as f64 - 0.9).abs() <= 0.01, "{d:?}");
        }
    }

    #[test]
    fn frame_strip_tilted() {
        let s = synthetic_strip(1200, 800, 2.0);
        let d = detect_frame(&s.img);
        assert_eq!(bare_inside(&s.img, &d), 0, "{d:?}");
        let dx = (d.corners[1][0] - d.corners[0][0]) as f64 * 1200.0;
        let dy = (d.corners[1][1] - d.corners[0][1]) as f64 * 800.0;
        let angle = dy.atan2(dx).to_degrees().abs();
        assert!((1.5..=2.5).contains(&angle), "angle {angle}; {d:?}");
    }

    /// Pixels outside the gate (holder or its glow) inside the detected quadrilateral.
    fn holder_inside(w: u32, h: u32, d: &Detection) -> usize {
        let o = opening(w, h, 0.10);
        let q = d.corners.map(|p| [p[0] as f64 * w as f64, p[1] as f64 * h as f64]);
        let mut n = 0;
        for y in 0..h {
            for x in 0..w {
                let (fx, fy) = (x as f64 + 0.5, y as f64 + 0.5);
                let outside = fx < o[0] || fx >= o[2] || fy < o[1] || fy >= o[3];
                if outside && inside(&q, fx, fy) {
                    n += 1;
                }
            }
        }
        n
    }

    fn check_strip_glow(tilt: f64) {
        let s = synthetic_strip_glow(1200, 800, tilt);
        let d = detect_frame(&s.img);
        assert_eq!(bare_inside(&s.img, &d), 0, "{d:?}");
        assert_eq!(holder_inside(1200, 800, &d), 0, "{d:?}");
        let q = d.corners.map(|p| [p[0] as f64 * 1200.0, p[1] as f64 * 800.0]);
        // A rotated rectangle: each side meets the next at a right angle.
        for i in 0..4 {
            let (a, b, c) = (q[i], q[(i + 1) % 4], q[(i + 2) % 4]);
            let (u, v) = ([b[0] - a[0], b[1] - a[1]], [c[0] - b[0], c[1] - b[1]]);
            let cos = (u[0] * v[0] + u[1] * v[1]) / (u[0].hypot(u[1]) * v[0].hypot(v[1]));
            assert!(cos.abs() < 0.01, "corner {} is not square: cos {cos}; {d:?}", (i + 1) % 4);
        }
        // Not trimmed far past the gate: the sides stay within 2% of the width of it.
        for i in [0, 3] {
            assert!(d.corners[i][0] as f64 <= 0.12, "left {d:?}");
        }
        for i in [1, 2] {
            assert!(d.corners[i][0] as f64 >= 0.88, "right {d:?}");
        }
    }

    #[test]
    fn frame_strip_holder_glow() {
        check_strip_glow(0.0);
    }

    #[test]
    fn frame_strip_holder_glow_tilted() {
        check_strip_glow(2.0);
    }

    #[test]
    fn frame_picture_fills_opening() {
        let o = opening(1200, 800, 0.12);
        let q = rect(o[0], o[1], o[2], o[3]);
        let d = detect_frame(&synthetic_scan(1200, 800, q, ScanOpts::default()));
        assert_corners(&d, q, 1200.0, 800.0, 0.006);
    }

    #[test]
    fn frame_no_holder_falls_back() {
        let img = build(1200, 800, |x, y| [texture(x, y, 0.15, 0.60); 3]);
        let d = detect_frame(&img);
        assert_eq!(
            d,
            Detection {
                corners: [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]],
                confidence: 0.2,
                status: FrameStatus::NeedsReview,
            }
        );
    }

    #[test]
    fn frame_deterministic() {
        let img = synthetic_scan(1200, 800, rotated(picture(), 1.5), ScanOpts { shadow: true, ..Default::default() });
        assert_eq!(detect_frame(&img).corners, detect_frame(&img).corners);
    }
}
