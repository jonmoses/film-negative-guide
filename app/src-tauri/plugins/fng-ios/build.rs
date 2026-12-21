// Generates the plugin's permissions and, when building for iOS, links the Swift package in `ios/`.
const COMMANDS: &[&str] = &["pick_files", "pick_photos", "save_to_photos"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).ios_path("ios").build();
}
