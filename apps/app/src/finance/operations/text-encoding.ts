/**
 * Text files from accounting systems are not always UTF-8. Excel's "CSV" saves Windows-1252, and some banks send
 * UTF-16. Read as UTF-8 they either fail inside the database with a raw error, or (read as text) quietly turn the
 * accented letters into replacement characters, which corrupts names and descriptions with no warning.
 *
 * This decodes strictly in a named encoding: every byte must belong to it, and nothing is ever replaced.
 */

const UTF8 = /^utf-?8$/i;

export function isUtf8(encoding: string | undefined): boolean {
  return encoding === undefined || UTF8.test(encoding.trim());
}

export function notUtf8Message(label: string): string {
  return `${label} is not UTF-8 text. Nothing was guessed. Run it again with encoding set to the file's encoding: "windows-1252" is what Excel's "CSV" saves (also use it for "latin-1"), "utf-16le" or "utf-16be" for UTF-16.`;
}

/** The text of a file in the given encoding (default UTF-8). A leading byte-order mark is removed. */
export function decodeText(bytes: Uint8Array, encoding: string | undefined, label: string): string {
  const name = (encoding ?? "utf-8").trim();
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(name, { fatal: true });
  } catch {
    throw new Error(`Unknown text encoding "${name}". Use one such as utf-8, windows-1252, utf-16le or utf-16be.`);
  }
  try {
    return decoder.decode(bytes);
  } catch {
    throw new Error(isUtf8(name) ? notUtf8Message(label) : `${label} is not valid ${decoder.encoding} text, so it was not read. Check the encoding it was saved in.`);
  }
}
