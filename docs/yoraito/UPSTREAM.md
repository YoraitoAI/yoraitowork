# OpenWork Upstream Sync

This file records how the product stays current with OpenWork without forking into a dead end.

## Upstream

| | |
|---|---|
| Repository | `https://github.com/different-ai/openwork` |
| Branch | `dev` |
| Commit documented | `d20f530` — *fix(app): static i18n keys for the remote task row (#6769)* |
| Documented date | 2026-10-29 |
| Licence | MIT core only. `ee/` has been removed and is not used. |

The local `openwork/` directory in this workspace is a shallow clone of upstream. It is **not** the product fork yet.

## Fork setup (once)

1. Create `your-org/openwork` as a fork of `different-ai/openwork`.
2. In the product fork:
   ```bash
   git remote rename origin upstream
   git remote add origin git@github.com:your-org/openwork.git
   git fetch origin
   git branch --set-upstream-to=origin/dev dev
   ```
3. Keep product code in a thin layer:
   - `packages/brand`
   - `packages/flows`
   - `packages/flow-runner`
   - `packages/replay`
   - `packages/ledger`
   - `packages/approvals`
   - `packages/gates`
   - `packages/evidence`
   - `packages/connectors`
   - `packages/office`
   - `packages/accounting-skills`
4. Touch OpenWork core only at integration points: theme tokens, tool registration, routes, packaging.

## Weekly sync

```bash
# in the product fork
git fetch upstream
git checkout -B sync/upstream origin/dev
git merge upstream/dev
# resolve conflicts, run CI
git push origin sync/upstream
# open a PR into the product's main branch
```

Rules:

- Merge upstream at least once per release, ideally weekly.
- **`ee/` must stay removed.** Upstream may restore it; exclude it in the same sync commit.
- Run `node scripts/check-no-ee.mjs` before every commit and in CI.
- Never rewrite `ee/`, import it, call Den endpoints, or copy it into MIT packages.
- Keep conflicts small: prefer extension points, packages, and token overrides over core edits.
- Record each sync here: date, upstream commit, conflicts, decisions.
- If upstream changes an API we depend on, add an adapter rather than patching many call sites.
- Budget roughly one day per month for merges.

## Removing `ee/` after an upstream merge

```bash
git sparse-checkout set --no-cone '/*' '!/ee/'
rm -rf ee
node scripts/check-no-ee.mjs
```

Do not commit the `ee/` tree back. Do not use `ee/` as a temporary reference in product code.

## Sync log

| Date | Upstream commit | Result | Notes |
|---|---|---|---|
| 2026-10-30 | `d20f530` | Reference clone only | Planning stage; fork not created yet |
| 2026-10-31 | `d20f530` | `ee/` removed locally | MIT-only fork; Den/EE no longer a dependency |

## Why not a submodule?

A submodule (or subtree) also pins OpenWork to a commit. Updating still requires an explicit bump, and it complicates the pnpm workspace, CI and Electron packaging. A fork with an `upstream` remote is the same pinning model with better tooling and a simpler sync path.

## Why not a subdomain?

A subdomain changes where OpenWork is hosted, not the code. It cannot carry the flow, replay, ledger, brand and accounting integration changes the product needs.
