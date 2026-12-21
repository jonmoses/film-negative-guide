use std::fs;
use std::path::{Path, PathBuf};

use fng_engine::{ClipRule, ExportFormat, ExportPreset, Tuning};
use fng_library::{sanitize, ImportTarget, Library, LibraryError, RollInfo, RollKind, Settings};

fn write(dir: &Path, name: &str, contents: &str) -> PathBuf {
    let p = dir.join(name);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(&p, contents).unwrap();
    p
}

fn roll_target(name: &str) -> ImportTarget {
    ImportTarget::roll(name, "Kodak Gold 200")
}

fn no_tmp_files(dir: &Path) -> bool {
    fs::read_dir(dir)
        .unwrap()
        .all(|e| !e.unwrap().file_name().to_string_lossy().ends_with(".tmp"))
}

#[test]
fn open_creates_folders_and_is_idempotent() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("lib");
    Library::open(&root).unwrap();
    assert!(root.join("Rolls").is_dir());
    assert!(root.join("Frames").is_dir());
    assert!(root.join(".cache").is_dir());
    Library::open(&root).unwrap();
}

#[test]
fn import_roll_copies_originals() {
    let t = tempfile::tempdir().unwrap();
    let src = t.path().join("src");
    let a = write(&src, "a.RAF", "raw a");
    let b = write(&src, "b.tif", "tif b");
    let lib = Library::open(&t.path().join("lib")).unwrap();
    let res = lib.import(&[a.clone(), b.clone()], &roll_target("Gold 200")).unwrap();
    let dir = lib.root.join("Rolls/Gold 200");
    assert!(dir.join("Originals/a.RAF").is_file());
    assert!(dir.join("Originals/b.tif").is_file());
    let json = fs::read_to_string(dir.join("roll.json")).unwrap();
    assert!(json.contains("\"schema\": 1"));
    assert_eq!(res.new_frame_ids.len(), 2);
    assert_eq!(res.roll.frames.len(), 2);
    assert_eq!(res.roll.kind, RollKind::Roll);
    assert_eq!(fs::read_to_string(&a).unwrap(), "raw a");
    assert_eq!(fs::read_to_string(&b).unwrap(), "tif b");
}

#[test]
fn second_roll_with_same_name_gets_suffix_and_list_is_newest_first() {
    let t = tempfile::tempdir().unwrap();
    let src = t.path().join("src");
    let a = write(&src, "a.jpg", "a");
    let lib = Library::open(&t.path().join("lib")).unwrap();
    let first = lib.import(&[a.clone()], &roll_target("Gold 200")).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(20));
    let second = lib.import(&[a.clone()], &roll_target("Gold 200")).unwrap();
    assert!(lib.root.join("Rolls/Gold 200 2").is_dir());
    let list = lib.list_rolls().unwrap();
    assert_eq!(list.len(), 2);
    assert_eq!(list[0].id, second.roll.id);
    assert_eq!(list[1].id, first.roll.id);
}

#[test]
fn roll_name_is_sanitized_for_folder_only() {
    let t = tempfile::tempdir().unwrap();
    let a = write(&t.path().join("src"), "a.jpg", "a");
    let lib = Library::open(&t.path().join("lib")).unwrap();
    let res = lib.import(&[a], &roll_target("Trip: July/Aug")).unwrap();
    assert!(lib.root.join("Rolls/Trip- July-Aug").is_dir());
    assert_eq!(lib.roll_dir(&res.roll.id).unwrap(), lib.root.join("Rolls/Trip- July-Aug"));
    let roll = lib.load_roll(&res.roll.id).unwrap();
    assert_eq!(roll.name, "Trip: July/Aug");
}

#[test]
fn import_folder_expands_sorted_and_skips_unsupported() {
    let t = tempfile::tempdir().unwrap();
    let folder = t.path().join("scans");
    write(&folder, "2.png", "2");
    write(&folder, "1.jpg", "1");
    let notes = write(&folder, "notes.txt", "n");
    let lib = Library::open(&t.path().join("lib")).unwrap();
    let res = lib.import(&[folder], &roll_target("Folder")).unwrap();
    assert_eq!(res.roll.frames.len(), 2);
    assert_eq!(res.roll.frames[0].file_name, "1.jpg");
    assert_eq!(res.roll.frames[1].file_name, "2.png");
    assert_eq!(res.new_frame_ids, vec![res.roll.frames[0].id.clone(), res.roll.frames[1].id.clone()]);
    assert_eq!(res.skipped, vec![notes.to_string_lossy().to_string()]);
}

