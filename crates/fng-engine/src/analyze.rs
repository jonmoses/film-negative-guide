//! Histogram analysis of a frame.

use crate::{Adjust, ClipRule, Image16, Tuning};

const BINS: usize = 1024;

/// hist: 1024 bins of inverted values `x = 1 - v / 65535` per channel.
#[derive(Clone, Debug, PartialEq)]
pub struct Analysis {
    pub hist: [Vec<u32>; 3],
    pub lo: [f32; 3],
    pub hi: [f32; 3],
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Levels {
    pub black: [f32; 3],
    pub white: [f32; 3],
}

pub fn analyze(frame: &Image16, edge_percentile: f32) -> Analysis {
    let mut hist = [vec![0u32; BINS], vec![0u32; BINS], vec![0u32; BINS]];
    for p in frame.data.chunks_exact(3) {
        for c in 0..3 {
            let x = 1.0 - p[c] as f64 / 65535.0;
            let bin = ((x * BINS as f64).floor() as usize).min(BINS - 1);
            hist[c][bin] += 1;
        }
    }
    let mut a = Analysis { hist, lo: [0.0; 3], hi: [0.0; 3] };
    let e = edge_percentile / 100.0;
    for c in 0..3 {
        a.lo[c] = a.quantile(c, e);
        a.hi[c] = a.quantile(c, 1.0 - e);
    }
    a
}

impl Analysis {
    pub fn quantile(&self, channel: usize, q: f32) -> f32 {
        let q = q.clamp(0.0, 1.0) as f64;
        let h = &self.hist[channel];
        let total: u64 = h.iter().map(|&n| n as u64).sum();
        if total == 0 {
            return 0.0;
        }
        let width = 1.0 / BINS as f64;
        if q <= 0.0 {
            let i = h.iter().position(|&n| n > 0).unwrap();
            return (i as f64 * width) as f32;
        }
        if q >= 1.0 {
            let i = h.iter().rposition(|&n| n > 0).unwrap();
            return ((i + 1) as f64 * width) as f32;
        }
        let target = q * total as f64;
        let mut cum = 0u64;
        for (i, &n) in h.iter().enumerate() {
            if n == 0 {
                continue;
            }
            let next = cum + n as u64;
            if next as f64 >= target {
                let frac = ((target - cum as f64) / n as f64).clamp(0.0, 1.0);
                return ((i as f64 + frac) * width) as f32;
            }
            cum = next;
        }
        1.0
    }
}

pub fn levels(analysis: &Analysis, adjust: &Adjust, tuning: &Tuning) -> Levels {
    let v = adjust.vividness / 100.0;
    let e = tuning.edge_percentile / 100.0;
    let mut black = [0.0f32; 3];
    let mut white = [0.0f32; 3];
    for c in 0..3 {
        let (lo, hi) = (analysis.lo[c], analysis.hi[c]);
        let w = hi - lo;
        let (mut wh, mut bl) = match tuning.clip_rule {
            ClipRule::Offset => (hi - v, lo + v),
            ClipRule::WidthFraction => (hi - v * w, lo + v * w),
            ClipRule::PixelShare if v >= 0.0 => {
                (analysis.quantile(c, 1.0 - e - v), analysis.quantile(c, e + v))
            }
            ClipRule::PixelShare => (hi - v * w, lo + v * w),
        };
        if wh - bl < 0.02 {
            let m = (wh + bl) / 2.0;
            bl = m - 0.01;
            wh = m + 0.01;
        }
        black[c] = bl;
        white[c] = wh;
    }
    Levels { black, white }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::{Adjust, ClipRule, Image16, Tuning};

    /// `x` spans 0.20..0.80 red, 0.30..0.70 green, 0.25..0.75 blue, uniformly.
    pub(crate) fn spread_frame() -> Image16 {
        let (w, h) = (1000u32, 100u32);
        let n = (w * h) as usize;
        let ranges = [(0.20f64, 0.80f64), (0.30, 0.70), (0.25, 0.75)];
        let mut data = Vec::with_capacity(n * 3);
        for i in 0..n {
            let t = i as f64 / (n - 1) as f64;
            for (a, b) in ranges {
                let x = a + (b - a) * t;
                data.push(((1.0 - x) * 65535.0).round() as u16);
            }
        }
        Image16 { width: w, height: h, data }
    }

    fn viv(v: f32) -> Adjust {
        Adjust { vividness: v, ..Default::default() }
    }

    fn tuning(rule: ClipRule) -> Tuning {
        Tuning { clip_rule: rule, edge_percentile: 0.1 }
    }

    #[test]
    fn analyze_lo_hi_of_spread_frame() {
        let a = analyze(&spread_frame(), 0.1);
        let lo = [0.20, 0.30, 0.25];
        let hi = [0.80, 0.70, 0.75];
        for c in 0..3 {
            assert!((a.lo[c] - lo[c]).abs() < 0.003, "lo[{c}] = {}", a.lo[c]);
            assert!((a.hi[c] - hi[c]).abs() < 0.003, "hi[{c}] = {}", a.hi[c]);
            assert_eq!(a.hist[c].len(), 1024);
        }
    }

    #[test]
    fn analyze_quantile_median() {
        let a = analyze(&spread_frame(), 0.1);
        assert!((a.quantile(0, 0.5) - 0.5).abs() < 0.003, "{}", a.quantile(0, 0.5));
    }

    #[test]
    fn analyze_quantile_extremes_are_bin_bounds() {
        let a = analyze(&spread_frame(), 0.1);
        let first = (0.20f32 * 1024.0).floor() / 1024.0;
        let last = ((0.80f32 * 1024.0).floor() + 1.0) / 1024.0;
        assert!((a.quantile(0, 0.0) - first).abs() < 1e-6);
        assert!((a.quantile(0, 1.0) - last).abs() < 1e-6);
        assert_eq!(a.quantile(0, -1.0), a.quantile(0, 0.0));
        assert_eq!(a.quantile(0, 2.0), a.quantile(0, 1.0));
    }

    #[test]
    fn analyze_levels_zero_adjust_offset() {
        let a = analyze(&spread_frame(), 0.1);
        let l = levels(&a, &viv(0.0), &tuning(ClipRule::Offset));
        assert_eq!(l.black, a.lo);
        assert_eq!(l.white, a.hi);
    }

    #[test]
    fn analyze_levels_offset_vividness() {
        let a = analyze(&spread_frame(), 0.1);
        let l = levels(&a, &viv(3.0), &tuning(ClipRule::Offset));
        assert!((l.white[0] - (a.hi[0] - 0.03)).abs() < 1e-6);
        assert!((l.white[1] - (a.hi[1] - 0.03)).abs() < 1e-6);
        assert!((l.black[0] - (a.lo[0] + 0.03)).abs() < 1e-6);
        let l = levels(&a, &viv(-2.0), &tuning(ClipRule::Offset));
        assert!((l.white[0] - (a.hi[0] + 0.02)).abs() < 1e-6);
    }

    #[test]
    fn analyze_levels_width_fraction() {
        let a = analyze(&spread_frame(), 0.1);
        let l = levels(&a, &viv(10.0), &tuning(ClipRule::WidthFraction));
        assert!((l.white[0] - 0.74).abs() < 0.004, "{}", l.white[0]);
        assert!((l.white[1] - 0.66).abs() < 0.004, "{}", l.white[1]);
    }

    #[test]
    fn analyze_levels_pixel_share() {
        let f = spread_frame();
        let a = analyze(&f, 0.1);
        let l = levels(&a, &viv(5.0), &tuning(ClipRule::PixelShare));
        assert!((l.white[0] - a.quantile(0, 0.949)).abs() < 0.004);
        let n = f.data.len() / 3;
        let above = f
            .data
            .chunks(3)
            .filter(|p| 1.0 - p[0] as f32 / 65535.0 > l.white[0])
            .count();
        let share = above as f32 / n as f32;
        assert!((share - 0.051).abs() < 0.003, "share {share}");
    }

    #[test]
    fn analyze_levels_pixel_share_negative_matches_width_fraction() {
        let a = analyze(&spread_frame(), 0.1);
        let p = levels(&a, &viv(-2.0), &tuning(ClipRule::PixelShare));
        let w = levels(&a, &viv(-2.0), &tuning(ClipRule::WidthFraction));
        assert_eq!(p, w);
    }

    #[test]
    fn analyze_levels_minimum_gap() {
        let mut a = analyze(&spread_frame(), 0.1);
        a.lo[0] = 0.50;
        a.hi[0] = 0.51;
        let l = levels(&a, &viv(10.0), &tuning(ClipRule::Offset));
        assert!(((l.white[0] - l.black[0]) - 0.02).abs() < 1e-6);
        assert!(((l.white[0] + l.black[0]) / 2.0 - 0.505).abs() < 1e-6);
    }
}
