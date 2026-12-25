# HTTP and report contracts

[Home](../README.md) · [Source](../apps/api/main.ts) · [Report schema](../libs/core/report.ts)

All examples assume local development without a review password. On a protected deployment use HTTPS and the shared reviewer credentials. With curl, add `--user reviewer` to prompt for the password.

## Follow an upload

~~~sh
base=http://127.0.0.1:8080
curl -i "$base/runs?filename=example.pdf" \
  -H 'Content-Type: application/pdf' \
  --data-binary @sample-policies/pvt-car-satp-go-digit.pdf
~~~

Send raw bytes with the PDF media type. The filename is optional and reduced to a basename of up to 180 characters. A `202` response contains `{"id":"…"}`. Copy that ID into the next commands. Repeating the POST creates a separate history entry.

~~~sh
id='replace-with-returned-id'
curl -sS -G "$base/trpc/run" --data-urlencode "input=\"$id\""
curl -sS "$base/trpc/history"
curl -fS "$base/runs/$id/pdf" -o downloaded.pdf
cmp downloaded.pdf sample-policies/pvt-car-satp-go-digit.pdf
~~~

| Endpoint | Contract |
|---|---|
| `GET /health` | Public liveness text `ok`. Dependencies are unchecked. |
| `POST /runs` | Raw PDF up to 25 MiB. Missing PDF signature returns 400, oversized body 413. Parsing happens later. |
| `GET /trpc/history` | `result.data` contains `hybrid`, newest-first `runs` summaries and separate `samples`. |
| `GET /trpc/run` | JSON string input, 1–120 letters, digits or hyphens. Returns `status`, `stage`, `filename` and nullable `report` in `result.data`. Unknown IDs produce a tRPC NOT_FOUND error. |
| `GET /runs/:id` | Browser detail route. JSON export is created in the browser from the report. |
| `GET /runs/:id/pdf` | Original uploaded bytes or the corresponding sample PDF. Unknown ID returns 404. |
| `GET /grid/:id` | Uses a bundled sample ID to locate its source grid. An arbitrary uploaded UUID has no such mapping. |

## Interpret status before reading rates

| Status | Reviewer action |
|---|---|
| `queued` | Poll while pending. The UI polls about once a second. Stage describes waiting, recovery, retry or active analysis. |
| `invalid` | Check PDF readability, encryption and page count. Submit a corrected file. |
| `failed` | Inspect worker health, timeouts and resources. A new upload creates a fresh attempt after repair. |
| `ambiguous` | Inspect missing, conflicting or boundary facts and obtain clarification. |
| `unsupported` | Read the cited coverage gap or exclusion. Additional authoritative rules may be needed. |
| `resolved` | Check each component independently and review assumptions before using a rate. |

The last three states carry a decision. An absent report on a pending or failed run cannot be interpreted as a zero payout.

## Read a report

Start with `reason` and `confidence`, then follow each `trace` entry's `step` and `source`. Inspect `facts` for value, one-based policy page when available, optional basis and any competing observations. Derived facts may lack a direct page. `grid` identifies the selected source when available. Upload reports add `policy` and a SHA-256 digest of the original bytes. The digest supports comparison with a downloaded file.

| `applicable` | `rate_percent` | Meaning |
|---|---|---|
| true | 15 | Published 15% on that component |
| true | null | Covered, separate percentage unestablished |
| false | null | Outside the policy cover |
| null | null | Applicability uncertain |

Keep nulls intact in downstream exports. The report schema validates shape. The [worked decisions](rating.md) show why a resolved package can still have a null TP rate.
