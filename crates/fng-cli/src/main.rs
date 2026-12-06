//! `fng`: command-line front end to the Film Negative Guide engine.

use std::path::{Path, PathBuf};
use std::process::ExitCode;

use clap::{Parser, Subcommand, ValueEnum};
use fng_engine::analyze::analyze_inner;
use fng_engine::convert::convert;
use fng_engine::decode::{decode_file_sized, is_supported, make_proxy, RawSize};
use fng_engine::export::{resize_long_edge, to_jpeg_bytes};
use fng_engine::frame::{detect_frame, Detection};
use fng_engine::warp::{extract_frame, Interp};
use fng_engine::{Adjust, ClipRule, EngineError, FrameStatus, Geometry, Image16, Orientation, Tuning};
use fng_orient::Orienter;

#[derive(Parser)]
#[command(name = "fng", about = "Film Negative Guide command-line tool")]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Clone, Copy, ValueEnum)]
#[value(rename_all = "snake_case")]
enum Rule {
    Offset,
    WidthFraction,
    PixelShare,
}

impl From<Rule> for ClipRule {
    fn from(r: Rule) -> ClipRule {
        match r {
            Rule::Offset => ClipRule::Offset,
            Rule::WidthFraction => ClipRule::WidthFraction,
            Rule::PixelShare => ClipRule::PixelShare,
        }
    }
}

#[derive(Subcommand)]
enum Command {
    /// Draw the detected frame on the scan proxy.
    Detect { input: PathBuf, output: PathBuf },
    /// Convert the detected frame to a positive.
    Convert {
        input: PathBuf,
        output: PathBuf,
        #[arg(long, default_value_t = 0.0, allow_negative_numbers = true)]
        vividness: f32,
        #[arg(long, value_enum, default_value_t = Rule::Offset)]
        rule: Rule,
    },
    /// Detect and convert every supported file in a folder.
    Batch {
        input_dir: PathBuf,
        output_dir: PathBuf,
        #[arg(long, default_value_t = 0.0, allow_negative_numbers = true)]
        vividness: f32,
        #[arg(long, value_enum, default_value_t = Rule::Offset)]
        rule: Rule,
    },
    /// Judge which way up each picture is: prints `<file> <turn> <confidence>` per image,
    /// where turn is the clockwise turn (0, 90, 180, 270) that makes it upright.
    Orient {
        #[arg(required = true)]
        images: Vec<PathBuf>,
    },
}

/// The scan's proxy, its detection and, with `full_output`, the positive at full size.
/// Detection and analysis use a Half decode; Full is decoded only for the written positive.
fn process(
    input: &Path,
    vividness: f32,
    rule: ClipRule,
    full_output: bool,
) -> Result<(Image16, Detection, Option<Image16>), EngineError> {
    let scan = decode_file_sized(input, RawSize::Half)?;
    let proxy = make_proxy(&scan, 1600);
    drop(scan);
    let det = detect_frame(&proxy);
    if !full_output {
        return Ok((proxy, det, None));
    }
    let geom = Geometry {
        corners: det.corners,
        inset: 0.01,
        rotation: 0,
        flip_h: false,
        status: det.status,
        confidence: det.confidence,
        straighten: 0.0,
        flip_v: false,
        orientation: Orientation::Unset,
    };
    let analysis = analyze_inner(&extract_frame(&proxy, &geom, Interp::Bilinear, None), 0.1);
    let adjust = Adjust { vividness, ..Adjust::default() };
    let tuning = Tuning { clip_rule: rule, ..Tuning::default() };
    let full = decode_file_sized(input, RawSize::Full)?;
    let frame = extract_frame(&full, &geom, Interp::Bicubic, None);
    drop(full);
    let positive = convert(&frame, &analysis, &adjust, &tuning);
    Ok((proxy, det, Some(positive)))
}

fn status_word(s: FrameStatus) -> &'static str {
    match s {
        FrameStatus::Auto => "auto",
        _ => "needs_review",
    }
}

fn file_name(p: &Path) -> String {
    p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

fn report(input: &Path, det: &Detection) {
    println!("{}: {} confidence {:.2}", file_name(input), status_word(det.status), det.confidence);
}

fn write_jpeg(img: &Image16, path: &Path) -> Result<(), EngineError> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    std::fs::write(path, to_jpeg_bytes(img, 90))?;
    Ok(())
}

fn put(img: &mut Image16, x: i64, y: i64, c: [u16; 3]) {
    if x < 0 || y < 0 || x >= img.width as i64 || y >= img.height as i64 {
        return;
    }
    let i = ((y as usize) * img.width as usize + x as usize) * 3;
    img.data[i..i + 3].copy_from_slice(&c);
}

