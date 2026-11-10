import { describe, expect, test } from "bun:test";

import { addFilesWithNativePicker, nativeFilePickerEnabled } from "../src/react-app/domains/session/surface/composer/composer-native-file-picker";

describe("who gets the native file dialog", () => {
  test("the YoraitoWork build uses it unless the person turned it off", () => {
    expect(nativeFilePickerEnabled(undefined, true)).toBe(true);
    expect(nativeFilePickerEnabled(false, true)).toBe(false);
  });

  test("everyone else keeps the browser input unless the person turned the dialog on", () => {
    expect(nativeFilePickerEnabled(undefined, false)).toBe(false);
    expect(nativeFilePickerEnabled(true, false)).toBe(true);
  });
});

describe("adding files with the native dialog", () => {
  const run = (pick: Parameters<typeof addFilesWithNativePicker>[0]["pick"], enabled = true) => {
    const inserted: string[] = [];
    const result = addFilesWithNativePicker({ enabled, title: "Add files", pick, insert: (path) => inserted.push(path) });
    return { result, inserted };
  };

  test("every chosen file becomes a path pill, in the order chosen", async () => {
    const { result, inserted } = run(async () => ["C:\\data\\bank.csv", "C:\\data\\ledger.csv"]);
    expect(await result).toEqual({ used: true, added: 2 });
    expect(inserted).toEqual(["C:\\data\\bank.csv", "C:\\data\\ledger.csv"]);
  });

  test("the dialog asks for several files at once, with a title", async () => {
    const seen: Array<{ title: string; multiple: boolean }> = [];
    await addFilesWithNativePicker({ enabled: true, title: "Add files", pick: async (options) => { seen.push(options); return null; }, insert: () => {} });
    expect(seen).toEqual([{ title: "Add files", multiple: true }]);
  });

  test("a cancelled dialog adds nothing and does not fall back to the old input", async () => {
    const { result, inserted } = run(async () => null);
    expect(await result).toEqual({ used: true, added: 0 });
    expect(inserted).toEqual([]);
  });

  test("a single path is accepted as well as a list", async () => {
    const { result, inserted } = run(async () => "C:\\data\\bank.csv");
    expect(await result).toEqual({ used: true, added: 1 });
    expect(inserted).toEqual(["C:\\data\\bank.csv"]);
  });

  test("turned off, or no dialog available, tells the caller to use the old input", async () => {
    expect(await run(async () => ["a"], false).result).toEqual({ used: false });
    expect(await run(null).result).toEqual({ used: false });
  });

  test("a dialog that fails to open falls back to the old input instead of losing the action", async () => {
    const { result, inserted } = run(async () => { throw new Error("no window"); });
    expect(await result).toEqual({ used: false });
    expect(inserted).toEqual([]);
  });
});
