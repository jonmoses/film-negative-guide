/** Mirrors `roll_folder_name` in app/src-tauri/src/pipeline.rs, which uses the library `sanitize`
 * (`portable_name` in crates/fng-engine/src/names.rs): characters not allowed in file names on
 * Windows and control characters become "-"; surrounding white space and trailing dots go; the name
 * is cut to 100 characters; a Windows device name (CON, nul.txt, COM1) gets "-" after its stem. A
 * name that is empty before all this becomes "Roll", one empty after it "Untitled Roll". */
const MAX_NAME_CHARS = 100;
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;

const trimEnd = (s: string) => s.replace(/[.\s]+$/u, "");

export function portableName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const replaced = name.replace(/[/\\:*?"<>|\u0000-\u001f\u007f-\u009f]/g, "-");
  const cut = trimEnd(Array.from(trimEnd(replaced.trim())).slice(0, MAX_NAME_CHARS).join(""));
  const dot = cut.indexOf(".");
  const stem = (dot === -1 ? cut : cut.slice(0, dot)).trimEnd();
  return RESERVED.test(stem) ? `${stem}-${cut.slice(stem.length)}` : cut;
}

export function rollFolderName(name: string): string {
  if (name.trim() === "") return "Roll";
  const out = portableName(name);
  return out === "" ? "Untitled Roll" : out;
}
