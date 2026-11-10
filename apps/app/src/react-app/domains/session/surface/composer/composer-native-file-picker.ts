/**
 * "Add files" in the composer. In the desktop app the person picks files in the system's own dialog and each one
 * arrives as a path pill, so the agent is handed where the file is and the finance tools read it from disk. The
 * earlier behaviour (a browser file input that embeds the file's contents in the message) stays as the fallback.
 */

export type NativeFilePick = (options: { title: string; multiple: boolean }) => Promise<string | string[] | null>;

export type NativeFilePickerResult =
  /** The dialog was used: this many files were added (0 when it was cancelled). */
  | { used: true; added: number }
  /** The dialog is not available here, so the caller should use the browser file input. */
  | { used: false };

/** The local preference wins; with none set, the YoraitoWork build uses the native dialog and everything else keeps the old input. */
export function nativeFilePickerEnabled(preference: boolean | undefined, isYoraito: boolean): boolean {
  return preference ?? isYoraito;
}

export async function addFilesWithNativePicker(input: {
  enabled: boolean;
  title: string;
  pick: NativeFilePick | null;
  insert: (path: string) => void;
}): Promise<NativeFilePickerResult> {
  if (!input.enabled || !input.pick) return { used: false };
  let chosen: string | string[] | null;
  try {
    chosen = await input.pick({ title: input.title, multiple: true });
  } catch {
    // A dialog that fails to open should not leave the person without a way to add a file.
    return { used: false };
  }
  const paths = (Array.isArray(chosen) ? chosen : chosen ? [chosen] : []).filter((path) => path.trim().length > 0);
  for (const path of paths) input.insert(path);
  return { used: true, added: paths.length };
}
