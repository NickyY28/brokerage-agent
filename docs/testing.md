# Verification and change guide

[Home](../README.md) · [Setup](setup.md) · [Decisions](rating.md)

## Repeatable checks

Run from the project root after preparing the four sample JSON files. Use the development URLs in `.env`. Allow loopback connections for the mock server.

~~~sh
pnpm test
pnpm build
pnpm exec playwright install chromium --only-shell
pnpm test:browser
~~~

| Check | Evidence | Coverage boundary |
|---|---|---|
| [Engine tests](../tests/engine.test.ts) | Saved facts go through real grid resolution. Cases cover slab edges, missing NCB, engine gaps, declines, add-ons, conflicts, unsupported insurers and fabricated model evidence. | Saved facts bypass scanning. A change to OCR needs a separate PDF pass. |
| [Report tests](../tests/report.test.ts) | Each JSON parses, has trace entries, preserves absent OD and agrees with the resolved-rate invariant. | Schema validity alone cannot verify page or cell accuracy. |
| Build | Prisma client generation, TypeScript checks and Nx builds. | Compiling cannot establish database connectivity. |
| [Browser test](../tests/browser.ts) | Generated PDF, offline worker feedback, model progress, 15% result, API restart, mobile history, refresh, exact PDF bytes and malformed upload rejection. | Mock provider and local services leave live credentials and hosted infrastructure untested. |

The browser suite launches compiled services. Rebuild after changes. It creates a random Compose project, asks Docker for ephemeral loopback ports, rewrites the host and port in the development URLs and removes its own test volumes during cleanup. It clears inherited review credentials and model settings before configuring the mock. Use a free API port, for example `TEST_API_PORT=18141 pnpm test:browser`.

## Review a release manually

1. Open each bundled example. Check the applicable components and follow at least one mapping and one rate or exclusion back to the grid.
2. Upload the same four PDFs under new filenames. Compare page numbers, inferred values, status, rates and trace against [the expected decisions](rating.md). Investigate discrepancies before replacing snapshots.
3. Upload a synthetic document with an unfamiliar layout. Check which fields were missed. A confident decision on contradictory evidence deserves investigation even when its percentage matches a sample.
4. In a disposable environment, stop the worker, upload a PDF and confirm the waiting state. Restart the worker and follow the same ID to completion. Reload in another browser and compare the downloaded PDF with the original.
5. Test a protected staging deployment with and without credentials. Verify history and downloads across a redeployment using the same database. Record the release, grid versions and failures without policy content.

## Extend coverage safely

For a new layout, start with a minimal synthetic page and expected fact values. Add a parser test for the new label and a misleading neighbouring label. Check the model label filter separately. Keep derived values distinguishable from printed ones.

For a new grid, inventory cover types, business classes, mapping tables, units, effective dates and footnotes. Add a resolver with exact source references and explicit abstention paths. Test immediately below, at and above each threshold, plus duplicate mappings, missing keys and exclusions. Verify the grid download path because it currently depends on a bundled example.

For report changes, exercise historical JSON through the updated schema before rollout. The API parses existing records on read and examples at startup. Plan compatibility or a reviewed conversion before making fields mandatory.
