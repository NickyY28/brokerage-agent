# Development setup

[Home](../README.md) · [Operations](operations.md) · [Testing](testing.md)

Use a POSIX shell from the workspace root. The app processes run on the host during development. [Compose](../compose.yaml) starts PostgreSQL 16 and Redis 7.4 only.

## 1. Install and configure

Install Node 22.18+ within 22.x, pnpm 10.28.2, curl and Docker with Compose. Start Docker first.

~~~sh
pnpm install --frozen-lockfile
test -f .env || cp .env.example .env
~~~

Edit the local file. Replace `replace_me` with a long random alphanumeric password before the first database startup. Keep an existing volume's original credentials.

~~~dotenv
DATABASE_URL=postgresql://broker-agent:replace_me@127.0.0.1:5432/broker-agent
REDIS_URL=redis://127.0.0.1:6379
PORT=8080
~~~

The Compose entrypoint reads the username, password and database name from the development URL for PostgreSQL initialisation. It does no URL decoding. For an existing installation, preserve its username, database name and Compose project name. Set `COMPOSE_PROJECT_NAME` to the original project name to reuse its volumes. New installations default to `broker-agent`. No separate password variable is needed. Changing the file later leaves an existing database password unchanged.

| Optional setting | Effect |
|---|---|
| `PG_HOST_PORT`, `REDIS_HOST_PORT` | Override the loopback bindings. Update the matching URL ports too. |
| `REVIEW_PASSWORD` | Enables HTTP Basic for user `reviewer`. Required on the production API. |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` | Configure together on the worker or leave all empty. See [model configuration](rating.md). |
| `LLM_ENABLED=1` | Indicates hybrid mode in a separately configured API. Does not activate inference. |
| `TEST_API_PORT` | Overrides the browser test API port of 18140. |

The [server module](../libs/core/server.ts) reads `.env` in development and optionally `.env.production` in production. Check exported shell variables for overrides, especially before running Prisma. Restart processes after configuration changes.

## 2. Prepare English OCR

~~~sh
mkdir -p tessdata
curl -fsSL https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/eng.traineddata -o tessdata/eng.traineddata
echo '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2  tessdata/eng.traineddata' | shasum -a 256 -c -
~~~

Expect `OK`. On Linux, `sha256sum -c -` also works. Stop on a mismatch and check the asset against the [image build](../Dockerfile).

## 3. Restore missing sample reports

Check for four JSON files in `results/`. This directory is ignored by the repository. The API reads it at boot, the report tests enumerate it and Docker copies it into the image. An empty folder silently removes sample coverage from the tests.

If any are missing, run this once before starting the API or building the image. It uses local extraction, preserves existing files and writes only bundled sample outputs. For a deliberate comparison against old reports, use a separate working directory with the same inputs and dependencies.

~~~sh
node --import tsx <<'JS'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { analyseText } from './libs/engine/index.ts'
import { pages } from './libs/engine/pdf.ts'
import { schema } from './libs/core/report.ts'

mkdirSync('results', { recursive: true })
for (const policy of readdirSync('sample-policies').filter(f => f.endsWith('.pdf')).sort()) {
  const path = 'results/' + policy.slice(0, -4) + '.json'
  if (existsSync(path)) continue
  const docs = await pages(readFileSync('sample-policies/' + policy))
  const report = schema.parse({ ...await analyseText(docs), policy })
  writeFileSync(path, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  console.log(policy, report.status, report.od.rate_percent, report.tp.rate_percent)
}
JS
~~~

Compare the four filenames and decisions with the [worked examples](rating.md). Keep private uploads out of this directory. Restart the API to reload snapshots.

## 4. Start the workspace

~~~sh
pnpm db:up
docker compose ps
pnpm dev
~~~

`db:up` waits for both services and pushes the Prisma schema to `DATABASE_URL`. Confirm it points to the intended development database first. Open [Broker Agent](http://127.0.0.1:8080) and upload a synthetic PDF. A working sample link alone only verifies the snapshot path.

Stop both Node watchers with Ctrl+C. Use `docker compose stop` to preserve the named `pgdata` and `redisdata` volumes. When both services are already healthy and the schema is current, `pnpm dev` is sufficient.
