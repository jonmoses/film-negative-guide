//! The Mac App Store entitlements, checked as shipped.

const ENTITLEMENTS: &str = include_str!("../Entitlements.appstore.plist");

fn keys() -> Vec<&'static str> {
    ENTITLEMENTS
        .split("<key>")
        .skip(1)
        .filter_map(|part| part.split("</key>").next())
        .collect()
}

/// WebKit's helper processes exit at launch inside a sandbox without
/// `network.client`, which leaves the window blank.
#[test]
fn the_sandbox_lets_the_web_view_start() {
    assert!(keys().contains(&"com.apple.security.network.client"));
}

#[test]
fn the_entitlements_are_exactly_the_documented_set() {
    let mut found = keys();
    found.sort_unstable();
    assert_eq!(
        found,
        [
            "com.apple.security.app-sandbox",
            "com.apple.security.assets.pictures.read-write",
            "com.apple.security.files.bookmarks.app-scope",
            "com.apple.security.files.user-selected.read-write",
            "com.apple.security.network.client",
        ]
    );
}
