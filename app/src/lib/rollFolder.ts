/** Mirrors `roll_folder_name` in app/src-tauri/src/pipeline.rs (library `sanitize`):
 * characters not allowed in folder names and control characters become "-", the
 * result is trimmed; a name that is empty after trimming becomes "Roll". */
export function rollFolderName(name: string): string {
  if (name.trim() === "") return "Roll";
  // eslint-disable-next-line no-control-regex
  const out = name.replace(/[/\\:*?"<>|\u0000-\u001f\u007f-\u009f]/g, "-").trim();
  return out === "" ? "Untitled Roll" : out;
}