fn overlay(proxy: &Image16, det: &Detection) -> Image16 {
    let mut img = proxy.clone();
    let c = if det.status == FrameStatus::Auto { [0, 65535, 0] } else { [65535, 0, 0] };
    let pts: Vec<(f64, f64)> =
        det.corners.iter().map(|p| (p[0] as f64 * img.width as f64, p[1] as f64 * img.height as f64)).collect();
    for i in 0..4 {
        let (a, b) = (pts[i], pts[(i + 1) % 4]);
        let steps = ((b.0 - a.0).abs().max((b.1 - a.1).abs()).ceil() as usize).max(1);
        for s in 0..=steps {
            let t = s as f64 / steps as f64;
            let x = (a.0 + (b.0 - a.0) * t).floor() as i64;
            let y = (a.1 + (b.1 - a.1) * t).floor() as i64;
            for dy in -1..=1 {
                for dx in -1..=1 {
                    put(&mut img, x + dx, y + dy, c);
                }
            }
        }
    }
    img
}

fn contact_sheet(frames: &[Image16]) -> Image16 {
    const CELL: u32 = 400;
    const GAP: u32 = 10;
    const PER_ROW: u32 = 4;
    let n = frames.len() as u32;
    let cols = n.clamp(1, PER_ROW);
    let rows = n.div_ceil(PER_ROW).max(1);
    let width = GAP + cols * (CELL + GAP);
    let height = GAP + rows * (CELL + GAP);
    let bg = 30 * 257;
    let mut sheet = Image16 { width, height, data: vec![bg; (width * height * 3) as usize] };
    for (k, f) in frames.iter().enumerate() {
        let thumb = resize_long_edge(f, CELL);
        let (col, row) = (k as u32 % PER_ROW, k as u32 / PER_ROW);
        let x0 = GAP + col * (CELL + GAP) + (CELL - thumb.width) / 2;
        let y0 = GAP + row * (CELL + GAP) + (CELL - thumb.height) / 2;
        for y in 0..thumb.height {
            let src = (y * thumb.width * 3) as usize;
            let dst = (((y0 + y) * width + x0) * 3) as usize;
            let len = (thumb.width * 3) as usize;
            sheet.data[dst..dst + len].copy_from_slice(&thumb.data[src..src + len]);
        }
    }
    sheet
}

fn run(cli: Cli) -> Result<(), String> {
    match cli.command {
        Command::Detect { input, output } => {
            let (proxy, det, _) = process(&input, 0.0, ClipRule::Offset, false).map_err(|e| e.to_string())?;
            write_jpeg(&overlay(&proxy, &det), &output).map_err(|e| e.to_string())?;
            report(&input, &det);
        }
        Command::Convert { input, output, vividness, rule } => {
            let (_, _, positive) = process(&input, vividness, rule.into(), true).map_err(|e| e.to_string())?;
            let positive = positive.ok_or("no positive")?;
            write_jpeg(&positive, &output).map_err(|e| e.to_string())?;
        }
        Command::Batch { input_dir, output_dir, vividness, rule } => {
            let entries = std::fs::read_dir(&input_dir).map_err(|e| format!("{}: {e}", input_dir.display()))?;
            let mut files: Vec<PathBuf> =
                entries.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.is_file() && is_supported(p)).collect();
            files.sort_by_key(|p| file_name(p));
            let (mut auto, mut review) = (0, 0);
            let mut positives = Vec::new();
            for input in &files {
                let result = process(input, vividness, rule.into(), true).and_then(|(proxy, det, positive)| {
                    let positive = positive.expect("full output requested");
                    let stem = input.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
                    write_jpeg(&overlay(&proxy, &det), &output_dir.join(format!("{stem}.detect.jpg")))?;
                    write_jpeg(&positive, &output_dir.join(format!("{stem}.jpg")))?;
                    Ok((det, resize_long_edge(&positive, 400)))
                });
                match result {
                    Ok((det, positive)) => {
                        report(input, &det);
                        if det.status == FrameStatus::Auto {
                            auto += 1;
                        } else {
                            review += 1;
                        }
                        positives.push(positive);
                    }
                    Err(e) => println!("{}: error {e}", file_name(input)),
                }
            }
            if let Err(e) = write_jpeg(&contact_sheet(&positives), &output_dir.join("contact.jpg")) {
                eprintln!("contact.jpg: {e}");
            }
            println!("{} files, {auto} auto, {review} needs_review", auto + review);
        }
        Command::Orient { images } => {
            let orienter = Orienter::shared()?;
            let mut failed = 0;
            for path in &images {
                let judged = image::open(path).map_err(|e| e.to_string()).and_then(|img| {
                    let rgb = img.into_rgb8();
                    let (w, h) = rgb.dimensions();
                    orienter.judge(rgb.as_raw(), w, h)
                });
                match judged {
                    Ok(v) => println!("{} {} {:.3}", file_name(path), v.turn, v.confidence),
                    Err(e) => {
                        failed += 1;
                        eprintln!("{}: {e}", file_name(path));
                    }
                }
            }
            if failed > 0 {
                return Err(format!("{failed} of {} images could not be judged", images.len()));
            }
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    match run(Cli::parse()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("fng: {e}");
            ExitCode::FAILURE
        }
    }
}
