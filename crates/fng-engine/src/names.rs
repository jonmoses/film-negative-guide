//! File and folder names that are valid on Windows, macOS and Linux alike, so a library or an
//! export folder can move between machines.

/// The longest name, in characters, that `portable_name` returns. Short enough that a library
/// under a long user folder stays well inside Windows' 260-character path limit.
pub const MAX_NAME_CHARS: usize = 100;

/// Windows device names, which no file or folder may use as its stem, whatever the extension.
const RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM0", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT0", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9", "COM¹",
    "COM²", "COM³", "LPT¹", "LPT²", "LPT³",
];

fn trim_end_dots_spaces(s: &str) -> &str {
    s.trim_end_matches(|c: char| c == '.' || c.is_whitespace())
}

/// One path component made valid everywhere: `/ \ : * ? " < > |` and control characters become
/// `-`; surrounding white space and trailing dots go (Windows drops them, and `..` would name the
/// parent); the result is cut to `MAX_NAME_CHARS`; a Windows device name (`CON`, `nul.txt`, `COM1`)
/// gets `-` after its stem. May return an empty string; callers choose the fallback.
pub fn portable_name(name: &str) -> String {
    let replaced: String = name
        .chars()
        .map(|c| {
            if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control() {
                '-'
            } else {
                c
            }
        })
        .collect();
    let trimmed = trim_end_dots_spaces(replaced.trim());
    let cut: String = trimmed.chars().take(MAX_NAME_CHARS).collect();
    let cut = trim_end_dots_spaces(&cut).to_string();
    let stem_end = cut.find('.').unwrap_or(cut.len());
    let stem = cut[..stem_end].trim_end();
    if RESERVED.iter().any(|r| r.eq_ignore_ascii_case(stem) || *r == stem.to_uppercase()) {
        format!("{stem}-{}", &cut[stem.len()..])
    } else {
        cut
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_replace_characters_windows_forbids() {
        assert_eq!(portable_name("A/B: C"), "A-B- C");
        assert_eq!(portable_name("a\\b*c?d\"e<f>g|h\ti"), "a-b-c-d-e-f-g-h-i");
    }

    #[test]
    fn names_trim_white_space_and_trailing_dots() {
        assert_eq!(portable_name("  Slab  "), "Slab");
        assert_eq!(portable_name("Roll 1. . "), "Roll 1");
        assert_eq!(portable_name(".."), "");
        assert_eq!(portable_name(" . "), "");
        assert_eq!(portable_name(".hidden"), ".hidden");
    }

    #[test]
    fn names_avoid_windows_device_names() {
        assert_eq!(portable_name("CON"), "CON-");
        assert_eq!(portable_name("nul.txt"), "nul-.txt");
        assert_eq!(portable_name("Com1"), "Com1-");
        assert_eq!(portable_name("lpt9 .x"), "lpt9- .x");
        assert_eq!(portable_name("Console"), "Console");
        assert_eq!(portable_name("COM10"), "COM10");
        assert_eq!(portable_name("Aux Roll"), "Aux Roll");
    }

    #[test]
    fn names_are_cut_to_the_limit() {
        let long = "é".repeat(150);
        assert_eq!(portable_name(&long).chars().count(), MAX_NAME_CHARS);
        let dotted = format!("{}. x", "a".repeat(99));
        assert_eq!(portable_name(&dotted), "a".repeat(99));
    }
}
