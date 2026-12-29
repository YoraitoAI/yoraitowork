# YoraitoWork 0.1.0-alpha.14

TallyPrime works without a Python install, flows are clearer, and document and data operations cover folders, line-by-line forms and nested JSON.

## What changed

- **Tally connector shipped in the Windows installer:** releases and the manual Windows build now build `yoraito-tally-mcp` from yoraito-core and include it under `resources/tally-connector` (with `SOURCE-COMMIT.txt`). Without it, the build fails. The connector checks that the named company is open in TallyPrime (ignoring case, spacing and dash differences, never guessing between two), refuses reads/posts with the open companies named, passes TallyPrime's own errors through in plain words, reads UTF-8 replies on Windows, and uses file-mode voucher XML with `YYYYMMDD` dates, voucher type names, marked debits and Windows-safe file names.
- **Clearer flows:** a running flow shows "Running…" with a note that many files can take a few minutes; failed runs explain missing or locked files and hide step-name prefixes; pasted Windows paths in quotes work; a later successful run settles an older failure; approving a new flow version no longer offers "Finish run"; flow input descriptions are shown; the run panel shows the flow's name and no longer says "empty" for inputs that were given.
- **Documents:** `document.read_layout` supports line-by-line record specs (start/then/stop rules, decimal comma, warnings for unusable lines) and a new `document.read_folder` reads every PDF in a folder and its subfolders with the layout that fits, reporting unread files without stopping.
- **Data:** `data.records` and `query.duckdb` can keep nested fields as JSON text and return JSON columns as data; `data.ingest`/`data.parquet` accept `sheetsLike` to stack matching visible sheets (with a `_sheet` column and a headings check).
- **Costing and workbooks:** costs given as null are marked MISSING/INCOMPLETE rather than zero; optional Summary sheet, findings on Check, custom document names, bold headings/totals and up to 256 sheets.
- **Other fixes:** flow replay watches every file under a named folder (with limits); new journal entries start in the client's currency and local date; connector lists save the choice they show; Tally fields appear only for the selected mode.
- **Core CI:** yoraito-core's security workflow now audits our own installed packages, runs bandit/semgrep, and runs gitleaks directly with the three made-up test values ignored.

## Platforms

- macOS Apple silicon
- Windows x64 (Tally connector bundled on Windows; macOS does not bundle it in this alpha)

## Known limits

See [ALPHA-LIMITS.md](ALPHA-LIMITS.md). The build is unsigned; the updater is not automatic; the new Tally connector workflow steps are exercised here for the first time; the finance tools keep their own alpha limits.
