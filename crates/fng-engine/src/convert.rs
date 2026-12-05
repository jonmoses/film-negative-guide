//! Negative-to-positive conversion.

use rayon::prelude::*;

pub use crate::analyze::{levels, Levels};
use crate::analyze::Analysis;
use crate::{Adjust, Image16, Tuning};

pub fn convert(frame: &Image16, analysis: &Analysis, adjust: &Adjust, tuning: &Tuning) -> Image16 {
    let lv = levels(analysis, adjust, tuning);
    let t = adjust.temperature as f64;
    let n = adjust.tint as f64;
    let b = adjust.brightness as f64;
    let gains = [2f64.powf(t / 200.0), 2f64.powf(-n / 200.0), 2f64.powf(-t / 200.0)];
    let k = 2f64.powf(-b / 100.0);
    let tables: Vec<Vec<u16>> = (0..3)
        .map(|c| {
            let black = lv.black[c] as f64;
            let white = lv.white[c] as f64;
            (0..65536u32)
                .map(|s| {
                    let x = 1.0 - s as f64 / 65535.0;
                    let y = ((x - black) / (white - black) * gains[c]).clamp(0.0, 1.0);
                    (y.powf(k) * 65535.0).round() as u16
                })
                .collect()
        })
        .collect();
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analyze::{analyze, tests::spread_frame, Analysis};
    use crate::{Adjust, Image16, Tuning};

    fn px(v: [u16; 3]) -> Image16 {
        Image16 { width: 1, height: 1, data: v.to_vec() }
    }

    fn src(x: f32) -> u16 {
        ((1.0 - x) * 65535.0).round() as u16
    }

    fn one(a: &Analysis, adj: &Adjust, x: [f32; 3]) -> [u16; 3] {
        let out = convert(&px([src(x[0]), src(x[1]), src(x[2])]), a, adj, &Tuning::default());
        [out.data[0], out.data[1], out.data[2]]
    }

    fn mid(a: &Analysis) -> [f32; 3] {
        [0, 1, 2].map(|c| (a.lo[c] + a.hi[c]) / 2.0)
    }

    #[test]
    fn convert_levels_path_matches_plan() {
        let a = analyze(&spread_frame(), 0.1);
        let l: crate::convert::Levels = crate::convert::levels(&a, &Adjust::default(), &Tuning::default());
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
        let out = convert(&px([65535, 0, 65535]), &a, &Adjust::default(), &Tuning::default());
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
}
