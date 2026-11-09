import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FileApprovalStore } from "../src/finance/approvals/file-store";
import { createJournalTools } from "../src/finance/tools/journal-tools";

const journal = {
  entity: "Acme Test Co", period: "2026-10", date: "2026-10-31", currency: "usd", memo: "Accrue October hosting",
  lines: [{ account: "6100", debit: 1200, credit: 0 }, { account: "2100", debit: 0, credit: 1200 }],
};
const saved = { id: process.env.YORAITO_ACTOR_ID, name: process.env.YORAITO_ACTOR_NAME, roles: process.env.YORAITO_ACTOR_ROLES };
afterEach(() => {
  for (const [key, value] of [["YORAITO_ACTOR_ID", saved.id], ["YORAITO_ACTOR_NAME", saved.name], ["YORAITO_ACTOR_ROLES", saved.roles]] as const) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "journal-proposer-"));
  const tools = createJournalTools(new FileApprovalStore(dir));
  const find = (name: string) => tools.find((tool) => tool.name === name)!;
  return { dir, find };
}

type Proposed = { ok: boolean; proposal: { id: string; proposedBy: string } };

describe("who a journal proposal is recorded as coming from", () => {
  test("a name the model passes is ignored: the agent is the proposer", async () => {
    const { dir, find } = setup();
    try {
      const out = await find("finance.journal.propose").run({ journal, proposedBy: "Dana Kowalski" }) as Proposed;
      expect(out.proposal.proposedBy).toBe("agent");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("the user can approve what the agent proposed, even when the model used the user's own name", async () => {
    const { dir, find } = setup();
    try {
      process.env.YORAITO_ACTOR_ID = "local:dana";
      process.env.YORAITO_ACTOR_NAME = "Dana Kowalski";
      process.env.YORAITO_ACTOR_ROLES = "preparer,reviewer";
      const out = await find("finance.journal.propose").run({ journal, proposedBy: "Dana Kowalski" }) as Proposed;
      const approved = await find("finance.journal.approve").run({ proposalId: out.proposal.id, approver: "Dana Kowalski" }) as { status: string; approvedBy: string; proposedBy: string };
      expect(approved.status).toBe("approved");
      expect(approved.approvedBy).toBe("Dana Kowalski");
      expect(approved.proposedBy).toBe("agent");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("the app's own form records the signed-in user, and refuses when nobody is signed in", async () => {
    const { dir, find } = setup();
    try {
      delete process.env.YORAITO_ACTOR_ID;
      await expect(find("finance.journal.propose_as_user").run({ journal })).rejects.toThrow("No signed-in user");
      process.env.YORAITO_ACTOR_ID = "local:dana";
      const out = await find("finance.journal.propose_as_user").run({ journal }) as Proposed;
      expect(out.proposal.proposedBy).toBe("local:dana");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("filing an entry under the user's name is not offered to a model", () => {
    const { dir, find } = setup();
    try {
      expect(find("finance.journal.propose_as_user").exposure).toBe("internal");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("a person approves the entry they prepared themselves (personal mode)", () => {
  test("filed through the form, refused by default, approved when the app's personal mode is on", async () => {
    const { dir, find } = setup();
    try {
      process.env.YORAITO_ACTOR_ID = "Dana Kowalski";
      process.env.YORAITO_ACTOR_NAME = "Dana Kowalski";
      process.env.YORAITO_ACTOR_ROLES = "preparer,reviewer";
      const out = await find("finance.journal.propose_as_user").run({ journal }) as Proposed;
      delete process.env.YORAITO_ALLOW_SELF_APPROVAL;
      await expect(find("finance.journal.approve").run({ proposalId: out.proposal.id, approver: "Dana Kowalski" })).rejects.toMatchObject({ code: "self_approval" });
      process.env.YORAITO_ALLOW_SELF_APPROVAL = "1";
      const approved = await find("finance.journal.approve").run({ proposalId: out.proposal.id, approver: "Dana Kowalski" }) as { status: string; approvedBy: string };
      expect(approved).toMatchObject({ status: "approved", approvedBy: "Dana Kowalski" });
    } finally { delete process.env.YORAITO_ALLOW_SELF_APPROVAL; rmSync(dir, { recursive: true, force: true }); }
  });
});