#[test]
fn loose_import_dedupes_file_names() {
    let t = tempfile::tempdir().unwrap();
    let x = write(&t.path().join("x"), "a.jpg", "x");
    let y = write(&t.path().join("y"), "a.jpg", "y");
    let lib = Library::open(&t.path().join("lib")).unwrap();
    let res = lib.import(&[x, y], &ImportTarget::Loose).unwrap();
    assert_eq!(res.roll.id, "loose");
    assert_eq!(res.roll.kind, RollKind::Loose);
    let names: Vec<_> = res.roll.frames.iter().map(|f| f.file_name.clone()).collect();
    assert_eq!(names, vec!["a.jpg", "a-2.jpg"]);
    assert_eq!(fs::read_to_string(lib.root.join("Frames/Originals/a.jpg")).unwrap(), "x");
    assert_eq!(fs::read_to_string(lib.root.join("Frames/Originals/a-2.jpg")).unwrap(), "y");
}

#[test]
fn import_with_nothing_supported_creates_nothing() {
    let t = tempfile::tempdir().unwrap();
    let notes = write(&t.path().join("src"), "notes.txt", "n");
    let lib = Library::open(&t.path().join("lib")).unwrap();
    let err = lib.import(&[notes], &roll_target("Empty")).unwrap_err();
    assert!(matches!(err, LibraryError::Invalid(_)));
    assert_eq!(fs::read_dir(lib.root.join("Rolls")).unwrap().count(), 0);
}

#[test]
fn list_rolls_shows_loose_first_only_with_frames() {
    let t = tempfile::tempdir().unwrap();
    let lib = Library::open(&t.path().join("lib")).unwrap();
    assert!(lib.list_rolls().unwrap().is_empty());
    let a = write(&t.path().join("src"), "a.jpg", "a");
    let b = write(&t.path().join("src"), "b.jpg", "b");
    lib.import(&[a], &roll_target("Roll")).unwrap();
    lib.import(&[b], &ImportTarget::Loose).unwrap();
    let list = lib.list_rolls().unwrap();
    assert_eq!(list[0].id, "loose");
    assert_eq!(list[0].frame_count, 1);
    assert_eq!(list[0].name, "Loose Frames");
    assert_eq!(list.len(), 2);
}

#[test]
fn save_roll_persists_and_leaves_no_tmp() {
    let t = tempfile::tempdir().unwrap();
    let a = write(&t.path().join("src"), "a.jpg", "a");
    let lib = Library::open(&t.path().join("lib")).unwrap();
    let mut roll = lib.import(&[a], &roll_target("Save")).unwrap().roll;
    roll.frames[0].adjust.vividness = 3.0;
    lib.save_roll(&roll).unwrap();
    let loaded = lib.load_roll(&roll.id).unwrap();
    assert_eq!(loaded.frames[0].adjust.vividness, 3.0);
    assert!(no_tmp_files(&lib.roll_dir(&roll.id).unwrap()));
}

fn info(name: &str) -> RollInfo {
    RollInfo {
        name: name.to_string(),
        film_stock: "Portra 400".to_string(),
        iso: Some(400),
        shot_on: Some("2026-10-03".to_string()),
        dev_notes: "Pushed one stop, C-41 at home".to_string(),
    }
}

