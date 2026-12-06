//! Perspective extraction of a frame.

use rayon::prelude::*;

use crate::types::{Geometry, Image16};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Interp {
    Bilinear,
    Bicubic,
}

/// Homography mapping each `src[i]` to `dst[i]`, as the 8 coefficients `h0..h7` with `h8 = 1`.
/// Solved as an 8 by 8 linear system by Gaussian elimination with partial pivoting.
pub(crate) fn solve_homography(src: [[f64; 2]; 4], dst: [[f64; 2]; 4]) -> [f64; 8] {
    let mut m = [[0.0f64; 9]; 8];
    for i in 0..4 {
        let [u, v] = src[i];
        let [x, y] = dst[i];
        m[2 * i] = [u, v, 1.0, 0.0, 0.0, 0.0, -u * x, -v * x, x];
        m[2 * i + 1] = [0.0, 0.0, 0.0, u, v, 1.0, -u * y, -v * y, y];
    }
    for col in 0..8 {
        let pivot = (col..8)
            .max_by(|&a, &b| m[a][col].abs().partial_cmp(&m[b][col].abs()).unwrap())
            .unwrap();
        m.swap(col, pivot);
        let p = m[col][col];
        if p.abs() < 1e-12 {
            continue;
        }
        for row in 0..8 {
            if row != col {
                let f = m[row][col] / p;
                if f != 0.0 {
                    for k in col..9 {
                        m[row][k] -= f * m[col][k];
                    }
                }
            }
        }
    }
    let mut h = [0.0; 8];
    for i in 0..8 {
        h[i] = if m[i][i].abs() < 1e-12 { 0.0 } else { m[i][8] / m[i][i] };
    }
    h
}

pub(crate) fn apply_homography(h: &[f64; 8], u: f64, v: f64) -> [f64; 2] {
    let d = h[6] * u + h[7] * v + 1.0;
    [(h[0] * u + h[1] * v + h[2]) / d, (h[3] * u + h[4] * v + h[5]) / d]
}

fn dist(a: [f64; 2], b: [f64; 2]) -> f64 {
    ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)).sqrt()
}

fn catmull_rom(t: f64) -> [f64; 4] {
    let t2 = t * t;
    let t3 = t2 * t;
    [
        (-t3 + 2.0 * t2 - t) / 2.0,
        (3.0 * t3 - 5.0 * t2 + 2.0) / 2.0,
        (-3.0 * t3 + 4.0 * t2 + t) / 2.0,
        (t3 - t2) / 2.0,
    ]
}

fn sample(img: &Image16, x: f64, y: f64, interp: Interp, out: &mut [u16]) {
    let w = img.width as i64;
    let h = img.height as i64;
    let x = x.clamp(0.0, (w - 1) as f64);
    let y = y.clamp(0.0, (h - 1) as f64);
    let px = |xi: i64, yi: i64, c: usize| -> f64 {
        let xi = xi.clamp(0, w - 1) as usize;
        let yi = yi.clamp(0, h - 1) as usize;
        img.data[(yi * img.width as usize + xi) * 3 + c] as f64
    };
    let x0 = x.floor() as i64;
    let y0 = y.floor() as i64;
    let fx = x - x0 as f64;
    let fy = y - y0 as f64;
    for c in 0..3 {
        let v = match interp {
            Interp::Bilinear => {
                let a = px(x0, y0, c) * (1.0 - fx) + px(x0 + 1, y0, c) * fx;
                let b = px(x0, y0 + 1, c) * (1.0 - fx) + px(x0 + 1, y0 + 1, c) * fx;
                a * (1.0 - fy) + b * fy
            }
            Interp::Bicubic => {
                let wx = catmull_rom(fx);
                let wy = catmull_rom(fy);
                let mut acc = 0.0;
                for (j, wyj) in wy.iter().enumerate() {
                    let mut row = 0.0;
                    for (i, wxi) in wx.iter().enumerate() {
                        row += wxi * px(x0 - 1 + i as i64, y0 - 1 + j as i64, c);
                    }
                    acc += wyj * row;
                }
                acc
            }
        };
        out[c] = v.round().clamp(0.0, 65535.0) as u16;
    }
}

fn flip_h(img: &Image16) -> Image16 {
    let (w, h) = (img.width as usize, img.height as usize);
    let mut data = vec![0u16; w * h * 3];
    for y in 0..h {
        for x in 0..w {
            let s = (y * w + x) * 3;
            let d = (y * w + (w - 1 - x)) * 3;
            data[d..d + 3].copy_from_slice(&img.data[s..s + 3]);
        }
    }
    Image16 { width: img.width, height: img.height, data }
}

