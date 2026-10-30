import { describe, expect, test } from "bun:test";

import { financeTools } from "../src/finance/tools";

const journal = {
  entity: "design partner",
  period: "2026-09",
  date: "2026-09-30",
  currency: "inr",
  memo: "Tool workflow reclass",
  lines: [
    { account: "1100", debit: 25_000, credit: 0 },
    { account: "6100", debit: 0, credit: 25_000 },
  ],
};

describe("journal MCP tools", () => {
  test("propose, approve, commit through the registry", async () => {
    const proposed = await financeTools.call("finance.journal.propose", { journal, proposedBy: "preparer" }) as {
      ok: boolean;
      proposal: { id: string; status: string };
      journal: { totals: { difference: number }; currency: string };
    };
    expect(proposed.ok).toBe(true);
    expect(proposed.proposal.status).toBe("pending");
    expect(proposed.journal.totals.difference).toBe(0);
    expect(proposed.journal.currency).toBe("INR");

    await expect(financeTools.call("finance.journal.approve", {
      proposalId: proposed.proposal.id,
      approver: "preparer",
    })).rejects.toMatchObject({ code: "self_approval" });

    await financeTools.call("finance.journal.approve", { proposalId: proposed.proposal.id, approver: "reviewer" });
    const receipt = await financeTools.call("finance.journal.commit", {
      proposalId: proposed.proposal.id,
      journal: proposed.journal,
    }) as { status: string; target: string; payloadHash: string };
    expect(receipt).toMatchObject({ status: "committed", target: "local" });
    expect(receipt.payloadHash).toHaveLength(64);
    const list = await financeTools.call("finance.journal.list", {}) as Array<{ id: string; status: string }>;
    expect(list.find((entry) => entry.id === proposed.proposal.id)?.status).toBe("committed");
  });

  test("refuses an invalid journal and a tampered commit", async () => {
    const invalid = await financeTools.call("finance.journal.propose", {
      journal: { ...journal, lines: [journal.lines[0]!] },
      proposedBy: "preparer",
    }) as { ok: boolean; errors: string[] };
    expect(invalid.ok).toBe(false);
    expect(invalid.errors.join(" ")).toContain("two lines");

    const proposed = await financeTools.call("finance.journal.propose", { journal, proposedBy: "preparer" }) as {
      proposal: { id: string };
      journal: Record<string, unknown>;
    };
    await financeTools.call("finance.journal.approve", { proposalId: proposed.proposal.id, approver: "reviewer" });
    await expect(financeTools.call("finance.journal.commit", {
      proposalId: proposed.proposal.id,
      journal: { ...proposed.journal, memo: "tampered" },
    })).rejects.toMatchObject({ code: "hash_mismatch" });
  });
});
