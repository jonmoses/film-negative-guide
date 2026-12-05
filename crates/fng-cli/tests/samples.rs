//! Real-sample check: run with `FNG_SAMPLES=<folder> cargo test -p fng-cli --test samples -- --ignored --nocapture`.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use assert_cmd::Command;
use fng_engine::decode::{decode_file, make_proxy};
use fng_engine::frame::{detect_frame, Detection, BARE_LIGHT};
use fng_engine::{FrameStatus, Image16};

const ROLLS: [&str; 3] = ["lomography92", "kodakGold200", "MegaExpiredFilm"];

fn inside(q: &[[f64; 2]; 4], x: f64, y: f64) -> bool {
    let mut sign = 0.0;
    for i in 0..4 {
        let (a, b) = (q[i], q[(i + 1) % 4]);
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

fn quad_area(q: &[[f64; 2]; 4]) -> f64 {
    let mut s = 0.0;
    for i in 0..4 {
        let (a, b) = (q[i], q[(i + 1) % 4]);
        s += a[0] * b[1] - b[0] * a[1];
    }
    s.abs() / 2.0
}

fn normalized_quad(d: &Detection) -> [[f64; 2]; 4] {
    d.corners.map(|p| [p[0] as f64, p[1] as f64])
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

fn roll_of(name: &str) -> Option<&'static str> {
    ROLLS.iter().copied().find(|r| name.contains(r))
}

#[test]
#[ignore]
fn samples_detect_and_convert() {
    let samples = PathBuf::from(std::env::var("FNG_SAMPLES").expect("set FNG_SAMPLES"));
    let out_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/fng-samples");
    let _ = std::fs::remove_dir_all(&out_dir);

    let out = Command::cargo_bin("fng").unwrap().arg("batch").arg(&samples).arg(&out_dir).output().unwrap();
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
    print!("{stdout}");
    eprint!("{stderr}");
    assert_eq!(out.status.code(), Some(0), "exit code");
    for line in stdout.lines().chain(stderr.lines()) {
        assert!(!line.contains("error"), "error line: {line}");
    }

    let mut raws: Vec<PathBuf> = std::fs::read_dir(&samples)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("raf")))
        .collect();
    raws.sort();
    assert!(!raws.is_empty(), "no .RAF files in {}", samples.display());
    assert!(out_dir.join("contact.jpg").exists(), "contact.jpg");

    let mut total: BTreeMap<&str, usize> = BTreeMap::new();
    let mut auto: BTreeMap<&str, usize> = BTreeMap::new();
    let mut clean_35: usize = 0;
    let mut failures = Vec::new();
    for raw in &raws {
        let name = raw.file_name().unwrap().to_string_lossy().into_owned();
        let stem = raw.file_stem().unwrap().to_string_lossy().into_owned();
        assert!(out_dir.join(format!("{stem}.jpg")).exists(), "{stem}.jpg");
        assert!(out_dir.join(format!("{stem}.detect.jpg")).exists(), "{stem}.detect.jpg");
        let Some(roll) = roll_of(&name) else { continue };
        let reported_auto = stdout.lines().any(|l| l.starts_with(&format!("{name}: auto")));
        *total.entry(roll).or_default() += 1;
        if reported_auto {
            *auto.entry(roll).or_default() += 1;
        }

        let proxy = make_proxy(&decode_file(raw).unwrap(), 1600);
        let d = detect_frame(&proxy);
        let cover = quad_area(&normalized_quad(&d));
        let bare = bare_inside(&proxy, &d);
        println!("{name}: {:?} confidence {:.2} area {cover:.3} bare {bare} corners {:?}", d.status, d.confidence, d.corners);
        if roll == "MegaExpiredFilm" {
            if bare == 0 {
                clean_35 += 1;
            }
        } else if d.status == FrameStatus::Auto && !(0.30..=0.95).contains(&cover) {
            failures.push(format!("{name}: area {cover:.3} outside 0.30..0.95"));
        }
    }

    for roll in ROLLS {
        println!("{roll}: {} of {} auto", auto.get(roll).copied().unwrap_or(0), total.get(roll).copied().unwrap_or(0));
    }
    assert!(failures.is_empty(), "{failures:#?}");
    for roll in ["lomography92", "kodakGold200"] {
        let (a, n) = (auto.get(roll).copied().unwrap_or(0), total.get(roll).copied().unwrap_or(0));
        assert!(n > 0 && a * 5 >= n * 4, "{roll}: {a} of {n} auto, need 80%");
    }
    let n35 = total.get("MegaExpiredFilm").copied().unwrap_or(0);
    assert!(n35 > 0 && clean_35 * 5 >= n35 * 4, "MegaExpiredFilm: {clean_35} of {n35} free of bare light, need 80%");
}