#[test]
fn set_roll_info_keeps_folder_and_updates_summary() {
    let t = tempfile::tempdir().unwrap();
    let a = write(&t.path().join("src"), "a.jpg", "a");
    let lib = Library::open(&t.path().join("lib")).unwrap();
    let roll = lib.import(&[a], &roll_target("Old")).unwrap().roll;
    let updated = lib.set_roll_info(&roll.id, &info("  New ")).unwrap();
    assert_eq!(updated.name, "New");
    assert_eq!(updated.film_stock, "Portra 400");
    assert_eq!(updated.iso, Some(400));
    assert_eq!(updated.shot_on.as_deref(), Some("2026-10-03"));
    assert_eq!(updated.dev_notes, "Pushed one stop, C-41 at home");
    assert_eq!(lib.load_roll(&roll.id).unwrap(), updated);
    let s = &lib.list_rolls().unwrap()[0];
    assert_eq!(s.name, "New");
    assert_eq!(s.film_stock, "Portra 400");
    assert_eq!((s.iso, s.shot_on.as_deref(), s.dev_notes.as_str()), (Some(400), Some("2026-10-03"), "Pushed one stop, C-41 at home"));
    assert!(lib.root.join("Rolls/Old").is_dir());
    assert!(!lib.root.join("Rolls/New").exists());
    assert!(no_tmp_files(&lib.root.join("Rolls/Old")));
    assert!(matches!(lib.set_roll_info("loose", &info("X")), Err(LibraryError::Invalid(_))));
}

#[test]
fn set_roll_info_refuses_bad_labels_with_a_message() {
    let t = tempfile::tempdir().unwrap();
    let a = write(&t.path().join("src"), "a.jpg", "a");
    let lib = Library::open(&t.path().join("lib")).unwrap();
    let roll = lib.import(&[a], &roll_target("Keep")).unwrap().roll;
    let cases = [
        (RollInfo { name: "   ".into(), ..info("x") }, "Roll title is required"),
        (RollInfo { iso: Some(0), ..info("x") }, "ISO must be between 1 and 102400"),
        (RollInfo { iso: Some(102_401), ..info("x") }, "ISO must be between 1 and 102400"),
        (RollInfo { shot_on: Some("tomorrow".into()), ..info("x") }, "Date shot must be a date (YYYY-MM-DD)"),
        (RollInfo { shot_on: Some("2026-02-30".into()), ..info("x") }, "Date shot must be a date (YYYY-MM-DD)"),
        (RollInfo { dev_notes: "n".repeat(4001), ..info("x") }, "Development notes can be at most 4000 characters"),
    ];
    for (bad, message) in cases {
        match lib.set_roll_info(&roll.id, &bad) {
            Err(LibraryError::Invalid(m)) => assert_eq!(m, message),
            other => panic!("expected refusal for {bad:?}, got {other:?}"),
        }
    }
    assert_eq!(lib.load_roll(&roll.id).unwrap(), roll);
    // The limits themselves are allowed; an empty date counts as none.
    let ok = RollInfo { iso: Some(102_400), shot_on: Some("".into()), dev_notes: "n".repeat(4000), ..info("x") };
    let saved = lib.set_roll_info(&roll.id, &ok).unwrap();
    assert_eq!(saved.shot_on, None);
}

#[test]
fn import_as_roll_stores_all_five_labels() {
    let t = tempfile::tempdir().unwrap();
    let a = write(&t.path().join("src"), "a.jpg", "a");
    let lib = Library::open(&t.path().join("lib")).unwrap();
    let target = ImportTarget::Roll {
        name: "Coast".into(),
        film_stock: "Ektar 100".into(),
        iso: Some(100),
        shot_on: Some("2026-09-14".into()),
        dev_notes: "Lab: Carmencita".into(),
    };
    let roll = lib.import(&[a.clone()], &target).unwrap().roll;
    let loaded = lib.load_roll(&roll.id).unwrap();
    assert_eq!(loaded.name, "Coast");
    assert_eq!(loaded.film_stock, "Ektar 100");
    assert_eq!(loaded.iso, Some(100));
    assert_eq!(loaded.shot_on.as_deref(), Some("2026-09-14"));
    assert_eq!(loaded.dev_notes, "Lab: Carmencita");
    let json = fs::read_to_string(lib.root.join("Rolls/Coast/roll.json")).unwrap();
    assert!(json.contains("\"iso\": 100"));

    // Bad labels refuse the import before anything is copied.
    let bad = ImportTarget::Roll {
        name: "Bad".into(),
        film_stock: String::new(),
        iso: Some(0),
        shot_on: None,
        dev_notes: String::new(),
    };
    assert!(matches!(lib.import(&[a], &bad), Err(LibraryError::Invalid(_))));
    assert!(!lib.root.join("Rolls/Bad").exists());
}