fn rotate_cw(img: &Image16) -> Image16 {
    let (w, h) = (img.width as usize, img.height as usize);
    // Output is h wide and w high; source (x, y) goes to (h - 1 - y, x).
    let mut data = vec![0u16; w * h * 3];
    for y in 0..h {
        for x in 0..w {
            let s = (y * w + x) * 3;
            let d = (x * h + (h - 1 - y)) * 3;
            data[d..d + 3].copy_from_slice(&img.data[s..s + 3]);
        }
    }
    Image16 { width: img.height, height: img.width, data }
}

fn flip_v(img: &Image16) -> Image16 {
    let (w, h) = (img.width as usize, img.height as usize);
    let mut data = vec![0u16; w * h * 3];
    for y in 0..h {
        let s = y * w * 3;
        let d = (h - 1 - y) * w * 3;
        data[d..d + w * 3].copy_from_slice(&img.data[s..s + w * 3]);
    }
    Image16 { width: img.width, height: img.height, data }
}

/// Rotates the corners by `degrees` about the quad's centroid, in pixel space of a `width` x `height` scan.
pub fn straightened_corners(corners: [[f32; 2]; 4], width: u32, height: u32, degrees: f32) -> [[f32; 2]; 4] {
    if degrees == 0.0 {
        return corners;
    }
    let (w, h) = (width.max(1) as f64, height.max(1) as f64);
    let p = corners.map(|q| [q[0] as f64 * w, q[1] as f64 * h]);
    let cx = p.iter().map(|q| q[0]).sum::<f64>() / 4.0;
    let cy = p.iter().map(|q| q[1]).sum::<f64>() / 4.0;
    let (sin, cos) = (degrees as f64).to_radians().sin_cos();
    p.map(|q| {
        let (dx, dy) = (q[0] - cx, q[1] - cy);
        let x = cx + dx * cos + dy * sin;
        let y = cy - dx * sin + dy * cos;
        [(x / w) as f32, (y / h) as f32]
    })
}

/// Source quad in pixels (after straighten and inset) and the unrotated output size.
fn quad_and_size(width: u32, height: u32, geom: &Geometry) -> ([[f64; 2]; 4], f64, f64) {
    let corners = if geom.straighten != 0.0 {
        straightened_corners(geom.corners, width, height, geom.straighten)
    } else {
        geom.corners
    };
    let sx = (width as f64 - 1.0).max(0.0);
    let sy = (height as f64 - 1.0).max(0.0);
    let mut p = [[0.0f64; 2]; 4];
    for i in 0..4 {
        p[i] = [corners[i][0] as f64 * sx, corners[i][1] as f64 * sy];
    }
    let c = [
        p.iter().map(|q| q[0]).sum::<f64>() / 4.0,
        p.iter().map(|q| q[1]).sum::<f64>() / 4.0,
    ];
    let k = 2.0 * geom.inset as f64;
    for q in p.iter_mut() {
        *q = [q[0] + k * (c[0] - q[0]), q[1] + k * (c[1] - q[1])];
    }
    // Pixel count spans the corner distance plus one: corners sit on pixel centers.
    let ow = ((dist(p[1], p[0]) + dist(p[2], p[3])) / 2.0 + 1.0).round().max(1.0);
    let oh = ((dist(p[3], p[0]) + dist(p[2], p[1])) / 2.0 + 1.0).round().max(1.0);
    (p, ow, oh)
}

/// The size `extract_frame` returns for a `width` x `height` scan, without a long-edge limit.
pub fn output_size(width: u32, height: u32, geom: &Geometry) -> (u32, u32) {
    let (_, ow, oh) = quad_and_size(width, height, geom);
    if (geom.rotation / 90) % 2 == 1 {
        (oh as u32, ow as u32)
    } else {
        (ow as u32, oh as u32)
    }
}

/// `rect` is `[x, y, w, h]` normalized; clamped to the image and at least 1 pixel each way.
pub fn crop(img: &Image16, rect: [f32; 4]) -> Image16 {
    let (w, h) = (img.width.max(1), img.height.max(1));
    let x0 = ((rect[0].clamp(0.0, 1.0) * w as f32).round() as u32).min(w - 1);
    let y0 = ((rect[1].clamp(0.0, 1.0) * h as f32).round() as u32).min(h - 1);
    let cw = ((rect[2].max(0.0) * w as f32).round() as u32).clamp(1, w - x0);
    let ch = ((rect[3].max(0.0) * h as f32).round() as u32).clamp(1, h - y0);
    let mut data = Vec::with_capacity((cw * ch * 3) as usize);
    for y in y0..y0 + ch {
        let s = ((y * img.width + x0) * 3) as usize;
        data.extend_from_slice(&img.data[s..s + (cw * 3) as usize]);
    }
    Image16 { width: cw, height: ch, data }
}

