//! The real model on a real photo: `upright.jpg` (CC0, see `model/NOTICE.md`) and its three
//! turned copies are each judged as the turn that makes them upright.

use fng_engine::warp::{extract_frame, Interp};
use fng_engine::{Geometry, Image16};
use fng_orient::{decide, Orienter};
use image::imageops;

#[test]
fn upright_photo_and_its_turned_copies() {
    let img = image::open(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/upright.jpg")).unwrap().into_rgb8();
    let o = Orienter::shared().unwrap();
    // A copy turned r clockwise needs (360 - r) more to be upright.
    let copies = [(0u16, img.clone()), (90, imageops::rotate90(&img)), (180, imageops::rotate180(&img)), (270, imageops::rotate270(&img))];
    for (r, copy) in copies {
        let (w, h) = copy.dimensions();
        let v = o.judge(copy.as_raw(), w, h).unwrap();
        assert_eq!(decide(&v), Some((360 - r) % 360), "copy turned {r}: {v:?}");
    }
}

/// The engine's `Geometry.rotation` turns the same way as the model's verdict: a copy turned a
/// quarter counterclockwise is judged 90, and extracting it with rotation 90 gives back the
/// upright photo pixel for pixel.
#[test]
fn engine_rotation_undoes_the_verdict() {
    let img = image::open(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/upright.jpg")).unwrap().into_rgb8();
    let ccw = imageops::rotate270(&img);
    let (w, h) = ccw.dimensions();
    let v = Orienter::shared().unwrap().judge(ccw.as_raw(), w, h).unwrap();
    let turn = decide(&v).expect("confident");
    assert_eq!(turn, 90);
    let scan = Image16 { width: w, height: h, data: ccw.as_raw().iter().map(|&b| b as u16 * 257).collect() };
    let out = extract_frame(&scan, &Geometry { inset: 0.0, rotation: turn, ..Geometry::full() }, Interp::Bilinear, None);
    assert_eq!((out.width, out.height), img.dimensions());
    let upright: Vec<u16> = img.as_raw().iter().map(|&b| b as u16 * 257).collect();
    let off = out.data.iter().zip(&upright).filter(|(a, b)| (**a as i32 - **b as i32).abs() > 257).count();
    assert!(off < upright.len() / 100, "{off} of {} values differ", upright.len());
}