#[test]
fn roll_json_without_labels_loads_with_none() {
    let t = tempfile::tempdir().unwrap();
    let a = write(&t.path().join("src"), "a.jpg", "a");
    let lib = Library::open(&t.path().join("lib")).unwrap();
    let roll = lib.import(&[a], &roll_target("Old file")).unwrap().roll;
    let path = lib.root.join("Rolls/Old file/roll.json");
    let mut value: serde_json::Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
    let map = value.as_object_mut().unwrap();
    for key in ["iso", "shot_on", "dev_notes"] {
        assert!(map.remove(key).is_some());
    }
    fs::write(&path, serde_json::to_string(&value).unwrap()).unwrap();
    let loaded = lib.load_roll(&roll.id).unwrap();
    assert_eq!((loaded.iso, loaded.shot_on, loaded.dev_notes.as_str()), (None, None, ""));
}

#[test]
fn load_unknown_roll_is_not_found() {
    let t = tempfile::tempdir().unwrap();
    let lib = Library::open(&t.path().join("lib")).unwrap();
    assert!(matches!(lib.load_roll("nope"), Err(LibraryError::NotFound(id)) if id == "nope"));
    let loose = lib.load_roll("loose").unwrap();
    assert!(loose.frames.is_empty());
}

#[test]
fn settings_defaults_and_round_trip() {
    let t = tempfile::tempdir().unwrap();
    let path = t.path().join("cfg/config.json");
    let s = Settings::load_from(&path);
    assert_eq!(s.library_root, Settings::default_library_root());
    assert_eq!(s.tuning, Tuning::default());
    assert!(s.export_presets.is_empty());
    let root = Settings::default_library_root();
    assert!(root.ends_with("Invertr") || root.ends_with("Film Negative Guide"));
    assert!(Settings::default_path().ends_with("com.filmnegativeguide.fng/config.json"));

    let saved = Settings {
        library_root: t.path().join("lib"),
        tuning: Tuning { clip_rule: ClipRule::PixelShare, edge_percentile: 0.2, ..Tuning::default() },
        export_presets: vec![ExportPreset {
            name: "Mine".into(),
            builtin: false,
            format: ExportFormat::Jpeg,
            bit_depth: 8,
            quality: 90,
            long_edge: Some(3000),
            naming: "{name}".into(),
        }],
        bookmarks: Default::default(),
    };
    saved.save_to(&path).unwrap();
    assert_eq!(Settings::load_from(&path), saved);
    assert!(no_tmp_files(path.parent().unwrap()));
}

#[test]
fn paths() {
    let t = tempfile::tempdir().unwrap();
    let lib = Library::open(&t.path().join("lib")).unwrap();
    assert!(lib.proxy_path("r", "f").ends_with(".cache/r/f.tif"));
    let a = write(&t.path().join("src"), "a.jpg", "a");
    let roll = lib.import(&[a], &roll_target("P")).unwrap().roll;
    let dir = lib.roll_dir(&roll.id).unwrap();
    assert_eq!(lib.original_path(&roll.id, &roll.frames[0]).unwrap(), dir.join("Originals/a.jpg"));
    let ex = lib.export_dir(&roll.id, "Full/Size").unwrap();
    assert_eq!(ex, dir.join("Exports/Full-Size"));
    assert!(!ex.exists());
}

#[test]
fn import_with_reports_copy_progress() {
    let src = tempfile::tempdir().unwrap();
    let lib_dir = tempfile::tempdir().unwrap();
    let lib = Library::open(lib_dir.path()).unwrap();
    let files: Vec<PathBuf> =
        ["a.jpg", "b.png", "c.tif"].iter().map(|n| write(src.path(), n, "x")).collect();
    let mut calls = Vec::new();
    lib.import_with(&files, &roll_target("Progress"), &mut |d: usize, t: usize, n: &str| {
        calls.push((d, t, n.to_string()))
    })
    .unwrap();
    assert_eq!(
        calls,
        vec![(1, 3, "a.jpg".to_string()), (2, 3, "b.png".to_string()), (3, 3, "c.tif".to_string())]
    );
}

