# Packaging YoraitoWork properly

**Status:** unsigned `--dir` build succeeded and launches on macOS. Signed DMG/notarization and first-run workspace are still pending.

The release plan and gap tracker are in [`RELEASE-PLAN.md`](RELEASE-PLAN.md).

## What went wrong

A hand-copied `/Applications/OpenWork.app` was renamed to YoraitoWork. That invalidates the sealed code signature and does not create a distinct app identity (bundle ID, helper apps, user data, protocol). macOS correctly reported it as damaged. **Do not copy or patch a signed `.app` to make a product build.** It also cannot run alongside the real OpenWork app safely.

The installed `OpenWork.app` was not modified. The damaged copy was a temporary test artifact.

## Correct build path

```text
apps/desktop/electron-builder.yoraito.yml
  appId: com.yoraito.work
  productName: YoraitoWork
  extraMetadata.openworkDistribution: yoraito
  protocol: yoraitowork
```

The distribution is now first-class in
`apps/desktop/electron/desktop-distribution.mjs`:

| Field | OpenWork | YoraitoWork |
|---|---|---|
| App name | OpenWork | YoraitoWork |
| Bundle ID | com.differentai.openwork | com.yoraito.work |
| User data | `.../com.differentai.openwork` | `.../com.yoraito.work` |
| Protocol | `openwork://` | `yoraitowork://` |
| Helper apps | `OpenWork Helper*` | `YoraitoWork Helper*` (electron-builder generates them) |
| Sidecar | none | `Resources/finance-mcp/server.mjs` |

Electron Builder creates matching helper bundles from `productName`/`appId`, so YoraitoWork and OpenWork can run at the same time.

## Toolchain note

Use Node `24.22.1` (the repo has `.nvmrc`). pnpm 11.4 on the Homebrew Node 26 install aborts in this workspace; run `nvm use` first or put Node 24 first in `PATH`.

## Build sequence

```bash
pnpm install
pnpm --filter @openwork/types build
pnpm --filter openwork-server build
pnpm --filter @openwork/app build:finance-mcp
pnpm --filter @openwork/desktop package:yoraito:dir
# or, for a distributable:
pnpm --filter @openwork/desktop package:yoraito
```

`electron-build.mjs` already stages:

- `apps/app/dist` → `Resources/app-dist`
- `apps/app/dist-finance-mcp` → `apps/desktop/resources/finance-mcp`
- `electron-builder.base.yml` → `Resources/finance-mcp`

## Signing

### Free local development

Ad-hoc signing is enough for this laptop:

```bash
pnpm --filter @openwork/desktop package:yoraito:dev
```

That script:

1. runs the no-`ee` guard
2. builds `YoraitoWork.app` with electron-builder
3. ad-hoc signs it (`codesign --sign -`)
4. verifies the signature
5. launches it with its own user-data directory

Useful variants:

```bash
# Re-sign the existing build without rebuilding
YORAITO_DEV_SKIP_BUILD=1 pnpm --filter @openwork/desktop package:yoraito:dev

# Sign without launching
YORAITO_DEV_NO_LAUNCH=1 pnpm --filter @openwork/desktop package:yoraito:dev

# Use a free Apple Development identity from Xcode instead of ad-hoc
YORAITO_SIGN_IDENTITY="Apple Development: you@example.com" \
  pnpm --filter @openwork/desktop package:yoraito:dev
```

Ad-hoc and free Personal Team signatures are **development-only**. They do not prove identity and cannot be notarized.

A valid **Apple Development** certificate now exists on this machine:

```text
Apple Development: vikashmadhogaria@gmail.com (4XT823N94N)
TeamIdentifier=HVD5A48G46
```

`package:yoraito:dev` auto-detects it. The built app is signed with that identity and `codesign --verify --deep --strict` passes. If no Apple Development identity exists, the script falls back to ad-hoc.

Do not spend time on a self-signed certificate unless you are prepared to add and trust its root in Keychain Access: macOS only treats it as a valid code-signing identity after that trust step, and it provides no distribution benefit over ad-hoc.

### Paid release signing

- Developer ID Application certificate + hardened runtime + notarization are required for a smooth install on other Macs.
- Apple Developer Program is $99/year.
- Never ship an ad-hoc or hand-modified bundle.
- Keep the YoraitoWork signing identity separate from OpenWork's update feed.

## Smoke test

```bash
YORAITO_APP_PATH=/path/to/YoraitoWork.app \
  node apps/app/scripts/packaged-finance-smoke.mjs
```

It asserts:

- the app launches with `com.yoraito.work` and its own user data;
- `Resources/finance-mcp/server.mjs` exists;
- the finance sidecar runs under Electron-as-Node;
- the chat can reach the engine without touching OpenWork.

## Verified build

```text
apps/desktop/dist-electron/mac-arm64/YoraitoWork.app
  CFBundleIdentifier: com.yoraito.work
  CFBundleName: YoraitoWork
  CFBundleExecutable: YoraitoWork
  Frameworks: YoraitoWork Helper*.app
  Resources/finance-mcp/server.mjs: present
```

The app launches with the Yoraito renderer (`file:///.../app-dist/index.html#/session`), uses its own app identity, and does not touch installed OpenWork. It is unsigned because the local Apple Development certificate is expired.

The packaged smoke now creates a workspace through the desktop IPC, reloads, and confirms the **bundled finance sidecar is started**:

```text
.../YoraitoWork.app/Contents/MacOS/YoraitoWork
.../YoraitoWork.app/Contents/Resources/finance-mcp/server.mjs
```

The app URL becomes the workspace session, so the engine/finance sidecar path is exercised. Signing/notarization and the human first-run screen are still next.

## Blocker

Signing/notarization needs a valid Developer ID Application certificate. Create the first-run workspace and sidecar registration test next.
