# Local verification report

## Paired extraction benchmark

The second external pack (`motor-policy-test-pack`) contains ten fictional text PDFs. I reviewed their text to label the fields, then froze the PDF hashes, labels and split in [motor-labels.json](../scripts/motor-labels.json) before measuring parser output. Cases 02, 04, 07 and 10 were withheld from development runs. The documents share a template and their text was available during labelling. This is a small within-template check, not a blind evaluation on independent layouts.

| Set | Rules only | Rules plus local model | Present fields recovered, rules → hybrid |
|---|---:|---:|---:|
| Six development PDFs before parser changes | 1/5 | No usable Bedrock responses | 32/67 → unavailable |
| Same six after changes | 5/5 | 5/5 | 67/67 → 67/67 |
| Four withheld PDFs | 4/4 | 4/4 | 48/48 → 48/48 |
| Five generated fuel probes | 2/5 | 4/5 | 0/3 → 2/3 |

Decision columns require exact status, OD and TP percentages. Positive field matches use canonicalized values and the correct page. The comparison also checks expected absences. The 13 labelled fields cover carriers, business, cover, RTO, CC, year, fuel, net and OD amounts, NCB, make and model. They do not measure every report field.

The pack's candidate CSV is provisional. UP78 maps to UP_Bad in `4W  RTO!B1609:C1609`. The numeric zero at `4W SATP!E289` is a zero ceiling, while blank cells, declined clusters and missing bands provide no rate. Exactly 1000 cc has no matching petrol band. HDFC uses the project's documented OD slab proxy. Tata's base cell does not establish eligibility. Reliance case 08 lacks add-on evidence and has disputed deduction semantics. Its facts count, but it has no scored payout label. The engine withheld its rate in both runs.

The local model was Ollama `deepseek-coder:1.3b` on CPU, using schema-constrained output at temperature zero. All ten pack responses passed response validation but added no verified fields. The model helped on two alternate fuel sentences in a separate probe suite. It missed “Propulsion uses Gasoline”, fell back on the absent-fuel probe and skipped the conflict. Both modes withheld all unsupported probe payouts. No incorrect numeric payout occurred. The configured Bedrock model returned HTTP 400 on all six initial development attempts. No claim about its extraction accuracy follows from fallback output.

~~~powershell
$pack = "$HOME\Downloads\motor-policy-test-pack"
pnpm benchmark:compare $pack dev local
pnpm benchmark:compare $pack holdout ollama
pnpm benchmark:compare . probes ollama
~~~

Use `local` for offline extraction. The `ollama` mode requires the local model above on port 11434. The `hybrid` mode uses configured OpenAI-compatible credentials and sends filtered snippets to that endpoint, which can incur charges. PDF bytes are checked against the manifest before any model request. No label or expected decision is sent. Each comparison uses the same extracted pages for both modes. The rules run first and may warm grid caches. Timings exclude shared PDF reading and include grid resolution, so they are not pure inference timings.

Inspect `.local/<split>-<mode>-comparison.json` for matched counts, mismatched field names, verified changes, skips, fallbacks and timings. Each run replaces the prior report for its split and mode. An incomplete run, model fallback, regression, no usable model response, missed target, wrong payout or missing evidence returns a nonzero exit code. The probe suite currently exposes known misses. Do not use development scores to estimate independent accuracy.

## Earlier regression suites

Local run on 27 December 2026 with Node 20.19.4 on Windows, English OCR, and model calls disabled for decision benchmarks. The browser test uses a local mock model. The release image targets Node 22.

| Suite | Correct decisions | Wrong payouts | Field checks | Engine p95 |
|---|---:|---:|---:|---:|
| Supplied samples | 4/4 | 0 | Separate PDF regression tests | 73.64 s |
| Additional synthetic PDF pack | 10/10 | 0 | 100/100 | 8.24 s |
| Generated variations | 100/100 | 0 | 500/500 | 0.055 s |

Each decision compares status and both rates, including nulls. The script runs rating again on the extracted facts, checks for a nonempty trace and flags values without a page or derivation. It does not certify citation accuracy. Timings cover local PDF reading, extraction and rating, excluding queue time and browser rendering. The same process can reuse parsed workbooks. With fewer than 20 cases the nearest-rank p95 is the maximum. The slowest official sample was Reliance, above the internal 60-second OCR target. Parallel local tests can affect timing.

## Reproduce

Prepare the [OCR asset](setup.md) and install dependencies. From the repository root run the following commands.

~~~sh
pnpm benchmark
pnpm benchmark synthetic
pnpm benchmark "/path/to/BrokerAgent_Policy_Test_Pack"
~~~

The external pack stays outside the repository. Its expected_results.csv must use the supplied column order, with simple, comma-free fields through expected_brokerage. The final explanation can contain commas. The runner checks insurer, cover, business, RTO, capacity, fuel, year, NCB and OD/TP premiums. The scanned Go Digit case returned TP 29.5% and the Reliance package returned OD 17.5%.

Inspect the per-case JSON under `.local/{samples,synthetic,pack}-benchmark.json`. Each file is overwritten on its next run. A mismatch, unstable decision, processing exception, absent trace or missing evidence fails the command.

The generated suite creates ten case families with ten variants each, changing labels, order, positioning, capacity and premium. These are regression cases. The two previously failing pack cases were used for development. None of these scores estimates accuracy on independent hidden policies.

## Local integration checks

The 34 tests include fresh extraction against all four saved reports. The browser test exercises a lost queue entry, mobile reopening, original PDF bytes, links to policy pages and an Excel preview. Five uploads made while Redis was offline all recovered after the Redis and worker restart. Both additional example reports and original PDF hashes survived a local API, worker and container recreation with volumes retained.

For manual review open a report, select a fact page and expand a workbook citation. The browser PDF viewer controls search highlighting. The preview shows the first cited range of up to 64 cells. For larger ranges or additional footnotes, use the workbook download.

## Before submitting

Collect a separately labelled holdout set with unfamiliar layouts, scans and exclusions. Freeze the expected answers before running it. Target at least 95% correct decisions, zero unsupported numerical payouts, and independently verify the cited source for every payout. Measure digital and scanned latency separately on the intended host. After an approved deployment, reopen a completed run and compare its report and PDF hash across a revision change. Only use synthetic documents in the shared workspace.