/// The region `rect` (`[x, y, w, h]` normalized) resampled bilinearly to exactly `width` x `height`.
/// Unlike `crop`, the region's edges are not rounded to whole pixels, so an enlarged region sits
/// exactly where `rect` says; use it when the output is larger than the region's own pixels.
pub fn crop_resized(img: &Image16, rect: [f32; 4], width: u32, height: u32) -> Image16 {
    let (width, height) = (width.max(1), height.max(1));
    let (iw, ih) = (img.width.max(1) as f64, img.height.max(1) as f64);
    let x0 = rect[0].clamp(0.0, 1.0) as f64 * iw;
    let y0 = rect[1].clamp(0.0, 1.0) as f64 * ih;
    let sx = rect[2].max(0.0) as f64 * iw / width as f64;
    let sy = rect[3].max(0.0) as f64 * ih / height as f64;
    let mut data = vec![0u16; (width * height * 3) as usize];
    data.par_chunks_mut(width as usize * 3).enumerate().for_each(|(v, row)| {
        let y = y0 + (v as f64 + 0.5) * sy - 0.5;
        for u in 0..width as usize {
            let x = x0 + (u as f64 + 0.5) * sx - 0.5;
            sample(img, x, y, Interp::Bilinear, &mut row[u * 3..u * 3 + 3]);
        }
    });
    Image16 { width, height, data }
}

