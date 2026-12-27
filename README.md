# Broker Agent

Review private-car brokerage from a policy PDF and the [supplied commission grids](raters/). Open a decision to check the policy pages, mapping rows, rate cells and exceptions behind each percentage. [Challenge brief](challenge.md)

[Hosted workspace](https://broker-agent-api.livelystone-090bacf4.centralindia.azurecontainerapps.io) · [Local benchmark results and limitations](docs/benchmarks.md)

## Run locally

Use Node 22.18+ on the 22.x line, pnpm 10.28.2 and Docker Compose. Follow [first-time setup](docs/setup.md) for environment variables and OCR data. Four sample reports are tracked in `results/`.

For an isolated local review, run `pnpm build` then `pnpm preview`. Open [the preview](http://127.0.0.1:18145). It uses a dedicated PostgreSQL volume and Redis container with local extraction only. Stop with `node scripts/preview.mjs --stop`. Keep the ignored `.local/preview-db-key` for subsequent sessions.

For development with hot reload, use the configured database and Redis services.

~~~sh
pnpm db:up
pnpm dev
~~~

Open [the workspace](http://127.0.0.1:8080). Choose a sample for an instant walkthrough or upload a [synthetic policy](sample-policies/) to exercise the worker. Reopen the run in History to download its original PDF and inspect the saved report.

**Use synthetic data for review.** Everyone with access shares one history. Read [SECURITY.md](SECURITY.md) before hosting or enabling a model.

## Documentation

| Guide | What it covers |
|---|---|
| [Setup](docs/setup.md) | Fresh install, Docker, configuration and sample generation |
| [Architecture](docs/architecture.md) | Data flow, storage, recovery and design trade-offs |
| [Extraction and rating](docs/rating.md) | OCR, optional LLM, four worked decisions and coverage limits |
| [API and reports](docs/api.md) | Upload contract, polling, evidence and result states |
| [Verification](docs/testing.md) | Automated tests, manual checks and extension workflow |
| [Operations](docs/operations.md) | Deployment, monitoring, troubleshooting and recovery |
| [Security](SECURITY.md) | Trust boundaries, data handling and private reporting |
