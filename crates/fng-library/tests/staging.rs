use std::fs;
use std::path::{Path, PathBuf};

use fng_library::{ImportTarget, Library, Settings};

fn write(dir: &Path, name: &str, contents: &str) -> PathBuf {
    let p = dir.join(name);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(&p, contents).unwrap();
    p
}

fn library_with_roll(t: &tempfile::TempDir) -> (Library, PathBuf) {
    let lib = Library::open(&t.path().join("lib")).unwrap();
    let src = write(t.path(), "src/a.jpg", "a");
    lib.import(&[src], &ImportTarget::roll("Beach", "Kodak Gold 200")).unwrap();
    let roll_dir = lib.root.join("Rolls").join("Beach");
    (lib, roll_dir)
}

#[test]
fn staging_dir_is_inside_the_root() {
    let t = tempfile::tempdir().unwrap();
    let lib = Library::open(&t.path().join("lib")).unwrap();
    assert_eq!(lib.staging_dir(), lib.root.join(".staging"));
}

#[test]
fn list_rolls_skips_staging_and_dot_folders() {
    let t = tempfile::tempdir().unwrap();
    let (lib, roll_dir) = library_with_roll(&t);
    write(&lib.staging_dir(), "abc/x.dng", "raw");
    // A dot folder among the rolls, even one holding a readable roll.json, is never a roll.
    let hidden = lib.root.join("Rolls").join(".staging");
    fs::create_dir_all(&hidden).unwrap();
    fs::copy(roll_dir.join("roll.json"), hidden.join("roll.json")).unwrap();

    let rolls = lib.list_rolls().unwrap();
    assert_eq!(rolls.len(), 1);
    assert_eq!(rolls[0].name, "Beach");
}

#[test]
fn clear_staging_removes_only_staging() {
    let t = tempfile::tempdir().unwrap();
    let (lib, roll_dir) = library_with_roll(&t);
    write(&lib.staging_dir(), "abc/x.dng", "raw");

    lib.clear_staging().unwrap();

    assert!(!lib.staging_dir().exists());
    assert!(roll_dir.join("Originals").join("a.jpg").is_file());
    assert!(roll_dir.join("roll.json").is_file());
    assert_eq!(lib.list_rolls().unwrap().len(), 1);
}

#[test]
fn clear_staging_without_staging_is_ok() {
    let t = tempfile::tempdir().unwrap();
    let lib = Library::open(&t.path().join("lib")).unwrap();
    assert!(lib.clear_staging().is_ok());
    assert!(lib.root.join("Rolls").is_dir());
}

#[cfg(not(target_os = "ios"))]
#[test]
fn no_default_export_root_off_ios() {
    assert_eq!(Settings::default_export_root(), None);
}
