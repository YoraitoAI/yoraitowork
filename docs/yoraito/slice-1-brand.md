# Slice 1 — Brand and shell

| | |
|---|---|
| Branch | `yoraito/slice-1-brand` |
| Status | Built; targeted tests, typecheck, app build, and Playwright demo pass |
| Scope | Yoraito tokens, Inter + IBM Plex Mono, accounting components, brand preview, web shell title/manifest |
| Not in scope | Installer branding, app icons, final wordmark/logo assets |

## What changed

- `apps/app/src/styles/yoraito-brand.css` — additive token layer (navy/gold/cream, green/rust, chart series, 8px radius, `.amount`).
- `apps/app/src/brand/` — `BrandMark`, `Money`, `StatusPill`, `EvidenceChip`, `ProvenanceLine`, `formatMoney`.
- `apps/app/src/brand-preview.tsx` + `brand.html` — a standalone brand board, light and dark.
- `apps/app/index.html` + `public/manifest.webmanifest` — Yoraito title, name, description, theme colour.
- `apps/app/src/brand/scenario.ts` — scenario factory (happy path, blocked/drift, overrides).
- `apps/app/playwright.brand.config.ts` + `demo/brand.demo.spec.ts` — recorded demo with video, screenshots, trace.
- Existing OpenWork tokens and routes remain; the brand file overrides by specificity and can be removed to revert.

## Verification

```bash
pnpm --filter @openwork/app typecheck
pnpm --filter @openwork/app test:brand
pnpm --filter @openwork/app build
pnpm --filter @openwork/app demo:brand
```

- Unit tests: 21 pass (`brand-components`, `brand-preview`, `brand-scenario`).
- Typecheck: pass.
- App build: pass (including the second `brand.html` entry).
- Playwright: 1 pass, covering light, dark, and blocked-drift; video/screenshots/trace in `docs/yoraito/brand/`.

## Capability check

No OpenWork route, provider, tool, skill, MCP path, browser path, or automation was removed. This slice adds tokens, components, a second HTML entry, and brand copy. A full capability regression run is still required before a release; see `CAPABILITY-BASELINE.md` in the planning workspace.

## Next

- Apply `BrandMark` in the actual shell header/sidebar.
- Replace remaining web app icons/favicons when final assets exist.
- Installer/desktop branding (`productName`, icons) in a later slice.
- Move into Slice 2 (spreadsheet calculation receipts) after the brand layer is accepted.
