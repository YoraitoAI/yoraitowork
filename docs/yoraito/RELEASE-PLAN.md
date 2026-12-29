# YoraitoWork public-alpha release plan

Last updated: 2026-12-09. Owner: release.

This is the plan for shipping YoraitoWork as a **free public alpha**, the same way the other
Yoraito tools have shipped. It records the gaps found in the 2026-12-08 audit, what has been
fixed, and what still has to be true before the download page goes live.

## 1. What ships

| Item | First alpha |
|---|---|
| App version | `0.1.0-alpha.14` |
| macOS | Apple silicon, `.dmg` and `.zip` |
| Windows | x64, NSIS `.exe` and `.zip` |
| Signing | Unsigned; SmartScreen and Gatekeeper warnings documented |
| Updater | Disabled for the YoraitoWork build; manual download between alphas |
| Price | Free |
| Analytics | None; the OpenWork PostHog key is compiled out |
| Source | Decision below; the binary is free either way |

The app is its own Electron product (`com.yoraito.work`), not a Yoraito Desktop module and not a
pack. Yoraito Desktop gets a **Get YoraitoWork** card only after the public release exists.

## 2. What has actually been tested

The team has used the workspace and several real flows. That is the basis for the alpha, not a
claim that every finance workflow has been validated.

Tested and accepted for alpha:

- first-run workspace on macOS and Windows;
- chat, sessions, files, terminal and the project switcher;
- local models (Ollama; MLX on Apple silicon) and bring-your-own model providers;
- the finance flows, approvals and evidence paths the team exercised;
- evidence export and the offline verifier;
- the Claude suite 0.4.0, separately, with 122 tools across seven packs.

Not tested for alpha:

- every connector against every accounting system;
- every industry, entity structure or month-end variation;
- every model provider and model;
- a clean upgrade from the `0.0.0-dev` builds;
- multi-user or team sync;
- an independent security review.

## 3. Gap tracker

| # | Gap | Why it matters | Status |
|---|---|---|---|
| 1 | App still said `0.0.0-dev` and OpenWork metadata | Wrong version and identity in the installer | Fixed: PR #155 |
| 2 | README was the upstream OpenWork README | Did not describe the product or its limits | Fixed: PR #156 |
| 3 | No YoraitoWork release workflow | Builds were manual, Windows-only, with no checksums | Fixed: PR #157 |
| 4 | No pack registry or MCP contract | Every new tool would be hard-coded | Fixed: PR #158 |
| 5 | Missing `NOTICE` and licence files in the app | MIT/third-party compliance | Fixed: PR #160 |
| 6 | macOS installer still used OpenWork usage strings and category | Permission dialogs named the wrong product | Fixed: PR #160 |
| 7 | Windows uninstaller looked in the OpenWork data folder | Branding shortcut left behind | Fixed: PR #160 |
| 8 | Startup error told users to switch to an OpenWork "Stable" build | Wrong advice in a YoraitoWork build | Fixed: PR #160 |
| 9 | Release script wrote no `.sha256` files | Users could not verify downloads | Fixed: PR #157 |
| 10 | macOS job did not prove it ran on Apple silicon | Could build the wrong architecture | Fixed: PR #157 |
| 11 | Tag could disagree with `package.json` version | Release named one version, app another | Fixed: PR #157 |
| 12 | Some packs are listed as MCP-ready but their installers do not expose a server | Overclaim; adding them fails | Fixed: PR #158 + #161; pack PRs #5, #38, #7, #33, #56 add the binaries |
| 13 | Helper app is still named "OpenWork Computer Use" in System Settings | Visible identity leak | Documented; fix after alpha |
| 14 | No independent security review | Required before firm/paid use, not for free alpha | Known limit |
| 15 | No auto-update | Manual download between alphas | Known limit |
| 16 | Five dependabot PRs open | Dependency hygiene | Non-blocking; merge after alpha |
| 17 | OpenWork PostHog key compiled into the renderer and analytics toggle visible | Local-first was only enforced at runtime | Fixed: PR #163 |

## 4. Release steps

### 4.1 Before the tag

