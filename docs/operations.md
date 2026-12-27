# Deployment and recovery

[Home](../README.md) · [Configuration](setup.md) · [Security](../SECURITY.md) · [Verification](testing.md)

## Choose a runtime

The API serves the browser and the worker consumes jobs. Both must point at the same PostgreSQL database and Redis database index. Use separate services per environment because the queue name `{broker-agent}` is fixed. The braces keep BullMQ keys in one Redis Cluster slot. Hosts ending in .redis.azure.net default to OSS Cluster mode (database 0). Set ?cluster=false for standalone or proxy endpoints and ?cluster=true for other OSS Cluster hosts. Deploy API and worker together. The worker restores pending database rows on startup and every 30 seconds. Keep the original `raters/`, `sample-policies/`, `results/` and English OCR data with the release.

### Compiled processes on one host

1. Provision persistent PostgreSQL and Redis with a no-eviction policy. Restrict network access. Configure TLS for remote connections. The Redis client enables TLS for `rediss://`.
2. Supply `DATABASE_URL` and `REDIS_URL` through the runtime environment or a private `.env.production`. Production listens on all interfaces. Terminate HTTPS at a trusted ingress and restrict direct access to the application port.
3. Run `pnpm install --frozen-lockfile` and `pnpm build`. For a fresh database export the intended `DATABASE_URL` in the provisioning shell, then run `pnpm exec prisma db push`. The app's environment loader does not configure a separate Prisma CLI process. Review schema changes and take a backup before touching existing data.
4. Run `pnpm start` from the project root. It launches both compiled processes with shared environment variables. Monitor both because the launcher stops the companion process when one exits.

### Two container services

Build `docker build -t broker-agent:review .` from the prepared root. The [Dockerfile](../Dockerfile) builds with Node 22, verifies the English OCR asset and runs as the node user. The image contains both entry points. Provision the database schema separately from a build workspace.

| Service | Command | Runtime configuration |
|---|---|---|
| API | `node dist/api.mjs` (image default) | Both URLs, optional `PORT` and `LLM_ENABLED=1` for hybrid display |
| Worker | `node dist/worker.mjs` | Both URLs and optional three model settings. Keep at least one replica running without ingress. |

For Azure Container Apps or a similar platform, deploy both services from the same image revision. Route HTTPS to the API only, target port 8080 unless overridden. Set CPU and memory limits after timing representative scans. Budget for up to 240 seconds per attempt when planning shutdown. A worker receives SIGTERM, stops recovery and tries to close active work gracefully.

## Health and diagnosis

`GET /health` only proves that Express responds. Check run history, submit a synthetic PDF and confirm that its stage advances and a report is saved. Track oldest queued age, terminal failures, OCR latency, model fallback frequency and database growth through deployment monitoring. The repository does not provision those alerts.

| Observation | What to check first |
|---|---|
| Missing `results` or validation error on boot | [Prepare snapshots](setup.md) and verify filenames and schema. Rebuild the image if files were absent. |
| PostgreSQL recovery failed, P1000 | Compare the URL credentials against the password used when the existing volume was created. Changing the URL alone cannot rotate it. |
| P2021, missing runs table | Confirm the database target. Use `pnpm db:up` in development. The worker hint mentioning `pnpm db` is stale. |
| Redis enqueue failed or waiting for queue recovery | Check `docker compose ps` and `docker compose exec redis redis-cli ping` in development. Compare Redis host, port and index in both processes. Allow the next 30-second scan. |
| Worker offline | Verify the worker command, logs, database connectivity and complete model configuration. A healthy API can run without a worker. |
| Active for several minutes | Check page progress and memory pressure. A model timeout, OCR and job retries have separate time budgets. |
| Model access denied or no fields accepted | Read the first trace entry. Check endpoint, region, model entitlement and bearer credentials for 401/403, route for 400/404 and provider limits for 429. Inspect accepted labels and quotes with synthetic data. |
| History disappeared | Compare database target, schema and volume identity with the previous deployment. Static samples can still appear with an empty database. |

## Backup and restore drill

Back up PostgreSQL including byte columns. Archive release artifacts and exact rate files separately. Keep backups private and test restoration in an isolated environment.

1. Record a synthetic run ID, result and PDF digest before backup.
2. Restore to a separate database. Use a dedicated Redis instance and disable model calls for the drill. Prevent external access.
3. Start the matching API release. Compare the saved report and downloaded PDF digest with the recorded values.
4. Start the matching worker and verify recovery of pending jobs. Reprocessing can repeat provider requests if enabled.
5. Document recovery time and the last retained run. Before switching traffic, isolate old writers and confirm schema compatibility.

A Redis loss can discard progress and retry counters. PostgreSQL still holds queued work. Losing the PostgreSQL volume loses the uploads and completed reports unless recoverable from a backup.
