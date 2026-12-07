//! The orientation network's forward pass: a MobileNetV3 (torchvision layout) with a 4-way head,
//! inference only, f32, one picture at a time. The weight file (`model/orientation.bin`, written by
//! `training/export_blob.py`) carries the layer table and the weights, BatchNorm already folded into
//! each convolution:
//!
//! `b"FNGO"`, then little-endian u32s: version 1, stem channels, last-conv channels, block count,
//! six per block (expanded channels, out channels, kernel, squeeze-excite 0/1, hard-swish 0/1
//! (else ReLU), stride), tensor count, and per tensor its rank, dims and kind; then every tensor's
//! data in order (each convolution's weight and bias, then each fully connected layer's): kind 0
//! is f16 values, kind 1 is one f32 scale per output channel followed by i8 values (value = i8 *
//! scale of its output channel).

#[derive(Clone, Copy, PartialEq)]
enum Act {
    None,
    Relu,
    HardSwish,
}

fn hard_sigmoid(x: f32) -> f32 {
    (x + 3.0).clamp(0.0, 6.0) / 6.0
}

fn activate(v: &mut [f32], act: Act) {
    match act {
        Act::None => {}
        Act::Relu => v.iter_mut().for_each(|x| *x = x.max(0.0)),
        Act::HardSwish => v.iter_mut().for_each(|x| *x *= hard_sigmoid(*x)),
    }
}

/// A feature map, channels first.
struct Map {
    c: usize,
    h: usize,
    w: usize,
    data: Vec<f32>,
}

/// A convolution with its bias; `groups` is 1 or the channel count (depthwise).
struct Conv {
    cin: usize,
    cout: usize,
    k: usize,
    stride: usize,
    depthwise: bool,
    w: Vec<f32>,
    b: Vec<f32>,
}

impl Conv {
    fn run(&self, x: &Map, act: Act) -> Map {
        debug_assert_eq!(x.c, self.cin);
        let p = (self.k - 1) / 2;
        let oh = (x.h + 2 * p - self.k) / self.stride + 1;
        let ow = (x.w + 2 * p - self.k) / self.stride + 1;
        let (ihw, ohw) = (x.h * x.w, oh * ow);
        let mut out = vec![0f32; self.cout * ohw];
        if self.k == 1 && self.stride == 1 && !self.depthwise {
            for co in 0..self.cout {
                let o = &mut out[co * ohw..(co + 1) * ohw];
                o.fill(self.b[co]);
                let wrow = &self.w[co * self.cin..(co + 1) * self.cin];
                for (ci, &wv) in wrow.iter().enumerate() {
                    for (o, &i) in o.iter_mut().zip(&x.data[ci * ihw..(ci + 1) * ihw]) {
                        *o += wv * i;
                    }
                }
            }
        } else {
            let k = self.k;
            let per_out_in = if self.depthwise { 1 } else { self.cin };
            for co in 0..self.cout {
                let o = &mut out[co * ohw..(co + 1) * ohw];
                o.fill(self.b[co]);
                for j in 0..per_out_in {
                    let ci = if self.depthwise { co } else { j };
                    let src = &x.data[ci * ihw..(ci + 1) * ihw];
                    let wk = &self.w[(co * per_out_in + j) * k * k..(co * per_out_in + j + 1) * k * k];
                    for oy in 0..oh {
                        let iy0 = (oy * self.stride) as isize - p as isize;
                        for ky in 0..k {
                            let iy = iy0 + ky as isize;
                            if iy < 0 || iy >= x.h as isize {
                                continue;
                            }
                            let row = &src[iy as usize * x.w..(iy as usize + 1) * x.w];
                            let orow = &mut o[oy * ow..(oy + 1) * ow];
                            for kx in 0..k {
                                let wv = wk[ky * k + kx];
                                // ix = ox * stride + kx - p must lie in 0..w
                                let lo = (p.saturating_sub(kx) + self.stride - 1) / self.stride;
                                let hi = ((x.w + p - kx + self.stride - 1) / self.stride).min(ow);
                                for ox in lo..hi {
                                    orow[ox] += wv * row[ox * self.stride + kx - p];
                                }
                            }
                        }
                    }
                }
            }
        }
        activate(&mut out, act);
        Map { c: self.cout, h: oh, w: ow, data: out }
    }
}

struct Linear {
    cin: usize,
    cout: usize,
    w: Vec<f32>,
    b: Vec<f32>,
}

impl Linear {
    fn run(&self, x: &[f32]) -> Vec<f32> {
        (0..self.cout).map(|o| self.b[o] + self.w[o * self.cin..(o + 1) * self.cin].iter().zip(x).map(|(w, x)| w * x).sum::<f32>()).collect()
    }
}