pub fn extract_frame(img: &Image16, geom: &Geometry, interp: Interp, max_long_edge: Option<u32>) -> Image16 {
    let (p, mut ow, mut oh) = quad_and_size(img.width, img.height, geom);
    if let Some(m) = max_long_edge {
        let long = ow.max(oh);
        if long > m as f64 {
            let s = m as f64 / long;
            ow = (ow * s).round().max(1.0);
            oh = (oh * s).round().max(1.0);
        }
    }
    let (ow, oh) = (ow as usize, oh as usize);
    let (uw, vh) = (((ow - 1) as f64).max(1.0), ((oh - 1) as f64).max(1.0));
    let hm = solve_homography([[0.0, 0.0], [uw, 0.0], [uw, vh], [0.0, vh]], p);
    let mut data = vec![0u16; ow * oh * 3];
    data.par_chunks_mut(ow * 3).enumerate().for_each(|(v, row)| {
        for u in 0..ow {
            let [x, y] = apply_homography(&hm, u as f64, v as f64);
            sample(img, x, y, interp, &mut row[u * 3..u * 3 + 3]);
        }
    });
    let mut out = Image16 { width: ow as u32, height: oh as u32, data };
    if geom.flip_h {
        out = flip_h(&out);
    }
    if geom.flip_v {
        out = flip_v(&out);
    }
    for _ in 0..((geom.rotation / 90) % 4) {
        out = rotate_cw(&out);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gradient(w: u32, h: u32) -> Image16 {
        let mut data = Vec::with_capacity((w * h * 3) as usize);
        for y in 0..h {
            for x in 0..w {
                data.push((x * 1500) as u16);
                data.push((y * 2000) as u16);
                data.push(((x + y) * 900) as u16);
            }
        }
        Image16 { width: w, height: h, data }
    }

    fn geom(corners: [[f32; 2]; 4], inset: f32) -> Geometry {
        Geometry { corners, inset, ..Geometry::full() }
    }

    fn px(img: &Image16, x: u32, y: u32) -> [u16; 3] {
        let i = ((y * img.width + x) * 3) as usize;
        [img.data[i], img.data[i + 1], img.data[i + 2]]
    }

    #[test]
    fn warp_full_identity_both_interps() {
        let src = gradient(40, 30);
        for interp in [Interp::Bilinear, Interp::Bicubic] {
            let out = extract_frame(&src, &geom(Geometry::full().corners, 0.0), interp, None);
            assert_eq!((out.width, out.height), (40, 30), "{interp:?}");
            for (a, b) in out.data.iter().zip(src.data.iter()) {
                assert!((*a as i32 - *b as i32).abs() <= 1, "{interp:?}: {a} vs {b}");
            }
        }
    }

    #[test]
    fn warp_right_half() {
        // Odd width so the half-way corner (0.5 * (width - 1)) lands on a pixel center.
        let (w, h) = (41u32, 30u32);
        let mut data = Vec::new();
        for _y in 0..h {
            for x in 0..w {
                let v = if x >= w / 2 { 65535 } else { 0 };
                data.extend([v, v, v]);
            }
        }
        let src = Image16 { width: w, height: h, data };
        let g = geom([[0.5, 0.0], [1.0, 0.0], [1.0, 1.0], [0.5, 1.0]], 0.0);
        for interp in [Interp::Bilinear, Interp::Bicubic] {
            let out = extract_frame(&src, &g, interp, None);
            assert!(out.data.iter().all(|&v| v > 60000), "{interp:?}");
        }
    }

    #[test]
    fn warp_rotation_and_flip() {
        let src = gradient(40, 30);
        let tl = px(&src, 0, 0);
        let mut g = geom(Geometry::full().corners, 0.0);
        g.rotation = 90;
        let out = extract_frame(&src, &g, Interp::Bilinear, None);
        assert_eq!((out.width, out.height), (30, 40));
        assert_eq!(px(&out, 29, 0), tl);
        let mut g = geom(Geometry::full().corners, 0.0);
        g.flip_h = true;
        let out = extract_frame(&src, &g, Interp::Bilinear, None);
        assert_eq!((out.width, out.height), (40, 30));
        assert_eq!(px(&out, 39, 0), tl);
    }

    #[test]
    fn warp_max_long_edge() {
        let src = gradient(40, 30);
        let out = extract_frame(&src, &geom(Geometry::full().corners, 0.0), Interp::Bilinear, Some(20));
        assert_eq!((out.width, out.height), (20, 15));
    }

    #[test]
    fn warp_inset() {
        let src = gradient(100, 100);
        let out = extract_frame(&src, &geom(Geometry::full().corners, 0.1), Interp::Bilinear, None);
        assert_eq!((out.width, out.height), (80, 80));
    }

    #[test]
    fn warp_straightened_corners() {
        let full = Geometry::full().corners;
        let r = straightened_corners(full, 100, 100, 90.0);
        let want = [[0.0, 1.0], [0.0, 0.0], [1.0, 0.0], [1.0, 1.0]];
        for i in 0..4 {
            for k in 0..2 {
                assert!((r[i][k] - want[i][k]).abs() < 1e-4, "{r:?}");
            }
        }
        assert_eq!(straightened_corners(full, 100, 100, 0.0), full);
    }

    #[test]
    fn warp_flip_v_swaps_rows() {
        let src = gradient(2, 2);
        let mut g = geom(Geometry::full().corners, 0.0);
        g.flip_v = true;
        let out = extract_frame(&src, &g, Interp::Bilinear, None);
        assert_eq!((out.width, out.height), (2, 2));
        assert_eq!(px(&out, 0, 0), px(&src, 0, 1));
        assert_eq!(px(&out, 1, 0), px(&src, 1, 1));
        assert_eq!(px(&out, 0, 1), px(&src, 0, 0));
        assert_eq!(px(&out, 1, 1), px(&src, 1, 0));
    }

    #[test]
    fn warp_output_size_matches_extract() {
        let src = gradient(40, 30);
        let mut a = geom([[0.1, 0.05], [0.9, 0.1], [0.95, 0.9], [0.05, 0.95]], 0.0);
        a.straighten = 3.0;
        let mut b = geom(Geometry::full().corners, 0.0);
        b.rotation = 90;
        let c = geom(Geometry::full().corners, 0.05);
        for g in [a, b, c] {
            let out = extract_frame(&src, &g, Interp::Bilinear, None);
            assert_eq!(output_size(src.width, src.height, &g), (out.width, out.height), "{g:?}");
        }
    }

    #[test]
    fn warp_crop() {
        let src = gradient(8, 6);
        let out = crop(&src, [0.5, 0.5, 0.5, 0.5]);
        assert_eq!((out.width, out.height), (4, 3));
        assert_eq!(px(&out, 0, 0), px(&src, 4, 3));
        let tiny = crop(&src, [2.0, -1.0, 0.0, 0.0]);
        assert_eq!((tiny.width, tiny.height), (1, 1));
    }

    #[test]
    fn warp_crop_resized_keeps_sub_pixel_position() {
        // x channel is 1500 per pixel. A region starting a quarter pixel in, enlarged 8 times:
        // output pixel u samples source x = 0.25 + (u + 0.5) / 8 - 0.5.
        let src = gradient(8, 6);
        let rect = [0.25 / 8.0, 0.0, 2.0 / 8.0, 1.0];
        let out = crop_resized(&src, rect, 16, 6);
        assert_eq!((out.width, out.height), (16, 6));
        for u in [0u32, 7, 15] {
            let x = (0.25 + (u as f64 + 0.5) / 8.0 - 0.5).max(0.0);
            let want = (x * 1500.0).round() as i64;
            assert!((px(&out, u, 2)[0] as i64 - want).abs() <= 1, "u {u}: {} vs {want}", px(&out, u, 2)[0]);
        }
        // A whole-pixel rect at the same size is the same as crop.
        let same = crop_resized(&src, [0.5, 0.5, 0.5, 0.5], 4, 3);
        assert_eq!(same.data, crop(&src, [0.5, 0.5, 0.5, 0.5]).data);
    }
}
