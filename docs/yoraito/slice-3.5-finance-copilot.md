# Slice 3.5 — Finance analysis and ask-first copilot

> **Removed.** The preview page and its keyword router ran the analysis tools on invented sample numbers, which is the
> opposite of the product (the agent works from the real data it is given). The analysis tools themselves remain and are
> called from chat with real inputs. This page is kept as history only.

| | |
|---|---|
| Branch | `yoraito/slice-1-brand` |
| Status | Built: analysis tools, QuickBooks read, stdio MCP, server auto-registration, chat evidence card; unit tests, typecheck, app build, and Playwright demo pass |
| Scope | Analysis tools, QuickBooks read, plain-English routing, visible tool/result/hash, local explanation |
| Not in scope | Journal writes, chat integration, recipes; next slices |

## Tools

The copilot is a surface over `financeTools`; it does not contain a second analysis engine.

| Tool | What it returns |
|---|---|
| `finance.analysis.ratios` | Gross/net/operating margins, ROE, ROA, current ratio, leverage, interest coverage |
| `finance.analysis.working_capital` | DSO, DIO, DPO, CCC, net working capital |
| `finance.analysis.quality_of_earnings` | Cash conversion, accrual ratio, quality score/rating, flags |
| `finance.analysis.valuation` | DCF range, EBITDA/revenue/PE multiples, EV/equity summary |
| `finance.analysis.concentration` | HHI, top-1/top-3 share, ranked entities |
| `finance.analysis.synergy` | Revenue/cost synergies, one-time costs, NPV, payback |
| `finance.analysis.trend` | Period changes, CAGR, total change |
| `finance.quickbooks.company/invoices/expenses/balance_sheet/profit_loss` | Read-only QuickBooks data with OAuth refresh, typed failures, env-only credentials |

All are deterministic. The model is used only to explain a completed result.

QuickBooks credentials are read from `YORAITO_QB_CLIENT_ID`, `YORAITO_QB_CLIENT_SECRET`, and `YORAITO_QB_REFRESH_TOKEN`; they are never tool arguments. The same registry is exposed over stdio MCP (`apps/app/src/finance/mcp/server.ts`, `pnpm --filter @openwork/app finance:mcp`) so the OpenCode agent can call the same tools. Tool errors return MCP `isError` without taking down the server.

## Embedded in YoraitoWork

The desktop sets `YORAITO_FINANCE_MCP_SERVER` to the bundled sidecar path. The server merges `yoraito-finance` into the engine config before user MCP entries; a user entry with the same name wins. Packaged builds run the sidecar with Electron-as-Node, so the user does not install Bun.

When the agent calls a `yoraito-finance_*` tool in chat, `FinanceEvidenceCard` renders the tool name, metrics, raw result, provenance, and a SHA-256 fingerprint. Every other MCP tool keeps OpenWork’s existing renderer.

## Register with the agent (fallback / development)

For a manual development setup, add a local MCP server in OpenWork’s MCP settings:

| Field | Value |
|---|---|
| Name | `yoraito-finance` |
| Command | `bun` |
| Args | absolute path to `apps/app/src/finance/mcp/server.ts` |
| Env | `YORAITO_QB_CLIENT_ID`, `YORAITO_QB_CLIENT_SECRET`, `YORAITO_QB_REFRESH_TOKEN` (only for QuickBooks tools) |

Equivalent command for a shell-hosted agent:

```bash
pnpm --filter @openwork/app finance:mcp
```

The server lists all 17 tools over stdio. A real OpenCode v2 engine starts the sidecar and reports it connected. The agent composes the tools; it does not get credentials or re-implement the math.

## Ask-first surface

`finance-copilot.html` has one input, suggestion chips, and a result card:

- routes keywords to a tool and typed args;
- shows the tool name and label;
- renders the key metrics;
- exposes the raw result and a SHA-256 hash;
- offers “Explain with local model” when MLX is available.

The main chat empty state now offers three finance quick-start prompts, and finance tool calls use the same evidence card through `financeToolCard()` in `message-list.tsx`.

The next step is to move the router and evidence card into the main OpenWork chat.

## Verification

```bash
pnpm --filter openwork-server test:finance-mcp   # 4 pass
pnpm --filter @openwork/app typecheck
pnpm --filter @openwork/app test:finance      # 55 pass (54 + Electron test)
pnpm --filter @openwork/app test:copilot      # 4 pass
pnpm --filter @openwork/app build
pnpm --filter @openwork/app demo:copilot      # 1 pass
OPENCODE2_BIN=/path/to/opencode2 pnpm --filter @openwork/app test:finance-engine
OPENCODE_BIN=/path/to/opencode pnpm --filter @openwork/app test:finance-chat
ELECTRON_BIN=/path/to/Electron pnpm --filter @openwork/app test:finance
```

Demo artifacts: `docs/yoraito/copilot/`.

## Capability check

Additive only: new analysis modules, connector, tools, page, card, tests, and demo. The OpenWork chat/provider/MCP paths still work; the only chat change is a branch that renders `yoraito-finance_*` calls with the finance card before the generic renderer.

## Next

- Put the copilot router in chat (the evidence card is already in the chat dispatcher).
- Xero read + bank PDF/CSV ingest.
- Journal propose → approve → post → read-back.
