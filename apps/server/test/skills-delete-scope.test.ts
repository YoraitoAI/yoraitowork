import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { ApiError } from "../src/errors";
import { deleteSkill, listSkills } from "../src/skills";

function skill(dir: string, name: string): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "SKILL.md");
  writeFileSync(file, `---\nname: ${name}\ndescription: ${name} skill\n---\n# ${name}\n`);
  return file;
}

describe("deleting a workspace skill", () => {
  test("never removes a skill from a folder above the workspace", async () => {
    // A workspace that is not in a git repo: listing walks up every parent folder, so a skill in the
    // server user's own folder (here `home/.claude/skills`) shows up under the workspace's name.
    const home = mkdtempSync(join(tmpdir(), "yoraito-skill-scope-"));
    const workspace = join(home, "Clients", "Ambu");
    mkdirSync(workspace, { recursive: true });
    const outside = skill(join(home, ".claude", "skills", "recordly"), "recordly");
    expect((await listSkills(workspace, false)).map((item) => item.name)).toContain("recordly");

    const refused = await deleteSkill(workspace, "recordly").catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).status).toBe(404);
    expect(existsSync(outside)).toBe(true);
  });

  test("still removes the workspace's own skills, flat and nested", async () => {
    const home = mkdtempSync(join(tmpdir(), "yoraito-skill-scope-"));
    const workspace = join(home, "Clients", "Ambu");
    const flat = skill(join(workspace, ".opencode", "skills", "bank-rec"), "bank-rec");
    const nested = skill(join(workspace, ".opencode", "skills", "close-pack", "accruals"), "accruals");
    await deleteSkill(workspace, "bank-rec");
    await deleteSkill(workspace, "accruals");
    expect(existsSync(flat)).toBe(false);
    expect(existsSync(nested)).toBe(false);
  });
});