struct Block {
    expand: Option<Conv>,
    dw: Conv,
    se: Option<(Linear, Linear)>,
    project: Conv,
    act: Act,
    residual: bool,
}

pub struct Net {
    stem: Conv,
    blocks: Vec<Block>,
    last: Conv,
    /// Fully connected head: hard-swish between layers, none after the last.
    head: Vec<Linear>,
}

fn f16_to_f32(h: u16) -> f32 {
    let sign = ((h >> 15) as u32) << 31;
    let exp = ((h >> 10) & 0x1f) as u32;
    let man = (h & 0x3ff) as u32;
    let bits = match (exp, man) {
        (0, 0) => sign,
        (0, m) => {
            // subnormal: normalize
            let shift = m.leading_zeros() - 21;
            sign | ((113 - shift) << 23) | (((m << shift) & 0x3ff) << 13)
        }
        (31, m) => sign | 0x7f80_0000 | (m << 13),
        (e, m) => sign | ((e + 112) << 23) | (m << 13),
    };
    f32::from_bits(bits)
}

/// Reads the weight file's tensors in order, checking each shape.
struct Reader {
    stem: usize,
    last: usize,
    /// (expanded, out, kernel, squeeze-excite, hard-swish, stride)
    blocks: Vec<(usize, usize, usize, bool, bool, usize)>,
    shapes: Vec<Vec<usize>>,
    values: Vec<f32>,
    next: usize,
    offset: usize,
}

impl Reader {
    fn new(bytes: &[u8]) -> Result<Reader, String> {
        let u32_at = |i: usize| -> Result<usize, String> {
            bytes.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize).ok_or_else(|| "weights: truncated header".to_string())
        };
        if bytes.get(0..4) != Some(b"FNGO") || u32_at(4)? != 1 {
            return Err("weights: not an FNGO v1 file".into());
        }
        let (stem, last, nb) = (u32_at(8)?, u32_at(12)?, u32_at(16)?);
        let mut at = 20;
        let mut blocks = Vec::with_capacity(nb);
        for _ in 0..nb {
            let v: Vec<usize> = (0..6).map(|i| u32_at(at + 4 * i)).collect::<Result<_, _>>()?;
            if v[2] % 2 == 0 || v[5] == 0 {
                return Err("weights: bad block table".into());
            }
            blocks.push((v[0], v[1], v[2], v[3] != 0, v[4] != 0, v[5]));
            at += 24;
        }
        let n = u32_at(at)?;
        at += 4;
        let mut shapes = Vec::with_capacity(n);
        let mut kinds = Vec::with_capacity(n);
        for _ in 0..n {
            let nd = u32_at(at)?;
            at += 4;
            let mut dims = Vec::with_capacity(nd);
            for _ in 0..nd {
                dims.push(u32_at(at)?);
                at += 4;
            }
            kinds.push(u32_at(at)?);
            at += 4;
            shapes.push(dims);
        }
        let mut values = Vec::new();
        for (dims, kind) in shapes.iter().zip(&kinds) {
            let len: usize = dims.iter().product();
            match kind {
                0 => {
                    let raw = bytes.get(at..at + 2 * len).ok_or_else(|| "weights: truncated data".to_string())?;
                    values.extend(raw.chunks_exact(2).map(|c| f16_to_f32(u16::from_le_bytes([c[0], c[1]]))));
                    at += 2 * len;
                }
                1 if !dims.is_empty() && dims[0] > 0 => {
                    let rows = dims[0];
                    let raw = bytes.get(at..at + 4 * rows + len).ok_or_else(|| "weights: truncated data".to_string())?;
                    let (scales, q) = raw.split_at(4 * rows);
                    let scales: Vec<f32> = scales.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
                    let per_row = len / rows;
                    values.extend(q.iter().enumerate().map(|(i, &v)| v as i8 as f32 * scales[i / per_row]));
                    at += 4 * rows + len;
                }
                _ => return Err(format!("weights: unknown tensor kind {kind}")),
            }
        }
        if at != bytes.len() {
            return Err("weights: wrong data length".into());
        }
        Ok(Reader { stem, last, blocks, shapes, values, next: 0, offset: 0 })
    }

    fn take(&mut self, shape: &[usize]) -> Result<Vec<f32>, String> {
        let got = self.shapes.get(self.next).ok_or_else(|| "weights: too few tensors".to_string())?;
        if got.as_slice() != shape {
            return Err(format!("weights: tensor {} is {:?}, expected {:?}", self.next, got, shape));
        }
        let len: usize = shape.iter().product();
        let v = self.values[self.offset..self.offset + len].to_vec();
        self.next += 1;
        self.offset += len;
        Ok(v)
    }

    fn conv(&mut self, cin: usize, cout: usize, k: usize, stride: usize, depthwise: bool) -> Result<Conv, String> {
        let w = self.take(&[cout, if depthwise { 1 } else { cin }, k, k])?;
        let b = self.take(&[cout])?;
        Ok(Conv { cin, cout, k, stride, depthwise, w, b })
    }

    /// A 1x1 convolution on a pooled vector (squeeze-excite) or a fully connected layer. The
    /// squeeze width is read from the file.
    fn linear(&mut self, cin: usize, cout: Option<usize>, conv: bool) -> Result<Linear, String> {
        let cout = match cout {
            Some(c) => c,
            None => *self.shapes.get(self.next).and_then(|s| s.first()).ok_or_else(|| "weights: too few tensors".to_string())?,
        };
        let w = if conv { self.take(&[cout, cin, 1, 1])? } else { self.take(&[cout, cin])? };
        let b = self.take(&[cout])?;
        Ok(Linear { cin, cout, w, b })
    }
}

