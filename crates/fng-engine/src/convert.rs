//! Negative-to-positive conversion.

use rayon::prelude::*;

pub use crate::analyze::{levels, Levels};
use crate::analyze::{channel_gains, Analysis};
use crate::{Adjust, Image16, Tuning};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RenderMode {
    Positive,
    Negative,
}

/// The per-channel tone curve from a stored negative value to a positive value.
struct Curve {
    black: [f64; 3],
    white: [f64; 3],
    gains: [f64; 3],
    k: f64,
}

impl Curve {
    fn new(analysis: &Analysis, adjust: &Adjust, tuning: &Tuning) -> Curve {
        let lv = levels(analysis, adjust, tuning);
        Curve {
            black: lv.black.map(|v| v as f64),
            white: lv.white.map(|v| v as f64),
            gains: channel_gains(adjust),
            k: 2f64.powf(-adjust.brightness as f64 / 100.0),
        }
    }

    fn apply(&self, c: usize, s: u16) -> u16 {
        let x = 1.0 - s as f64 / 65535.0;
        let y = ((x - self.black[c]) / (self.white[c] - self.black[c]) * self.gains[c]).clamp(0.0, 1.0);
        (y.powf(self.k) * 65535.0).round() as u16
    }
}

pub fn convert(frame: &Image16, analysis: &Analysis, adjust: &Adjust, tuning: &Tuning) -> Image16 {
    let curve = Curve::new(analysis, adjust, tuning);
    let tables: Vec<Vec<u16>> =
        (0..3).map(|c| (0..65536u32).map(|s| curve.apply(c, s as u16)).collect()).collect();
    let mut data = frame.data.clone();
    data.par_chunks_mut(3 * 4096).for_each(|chunk| {
        for p in chunk.chunks_exact_mut(3) {
            for c in 0..3 {
                p[c] = tables[c][p[c] as usize];
            }
        }
    });
    Image16 { width: frame.width, height: frame.height, data }
}

pub fn render(
    frame: &Image16,
    analysis: &Analysis,
    adjust: &Adjust,
    tuning: &Tuning,
    mode: RenderMode,
    clipping: bool,
) -> Image16 {
    if mode == RenderMode::Negative {
        return frame.clone();
    }
    let mut out = convert(frame, analysis, adjust, tuning);
    if clipping {
        out.data.par_chunks_mut(3 * 4096).for_each(|chunk| {
            for p in chunk.chunks_exact_mut(3) {
                if p.contains(&65535) {
                    p.copy_from_slice(&[65535, 8192, 8192]);
                } else if p.contains(&0) {
                    p.copy_from_slice(&[0, 16384, 65535]);
                }
            }
        });
    }
    out
}

