# Broker Agent security and privacy

[Home](README.md) · [Data flow](docs/architecture.md) · [Deployment](docs/operations.md)

Broker Agent is designed for a shared review workspace using synthetic or explicitly authorised documents. **All reviewers can read every saved policy and report.** Use a separate environment for each audience. The current implementation lacks individual accounts, tenant isolation and automated retention.

## Report a vulnerability privately

Contact the repository maintainer through the private channel used to share this project or deployment. Use private vulnerability reporting on the repository host if enabled. No dedicated public security mailbox or response SLA is specified here.

Include the affected release, component, expected and observed behaviour, impact and minimal steps using a synthetic document. Redact hostnames where appropriate. Omit passwords, tokens, connection strings, customer PDFs, raw model requests and unredacted logs. Avoid public issue attachments and testing against other reviewers' data.

## What crosses each boundary

| Boundary | Current behaviour | Operator responsibility |
|---|---|---|
| Browser to API | Production requires a shared Basic password for `reviewer`. Development authentication is optional. `/health` is public. | Require HTTPS, private ingress where possible, rate limits and individual access controls for sensitive use. Rotate shared credentials when access changes. |
| API to PostgreSQL | Original bytes, filenames, extracted facts, quotes and decisions persist. Invalid and failed runs can retain PDFs too. | Restrict roles, encrypt storage and backups, define expiry and deletion procedures, test restoration. |
| API and worker to Redis | BullMQ carries IDs, progress and job metadata. Development publishes Redis on loopback. | Restrict service access, isolate environments and secure remote connections. |
| Worker to engine | The child reads untrusted bytes and inherits the worker environment. Process separation limits individual attempt duration. | Apply memory, CPU, filesystem and outbound network restrictions. Minimise worker secrets. |
| Engine to model | Optional selected lines and page numbers can contain identifying details even after filtering. | Approve the provider, region, retention terms and data scope before enabling it. Leave all three LLM settings empty for local extraction. |
| Release to reviewer | Bundled examples and source grids are downloadable. Browser exports leave the application boundary. | Use only approved sample content. Protect downloaded copies and verify distribution rights. |

## Controls and residual risks

- [HTTP middleware](apps/api/main.ts) sends private no-store, nosniff and a content security policy. It rejects non-GET requests explicitly marked cross-site. Missing fetch metadata can bypass this check. Add stronger origin and CSRF controls before wider exposure.
- The API checks the PDF signature and limits raw input to 25 MiB. The engine limits documents to 50 pages and the worker kills an attempt after 240 seconds. These checks provide no malware verdict. Large concurrent uploads can still consume memory and disk. Add quotas, scanning and isolation for untrusted files.
- [Model configuration](libs/engine/llm.ts) permits HTTPS and loopback HTTP, rejects embedded credentials, queries and fragments, and disables redirects. Restrict outbound destinations separately. A matching quote can still misrepresent the policy. Treat document instructions and model output as untrusted.
- [Grid downloads](apps/api/main.ts) trust the path in a bundled report. Protect release files from modification, review sample paths and keep writable uploads out of the build context. Validate each grid path against the intended directory before accepting external grid definitions.
- The PDF digest can help detect a difference between copies. A party able to rewrite the database could also replace the digest. Keep independent audit records when tamper evidence is required.

## Before hosting

Keep secrets outside frontend variables, image layers and documentation. Prefer separate service secrets so the API can display hybrid mode without receiving a provider key. Avoid sharing resolved Compose configuration or container inspection output. Filenames appear in request URLs and may reach proxy logs. Redact query strings, authorization headers and policy text.

Verify unauthenticated access fails for history, report, PDF and grid routes. Confirm the worker has no public ingress. Define who can delete data, how backups expire and how to handle exported files. The app has no built-in deletion endpoint.

## If exposure is suspected

Restrict ingress, pause affected workers and preserve access-controlled evidence. Identify affected runs, downloads, backups and provider requests. Rotate exposed credentials at their source and update all affected services. Coordinate notification with the responsible data owner. Validate access controls with synthetic documents before reopening and record the remediation and remaining risk.
