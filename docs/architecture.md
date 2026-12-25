# System architecture

[Home](../README.md) · [API contract](api.md) · [Rating](rating.md) · [Operations](operations.md)

The main design constraint is auditability. A reviewer should be able to follow an unfamiliar PDF from upload to a particular source cell, identify assumptions, and recover the original evidence after a deployment. Three different lifetimes shape the design. The database holds user runs, Redis coordinates temporary work, and the release contains the rule sources and examples.

## Runtime topology

~~~mermaid
flowchart LR
  B[React and TanStack Router] -->|HTTP| A[Express and tRPC]
  A -->|PDF and history| P[(PostgreSQL)]
  A -->|Dispatch and stage lookup| Q[(Redis / BullMQ)]
  Q -->|Run ID| W[Worker]
  W -->|Read bytes and save decision| P
  W -->|stdin| E[Node engine]
  E -->|JSON and IPC progress| W
  E --> F[MuPDF and Tesseract.js]
  E -->|Optional selected text| M[Chat Completions]
  E --> G[PDF and XLSX grids]
  A --> S[Bundled sample reports]
~~~

| Boundary | Owner and reason |
|---|---|
| [Web](../apps/web/) | Vite builds the UI. A route per run lets a refresh recover state with the ID. The browser renders the server decision. |
| [API](../apps/api/main.ts) | Express handles binary transfers directly. tRPC shares query types with the UI. Development mounts Vite, production serves built assets. |
| [Core](../libs/core/) | Prisma, Redis connection settings, queue options and the Zod report contract belong together because both processes rely on them. |
| [Worker](../apps/worker/main.ts) | Each worker takes one job at a time to limit simultaneous OCR allocations. More replicas increase throughput and concurrent model spend. |
| [Engine](../libs/engine/) | Each attempt gets a new Node process. A hung analysis can be killed and process memory reclaimed. Startup and workbook parsing repeat on later jobs. |

The pnpm workspace shares dependencies. Nx builds the runtime targets. The `@/` alias resolves from the project root. The engine uses TypeScript, WebAssembly and local language data. No Python service, vector index or model training step is involved.

## An upload in flight

~~~mermaid
sequenceDiagram
  actor R as Reviewer
  participant A as API
  participant D as PostgreSQL
  participant Q as BullMQ
  participant W as Worker
  participant E as Engine
  R->>A: PDF bytes
  A->>D: Insert queued row
  A->>Q: Attempt enqueue by UUID
  A-->>R: 202 with ID
  opt Dispatch was missed
    W->>D: Scan queued IDs
    W->>Q: Enqueue same ID
  end
  Q->>W: Deliver job
  W->>D: Read row if still queued
  W->>E: Stream PDF to stdin
  loop During analysis
    E-->>W: Page or step via IPC
    W->>Q: Update progress
    R->>A: Poll run
    A->>D: Read status
    A->>Q: Read stage if queued
    A-->>R: Status and stage
  end
  E-->>W: JSON on stdout
  W->>W: Validate and attach digest
  W->>D: Update only if still queued
  R->>A: Reopen run
  A->>D: Read saved report
  A-->>R: Decision and trace
~~~

## Consistency and failure windows

1. **Before insert** there is no saved run. Once the row exists, dispatch can fail independently. The API catches enqueue errors. The worker scans queued IDs immediately on startup and every 30 seconds.
2. **During processing** the database status stays `queued`. Redis distinguishes active work, delay and waiting. Job ID equals run ID, so recovery can offer the same pending ID again. Completed and failed jobs are removed from Redis.
3. **On a crash** execution can repeat. The worker checks status before reading and again on the final write. A late attempt cannot replace a completed report. Duplicate compute or provider calls remain possible. A repeated HTTP upload creates a new UUID.
4. **On timeout** the parent kills the child after 240 seconds per attempt. Exit 2 means invalid input. Other engine failures and malformed output trigger up to three total attempts with exponential backoff starting at two seconds. A database outage can also prevent a failure status from being saved.
5. **After completion** browsing uses the stored snapshot. Reopening history does not run today's grids against an old PDF. A fresh upload may yield a different decision after a release.

## What persists

The [Prisma schema](../prisma/schema.prisma) maps `Run` to `runs`. Each row holds a UUID string, ISO creation string, display filename, status, optional insurer, PDF bytes in `policy` and JSON serialised as text in `report`. The report starts as an empty string. History selects summary fields only. Downloads fetch bytes on demand.

Storing bytes and metadata together simplifies backup and avoids orphaned object keys. Larger installations should measure database growth, backup time and memory use per upload. History currently lists all rows. Pagination and indexed recovery queries are natural next steps as volume grows.

Bundled examples follow a separate path. The API validates `results/*.json` at boot and uses their basenames as IDs. Sample PDFs and grids ship with the release. A saved upload includes a PDF digest, but the system does not archive each historic grid version. Preserve the exact release inputs externally for reproducible audits.