1. Merge the release PRs (#155–#161, #163) in order. Resolve the dependabot PRs separately; do not let a
   major bump block the alpha.

   Recommended order: #155, #160, #159, #158, #161, #163, #157, #156. The README (#156) links files
   added by #158, #159 and #160, so it goes last.
2. Confirm `apps/desktop/package.json` says `0.1.0-alpha.14`.
3. Run `node scripts/check-no-ee.mjs` and `node scripts/check-yoraito-packs.mjs`.
4. Run a clean local build on macOS:
   ```bash
   pnpm install --frozen-lockfile
   pnpm --filter @openwork/types build
   pnpm --filter openwork-server build
   pnpm --filter @openwork/app build:finance-mcp
   pnpm --filter @openwork/desktop package:yoraito:dir
   node apps/desktop/scripts/package-yoraito-release.mjs
   ```
5. Confirm the macOS app opens, the first-run workspace is created, a local model answers, and the
   app quits cleanly.
6. On a clean Windows machine, install the CI artifact, open it, run one flow, and uninstall it.

### 4.2 Build and publish

1. Push the tag `work-v0.1.0-alpha.14`.
2. The `YoraitoWork public alpha` workflow builds macOS arm64 and Windows x64, writes SHA-256
   files, and creates a prerelease.
3. Download every artifact back from the release page and check its SHA-256 against the file.
4. Install from the downloaded artifacts, not from the build folder.

If the repo stays private, the temporary public mirror is only the build host. Download the verified
artifacts and attach them to the private repo's release with the existing one-off token workflow. Do
not leave the download on the mirror, and delete the mirror only after the private release is verified.

### 4.3 Release page

The page must contain:

- version, platforms and file names;
- SHA-256 for every artifact;
- a direct link to the alpha limits;
- the unsigned-build warning;
- the data boundary: files local, tool data under `~/.yoraito/<tool>`, cloud models receive what
  the user sends;
- the human-control statement: the agent cannot approve, pay, post, file or sign off;
- the support and security route.

### 4.4 Site

`yoraito.ai/work` is the primary download page once it exists. Until then the GitHub release page is
the primary link; do not put a dead link in the README or the app.

The page must say **public alpha**, list what is tested, and not imply that every tool or connector
is ready.

### 4.5 Desktop card

After the public release exists, add a **YoraitoWork** card to Yoraito Desktop:

- **Open** when the app is installed;
- **Get YoraitoWork** when it is not;
- never bundle YoraitoWork inside the Desktop installer;
- keep the pack installers separate.

### 4.6 Announcement

State the alpha limits in the announcement itself. Do not claim SOC 2, "audit-grade", "all
connectors", or "files never leave" when a cloud model is configured.

## 5. Pack integration: how tools come in

The integration boundary is **MCP plus local files**, not shared code or shared databases.

`yoraito-packs.json` is the machine-readable contract. Each entry records:

- `id`, `name`, `desktopId`, `kind`;
- `version` and `minWorkVersion`;
- the MCP command and args, or `mcp: null` for a CLI-only tool;
- the data folder;
- whether the tool has a human approval step;
- whether its current release exposes an MCP server (`mcpAvailable`).

### Current availability, 2026-12-08

| Pack | MCP server exists | Work can add it today | Why |
|---|---|---|---|
| Model Diff | Yes, `yoraito-model-diff-mcp` | Yes, when that command is installed | Standalone MCP command is documented |
| Sync | Yes, `yoraito-sync mcp` | Yes, when the Sync command/app is installed | The app and CLI both expose `mcp` |
| Reporting | Yes, `yoraito-reporting-mcp` | Yes, alpha.2 installer | Installed at `resources/mcp/yoraito-reporting-mcp.exe` |
| Tax | Yes, `yoraito-tax-mcp` | Yes, alpha.2 installer | Installed at `resources/mcp/yoraito-tax-mcp.exe` |
| Recon | Yes, `yoraito-recon-mcp` | Yes, alpha.2 installer | Installed at `resources/mcp/yoraito-recon-mcp.exe` |
| Cap Table | Yes, `yoraito-captable-mcp` | Yes, alpha.2 installer | Installed at `resources/mcp/yoraito-captable-mcp.exe` |
| Expenses | Yes, `yoraito-expenses-mcp` | Yes, alpha.2 installer | Installed at `resources/mcp/yoraito-expenses-mcp.exe` |
| Evidence | Yes, `yoraito-evidence-mcp --root FOLDER` | Yes, standalone | Needs a workspace root; not in the shared suite |

The pack-side fix is in the five pack PRs: a one-file **console** MCP binary next to each app, with
`serve_stdio` (explicit stdin/stdout) so it answers a real MCP client. A windowed app cannot serve
stdio MCP on Windows, so `Yoraito Reporting.exe --mcp` was not enough. The alpha.2 installers put the
server at `resources/mcp/<name>.exe`; the registry records that path under `discover.win`.

These five installers are Windows-only. macOS Work cannot add them until the packs ship a macOS
console server; the Claude suite's macOS bundle already serves the same tools to Claude Desktop.

Work still needs the pack releases before it can add the five from a normal install. The registry
now marks them `mcpAvailable: true` with the alpha.2 version; do not ship Work before those installers.

### Rules

1. Work never reads a pack's database, event log or receipts directly.
2. Work reads, explains and proposes. Approvals, payments, postings, filing and sign-off stay in
   the pack's UI.
3. Each pack owns its data under `~/.yoraito/<pack>` (Recon uses `~/.yoraito-recon`).
4. Sync remains the read model. Work's finance sidecar handles its own write/approval/evidence path.
5. The Claude Desktop `.mcpb` suite is for Claude Desktop. Work uses its own MCP settings.
6. The registry is the source of truth for commands, data folders and versions.
7. A pack that cannot load is shown as skipped with the reason, never silently dropped.

### Adding a tool later

1. The tool ships an MCP server with a stable command.
2. Add or update its entry in `yoraito-packs.json`; set `mcpAvailable: true`.
3. Add the command to the MCP catalogue if it should appear in Settings.
4. Bump `minWorkVersion` only if the tool needs a newer Work.
5. Run `node scripts/check-yoraito-packs.mjs`.
6. Test one real call from Work before announcing it.

## 6. What is deliberately not in the first alpha

- A dedicated Tools page that starts daemons and shows health. The MCP catalogue and registry are
  the alpha path; the Tools page is the next integration step.
- Auto-update.
- Code signing and notarization.
- Independent security review.
- Multi-user, team sync or shared audit trails.
- Bundling the pack binaries inside Work.
- Renaming the Computer Use helper app.

These are known limits, not hidden gaps. They belong in `ALPHA-LIMITS.md` and on the release page.

## 7. Decisions needed

1. **Public source or binary-only?** Free flagship implies public source, but that is a separate
   decision. If the repo stays private, the binary is still free.
2. **Where do public assets live?** GitHub release assets on a private repo are not public. The
   repo must be public, or the artifacts must be mirrored to a public host.
3. **macOS Intel in the first release?** Recommendation: Apple silicon only.
4. **Signing timeline.** Optional for the free alpha; required before firm distribution.

## 8. Rollback

There is no auto-update in the alpha, so rollback is manual:

1. Mark the release as withdrawn and keep the artifacts for diagnosis.
2. Remove or change the site download link.
3. Tell testers which version to install and where their data lives.
4. Fix, bump the version, and publish a new tag. Never reuse a tag or replace an asset silently.

## 9. Definition of done

The alpha is done when all of these are true:

- [ ] A tagged build publishes macOS arm64 and Windows x64 artifacts.
- [ ] Every artifact has a SHA-256 that matches a fresh download.
- [ ] A clean machine installs, opens, runs one real flow, and uninstalls.
- [ ] The release page and `ALPHA-LIMITS.md` agree.
- [ ] The README has no dead download link.
- [ ] Work can add Model Diff and Sync over MCP and call one tool from each.
- [ ] Work can add the five alpha.2 pack servers by their installed path and call one tool from each.
- [ ] Work can add Evidence with `--root FOLDER` and call `evidence_status`.
- [ ] Desktop 2.1.0 stays a draft until the tools it links to are public.
- [ ] No internal plans, customer data or dev assets are in the public artifact.
