import { describe, expect, test } from "bun:test";

import type { ComposerDraft } from "../src/app/types";
import { draftToParts } from "../src/react-app/domains/session/sync/draft-parts";

// A file added from the composer arrives as an @ mention carrying its path. These cases use Windows paths, which is
// what a person on Windows gets from the system file dialog.
const draftFor = (path: string, text: string): ComposerDraft => ({
  mode: "prompt",
  parts: [{ type: "text", text }, { type: "file", path, label: path }],
  attachments: [],
  text,
});

describe("a file picked in the composer reaches the model", () => {
  test("a CSV with a Windows path becomes a file part for that path", async () => {
    const path = "C:\\clients\\example\\bank-2026-09.csv";
    const parts = await draftToParts(draftFor(path, `@${path}  Reconcile September`), "C:\\workspace", "ses_1", null);
    const file = parts.find((part) => part.type === "file");
    expect(file).toBeDefined();
    expect(JSON.stringify(parts)).toContain("bank-2026-09.csv");
    expect(parts.some((part) => part.type === "text" && part.text.includes("Reconcile September"))).toBe(true);
  });

  test("a spreadsheet with a Windows path is sent as its path, so the tools can read it from disk", async () => {
    const path = "C:\\clients\\example\\ledger-2026-09.xlsx";
    const parts = await draftToParts(draftFor(path, `@${path}  Reconcile September`), "C:\\workspace", "ses_1", null);
    expect(parts.some((part) => part.type === "text" && part.text === path)).toBe(true);
  });

  test("a path with spaces survives the mention encoding", async () => {
    const path = "C:\\My Clients\\Example Co\\bank statement.csv";
    const encoded = `@${path.replaceAll("%", "%25").replaceAll(" ", "%20")}`;
    const parts = await draftToParts(draftFor(path, `${encoded}  Reconcile`), "C:\\workspace", "ses_1", null);
    expect(JSON.stringify(parts)).toContain("bank%20statement.csv");
  });
});
