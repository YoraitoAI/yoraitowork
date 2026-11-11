import { describe, expect, test } from "bun:test";

import { v2PromptText } from "../src/app/lib/opencode-v2-adapter";
import { attachmentNoteText } from "../src/app/lib/v2-prompt-context";

// OpenCode v2 takes a text-only prompt. A file the person picks in the composer reaches the assistant as its path, so
// the finance tools can read it from disk. Before, a text-type file (a CSV, say) was dropped without a word.
describe("a picked file is part of the prompt", () => {
  test("a CSV on Windows is sent as its path, in the order the person wrote it", () => {
    const text = v2PromptText([
      { type: "file", url: "file:///C:/clients/example/bank-2026-09.csv", filename: "bank-2026-09.csv" },
      { type: "text", text: "  Reconcile September" },
    ]);
    expect(text).toContain("C:/clients/example/bank-2026-09.csv");
    expect(text.indexOf("bank-2026-09.csv")).toBeLessThan(text.indexOf("Reconcile September"));
  });

  test("a path with spaces is decoded", () => {
    const text = v2PromptText([{ type: "file", url: "file:///C:/My%20Clients/Example%20Co/bank%20statement.csv", filename: "bank statement.csv" }]);
    expect(text).toContain("C:/My Clients/Example Co/bank statement.csv");
  });

  test("a path on macOS or Linux keeps its leading slash", () => {
    const text = v2PromptText([{ type: "file", url: "file:///Users/example/bank.csv", filename: "bank.csv" }]);
    expect(text).toContain("/Users/example/bank.csv");
    expect(text).not.toContain("file:");
  });

  test("a path sent as text, which is how spreadsheets and PDFs already arrive, is unchanged", () => {
    const text = v2PromptText([{ type: "text", text: "C:\\clients\\example\\ledger.xlsx" }, { type: "text", text: "  Reconcile" }]);
    expect(text).toContain("C:\\clients\\example\\ledger.xlsx");
  });

  test("a managed attachment still shows as its marker, not as a path", () => {
    const text = v2PromptText([
      { type: "file", url: "file:///C:/workspace/.opencode/openwork/inbox/photo.png", filename: "photo.png" },
      { type: "text", synthetic: true, text: attachmentNoteText([{ filename: "photo.png", workspacePath: ".opencode/openwork/inbox/photo.png", url: "file:///C:/workspace/.opencode/openwork/inbox/photo.png" }]) },
      { type: "text", text: "What is this?" },
    ]);
    // The words keep the attachment marker; the path appears only in the hidden context block, as before.
    expect(text.startsWith("<attachment>photo.png</attachment>What is this?")).toBe(true);
  });

  test("a file part that is not a file URL adds nothing", () => {
    expect(v2PromptText([{ type: "file", url: "data:text/plain;base64,aGk=", filename: "note.txt" }, { type: "text", text: "Hello" }])).toBe("Hello");
  });
});