/// Nearest pixel at normalized `x, y`: (negative 0..1, positive 0..255).
pub fn probe(
    frame: &Image16,
    analysis: &Analysis,
    adjust: &Adjust,
    tuning: &Tuning,
    x: f32,
    y: f32,
) -> ([f32; 3], [u8; 3]) {
    let w = frame.width.max(1);
    let h = frame.height.max(1);
    let px = (x.clamp(0.0, 1.0) * (w - 1) as f32).round() as usize;
    let py = (y.clamp(0.0, 1.0) * (h - 1) as f32).round() as usize;
    let i = (py * frame.width as usize + px) * 3;
    let p = &frame.data[i..i + 3];
    let curve = Curve::new(analysis, adjust, tuning);
    let neg = [0, 1, 2].map(|c| p[c] as f32 / 65535.0);
    let pos = [0, 1, 2].map(|c| (curve.apply(c, p[c]) >> 8) as u8);
    (neg, pos)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analyze::{analyze, tests::spread_frame, Analysis};
    use crate::{Adjust, Image16, Tuning};

    /// Tuning with no automatic room, so `lo` maps to 0 and `hi` to 1.
    fn flat() -> Tuning {
        Tuning { white_room: 0.0, black_room: 0.0, ..Tuning::default() }
    }

    fn px(v: [u16; 3]) -> Image16 {
        Image16 { width: 1, height: 1, data: v.to_vec() }
    }

    fn src(x: f32) -> u16 {
        ((1.0 - x) * 65535.0).round() as u16
    }

    fn one(a: &Analysis, adj: &Adjust, x: [f32; 3]) -> [u16; 3] {
        let out = convert(&px([src(x[0]), src(x[1]), src(x[2])]), a, adj, &flat());
        [out.data[0], out.data[1], out.data[2]]
    }

    fn mid(a: &Analysis) -> [f32; 3] {
        [0, 1, 2].map(|c| (a.lo[c] + a.hi[c]) / 2.0)
    }

    #[test]
    fn convert_levels_path_matches_plan() {
        let a = analyze(&spread_frame(), 0.1);
        let l: crate::convert::Levels = crate::convert::levels(&a, &Adjust::default(), &flat());
        assert!(l.white[0] > l.black[0]);
    }

    #[test]
    fn convert_zero_adjust_maps_lo_hi() {
        let a = analyze(&spread_frame(), 0.1);
        let z = Adjust::default();
        let hi = one(&a, &z, a.hi);
        let lo = one(&a, &z, a.lo);
        let m = one(&a, &z, mid(&a));
        for c in 0..3 {
            assert!(hi[c] >= 65535 - 70, "hi {c}: {}", hi[c]);
            assert!(lo[c] <= 70, "lo {c}: {}", lo[c]);
            assert!((m[c] as i32 - 32768).abs() <= 200, "mid {c}: {}", m[c]);
        }
    }

    #[test]
    fn convert_extremes() {
        let a = analyze(&spread_frame(), 0.1);
        let out = convert(&px([65535, 0, 65535]), &a, &Adjust::default(), &flat());
        assert_eq!(out.data, vec![0, 65535, 0]);
        assert_eq!((out.width, out.height), (1, 1));
    }

    #[test]
    fn convert_temperature_tint() {
        let a = analyze(&spread_frame(), 0.1);
        let m = mid(&a);
        let base = one(&a, &Adjust::default(), m);
        let warm = one(&a, &Adjust { temperature: 100.0, ..Default::default() }, m);
        assert!(warm[0] > base[0]);
        assert!(warm[2] < base[2]);
        assert_eq!(warm[1], base[1]);
        let tint = one(&a, &Adjust { tint: 100.0, ..Default::default() }, m);
        assert!(tint[1] < base[1]);
        assert_eq!(tint[0], base[0]);
        assert_eq!(tint[2], base[2]);
    }

    #[test]
    fn convert_brightness() {
        let a = analyze(&spread_frame(), 0.1);
        let m = mid(&a);
        let up = one(&a, &Adjust { brightness: 100.0, ..Default::default() }, m);
        let down = one(&a, &Adjust { brightness: -100.0, ..Default::default() }, m);
        let up_want = 65535.0 * 0.5f64.powf(0.5);
        let down_want = 65535.0 * 0.25;
        for c in 0..3 {
            assert!((up[c] as f64 - up_want).abs() <= 300.0, "up {c}: {}", up[c]);
            assert!((down[c] as f64 - down_want).abs() <= 300.0, "down {c}: {}", down[c]);
        }
    }

    /// The conversion as it stood before exposure.
    fn reference(frame: &Image16, a: &Analysis, adj: &Adjust) -> Vec<u16> {
        let lv = crate::analyze::levels(a, adj, &flat());
        let t = adj.temperature as f64;
        let n = adj.tint as f64;
        let gains = [2f64.powf(t / 200.0), 2f64.powf(-n / 200.0), 2f64.powf(-t / 200.0)];
        let k = 2f64.powf(-(adj.brightness as f64) / 100.0);
        frame
            .data
            .chunks(3)
            .flat_map(|p| {
                (0..3).map(move |c| {
                    let (bl, wh) = (lv.black[c] as f64, lv.white[c] as f64);
                    let x = 1.0 - p[c] as f64 / 65535.0;
                    let y = ((x - bl) / (wh - bl) * gains[c]).clamp(0.0, 1.0);
                    (y.powf(k) * 65535.0).round() as u16
                })
            })
            .collect()
    }

    #[test]
    fn convert_exposure_zero_matches_reference() {
        let f = spread_frame();
        let a = analyze(&f, 0.1);
        for adj in [
            Adjust::default(),
            Adjust { temperature: 40.0, tint: -30.0, brightness: 25.0, vividness: 2.0, ..Default::default() },
        ] {
            assert_eq!(convert(&f, &a, &adj, &flat()).data, reference(&f, &a, &adj));
        }
    }

    #[test]
    fn convert_exposure_gain() {
        let a = analyze(&spread_frame(), 0.1);
        let m = mid(&a);
        let base = one(&a, &Adjust::default(), m);
        let up = one(&a, &Adjust { exposure: 1.0, ..Default::default() }, m);
        let clip = one(&a, &Adjust { exposure: 3.0, ..Default::default() }, m);
        for c in 0..3 {
            let y = base[c] as f64 / 65535.0;
            assert!((y - 0.5).abs() < 0.01, "{c}: {y}");
            let want = y * 2f64.powf(1.0 / 2.2);
            assert!((up[c] as f64 / 65535.0 - want).abs() < 1.0 / 255.0, "{c}: {}", up[c]);
            assert_eq!(clip[c], 65535);
        }
    }

    #[test]
    fn convert_render_negative_is_input() {
        let f = spread_frame();
        let a = analyze(&f, 0.1);
        let out = render(&f, &a, &Adjust::default(), &flat(), RenderMode::Negative, true);
        assert_eq!(out, f);
    }

    #[test]
    fn convert_render_positive_and_clipping() {
        let f = spread_frame();
        let a = analyze(&f, 0.1);
        let z = Adjust::default();
        let t = flat();
        assert_eq!(render(&f, &a, &z, &t, RenderMode::Positive, false), convert(&f, &a, &z, &t));
        let out = render(&px([0, 65535, 0]), &a, &z, &t, RenderMode::Positive, true);
        assert_eq!(out.data, vec![65535, 8192, 8192]);
        let out = render(&px([65535, 65535, 65535]), &a, &z, &t, RenderMode::Positive, true);
        assert_eq!(out.data, vec![0, 16384, 65535]);
        let m = mid(&a);
        let mp = px([src(m[0]), src(m[1]), src(m[2])]);
        let out = render(&mp, &a, &z, &t, RenderMode::Positive, true);
        assert_eq!(out, convert(&mp, &a, &z, &t));
    }

    #[test]
    fn convert_probe() {
        let f = Image16 { width: 2, height: 1, data: vec![0, 65535, 32768, 65535, 0, 65535] };
        let a = analyze(&spread_frame(), 0.1);
        let z = Adjust::default();
        let t = flat();
        let conv = convert(&f, &a, &z, &t);
        let (neg, pos) = probe(&f, &a, &z, &t, 1.0, 0.0);
        assert_eq!(neg, [1.0, 0.0, 1.0]);
        assert_eq!(pos, [(conv.data[3] >> 8) as u8, (conv.data[4] >> 8) as u8, (conv.data[5] >> 8) as u8]);
        let (neg, pos) = probe(&f, &a, &z, &t, -3.0, 9.0);
        assert_eq!(neg, [0.0, 1.0, 32768.0 / 65535.0]);
        assert_eq!(pos, [(conv.data[0] >> 8) as u8, (conv.data[1] >> 8) as u8, (conv.data[2] >> 8) as u8]);
    }

    /// A gray ramp: the same value in all three channels, negative x from 0 to 1.
    fn gray_ramp() -> Image16 {
        let n = 1000usize;
        let data = (0..n).flat_map(|i| [src(i as f32 / (n - 1) as f32); 3]).collect();
        Image16 { width: n as u32, height: 1, data }
    }

    /// Whites and Blacks in the Color panel rely on these directions.
    #[test]
    fn convert_trim_directions_on_gray_ramp() {
        let f = gray_ramp();
        let a = analyze(&f, 0.1);
        let t = flat();
        let share_at_max = |adj: &Adjust, c: usize| {
            let out = convert(&f, &a, adj, &t);
            out.data.chunks(3).filter(|p| p[c] == u16::MAX).count() as f64 / (out.data.len() / 3) as f64
        };
        let darkest = |adj: &Adjust, c: usize| {
            convert(&f, &a, adj, &t).data.chunks(3).map(|p| p[c]).min().unwrap()
        };
        let zero = Adjust::default();
        let lower_white = Adjust { white_trim: [-0.02; 3], ..Default::default() };
        let lower_black = Adjust { black_trim: [-0.02; 3], ..Default::default() };
        for c in 0..3 {
            // A lower white trim clips more of the highlights.
            assert!(share_at_max(&lower_white, c) > share_at_max(&zero, c) + 0.01, "white {c}");
            // A lower black trim lifts the shadows off true black.
            assert_eq!(darkest(&zero, c), 0, "black {c}");
            assert!(darkest(&lower_black, c) > 0, "black {c}");
        }
    }
}