impl Net {
    pub fn from_bytes(bytes: &[u8]) -> Result<Net, String> {
        let mut r = Reader::new(bytes)?;
        let stem = r.conv(3, r.stem, 3, 2, false)?;
        let mut cin = r.stem;
        let mut blocks = Vec::new();
        for (exp, out, k, se, hs, stride) in r.blocks.clone() {
            let expand = if exp != cin { Some(r.conv(cin, exp, 1, 1, false)?) } else { None };
            let dw = r.conv(exp, exp, k, stride, true)?;
            let se = if se {
                let fc1 = r.linear(exp, None, true)?;
                let fc2 = r.linear(fc1.cout, Some(exp), true)?;
                Some((fc1, fc2))
            } else {
                None
            };
            let project = r.conv(exp, out, 1, 1, false)?;
            blocks.push(Block { expand, dw, se, project, act: if hs { Act::HardSwish } else { Act::Relu }, residual: stride == 1 && cin == out });
            cin = out;
        }
        let last = r.conv(cin, r.last, 1, 1, false)?;
        let mut head: Vec<Linear> = Vec::new();
        while r.next < r.shapes.len() {
            let cin = head.last().map_or(r.last, |l| l.cout);
            head.push(r.linear(cin, None, false)?);
        }
        if head.is_empty() {
            return Err("weights: no fully connected layer".into());
        }
        Ok(Net { stem, blocks, last, head })
    }

    /// Logits for one input, `[3, side, side]` flattened channels first.
    pub fn run(&self, input: &[f32], side: usize) -> Vec<f32> {
        let mut x = self.stem.run(&Map { c: 3, h: side, w: side, data: input.to_vec() }, Act::HardSwish);
        for b in &self.blocks {
            let mut y = match &b.expand {
                Some(e) => e.run(&x, b.act),
                None => Map { c: x.c, h: x.h, w: x.w, data: x.data.clone() },
            };
            y = b.dw.run(&y, b.act);
            if let Some((fc1, fc2)) = &b.se {
                let hw = y.h * y.w;
                let pooled: Vec<f32> = y.data.chunks_exact(hw).map(|c| c.iter().sum::<f32>() / hw as f32).collect();
                let mut s = fc1.run(&pooled);
                activate(&mut s, Act::Relu);
                let s = fc2.run(&s);
                for (c, chunk) in y.data.chunks_exact_mut(hw).enumerate() {
                    let g = hard_sigmoid(s[c]);
                    chunk.iter_mut().for_each(|v| *v *= g);
                }
            }
            let mut z = b.project.run(&y, Act::None);
            if b.residual {
                z.data.iter_mut().zip(&x.data).for_each(|(a, b)| *a += b);
            }
            x = z;
        }
        let x = self.last.run(&x, Act::HardSwish);
        let hw = x.h * x.w;
        let pooled: Vec<f32> = x.data.chunks_exact(hw).map(|c| c.iter().sum::<f32>() / hw as f32).collect();
        let mut h = pooled;
        for (i, l) in self.head.iter().enumerate() {
            if i > 0 {
                activate(&mut h, Act::HardSwish);
            }
            h = l.run(&h);
        }
        h
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn f16_values() {
        assert_eq!(f16_to_f32(0x3c00), 1.0);
        assert_eq!(f16_to_f32(0xc000), -2.0);
        assert_eq!(f16_to_f32(0x3555), 0.333_251_95);
        assert_eq!(f16_to_f32(0x0001), 5.960_464_5e-8);
        assert_eq!(f16_to_f32(0x0000), 0.0);
        assert_eq!(f16_to_f32(0x7bff), 65504.0);
    }

    #[test]
    fn refuses_a_foreign_file() {
        assert!(Net::from_bytes(b"not a weight file").is_err());
        assert!(Net::from_bytes(&[]).is_err());
    }
}
