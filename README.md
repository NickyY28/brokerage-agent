# Broker Agent

Review private-car brokerage from a policy PDF and the [supplied commission grids](raters/). Open a decision to check the policy pages, mapping rows, rate cells and exceptions behind each percentage. [Challenge brief](challenge.md)

## Run locally

Use Node 22.18+ on the 22.x line, pnpm 10.28.2 and Docker Compose. From the project root, follow [first-time setup](docs/setup.md) for environment variables, OCR data and sample reports. A fresh checkout may omit `results/`, which the API requires at startup.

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