#[test]
fn roll_summary_counts() {
    let src = tempfile::tempdir().unwrap();
    let lib_dir = tempfile::tempdir().unwrap();
    let lib = Library::open(lib_dir.path()).unwrap();
    let files = vec![
        write(src.path(), "a.jpg", "1"),
        write(src.path(), "b.jpg", "22"),
        write(src.path(), "c.jpg", "333"),
        write(src.path(), "d.jpg", "4444"),
    ];
    let mut roll = lib.import(&files, &roll_target("Counts")).unwrap().roll;
    let s = lib.list_rolls().unwrap().into_iter().find(|s| s.id == roll.id).unwrap();
    assert_eq!(s.scanned_at, roll.created_at);

    // a: pending. b: needs review. c: adjusted. d: exported.
    for f in roll.frames.iter_mut().skip(1) {
        f.width = 100;
        f.height = 80;
        f.geometry.status = fng_engine::FrameStatus::Auto;
    }
    roll.frames[1].geometry.status = fng_engine::FrameStatus::NeedsReview;
    roll.frames[2].adjust.vividness = 1.0;
    roll.frames[3].exported_at = Some("2026-12-05T00:00:00Z".to_string());
    roll.frames[2].meta =
        Some(fng_engine::ScanMeta { taken_at: Some("2026-11-02T10:00:00Z".to_string()), ..Default::default() });
    roll.frames[3].meta =
        Some(fng_engine::ScanMeta { taken_at: Some("2026-11-01T10:00:00Z".to_string()), ..Default::default() });
    lib.save_roll(&roll).unwrap();

    let s = lib.list_rolls().unwrap().into_iter().find(|s| s.id == roll.id).unwrap();
    assert_eq!((s.pending, s.needs_review, s.adjusted, s.exported), (1, 1, 1, 1));
    let ids: Vec<String> = roll.frames[1..].iter().map(|f| f.id.clone()).collect();
    assert_eq!(s.cover_frame_ids, ids);
    assert_eq!(s.disk_bytes, 10);
    assert_eq!(s.scanned_at, "2026-11-01T10:00:00Z");
}

#[test]
fn save_replaces_a_config_another_handle_holds_open() {
    let t = tempfile::tempdir().unwrap();
    let path = t.path().join("config.json");
    let first = Settings { library_root: t.path().join("one"), ..Settings::default() };
    first.save_to(&path).unwrap();
    // A reader still holds the old file open (on Windows, std opens with delete sharing).
    let held = fs::File::open(&path).unwrap();
    let second = Settings { library_root: t.path().join("two"), ..Settings::default() };
    second.save_to(&path).unwrap();
    second.save_to(&path).unwrap();
    drop(held);
    assert_eq!(Settings::load_from(&path), second);
    assert!(no_tmp_files(t.path()));
}

#[test]
fn library_under_a_non_ascii_folder_imports_and_lists() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("Zoë Ünïcødé 写真").join("Film Negative Guide");
    let a = write(&t.path().join("Søren's scans"), "négatif 1.jpg", "a");
    let lib = Library::open(&root).unwrap();
    let res = lib.import(&[a], &roll_target("Été à Kyōto")).unwrap();
    assert!(root.join("Rolls").join("Été à Kyōto").join("Originals").join("négatif 1.jpg").is_file());
    let list = lib.list_rolls().unwrap();
    assert_eq!(list[0].name, "Été à Kyōto");
    assert_eq!(lib.load_roll(&res.roll.id).unwrap().frames[0].file_name, "négatif 1.jpg");
}

#[test]
fn roll_named_like_a_windows_device_gets_a_usable_folder() {
    let t = tempfile::tempdir().unwrap();
    let a = write(&t.path().join("src"), "a.jpg", "a");
    let lib = Library::open(&t.path().join("lib")).unwrap();
    let res = lib.import(&[a.clone()], &roll_target("aux")).unwrap();
    assert_eq!(lib.roll_dir(&res.roll.id).unwrap(), lib.root.join("Rolls").join("aux-"));
    let res = lib.import(&[a], &roll_target("Trip...")).unwrap();
    assert_eq!(lib.roll_dir(&res.roll.id).unwrap(), lib.root.join("Rolls").join("Trip"));
    assert_eq!(sanitize(".."), "Untitled Roll");
}
