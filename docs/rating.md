# From PDF evidence to a rate

[Home](../README.md) · [Report fields](api.md) · [Test strategy](testing.md)

Own Damage (OD) and Third Party (TP) have independent applicability and percentages. A package can cover both while the supplied grid publishes only an OD payout. Standalone TP (SATP) excludes OD. SAOD means standalone own damage. Broker Agent reports percentages only.

~~~mermaid
flowchart TD
  A[Open PDF] --> B[Read text by page]
  B --> C{Sparse text?}
  C -->|Yes| D[Append English OCR]
  C -->|No| E[Check contrast triggers]
  D --> E
  E --> F[Extract labelled facts and derive values]
  F --> G{Missing or inferred fields and model enabled?}
  G -->|Yes| H[Request and verify field evidence]
  H -->|Accepted facts or local fallback| I[Select insurer and cover]
  G -->|No| I
  I --> J[Resolve geography and vehicle bucket]
  J --> K[Check slabs, exclusions and footnotes]
  K --> L[Return decision and ordered trace]
~~~

## Reading a new layout

[PDF ingestion](../libs/engine/pdf.ts) rejects password-required, empty and over-50-page documents. It preserves whitespace in the embedded text. Fewer than 100 trimmed characters trigger grayscale rendering with a 2,200-pixel long edge and English Tesseract OCR. The engine appends a second, thresholded reading when it finds “Vehicle Registration No” or “Final Premium”. This helps with faint scans but can introduce conflicting readings. A long, corrupt text layer can miss the sparse-page trigger.

[Extraction](../libs/engine/extract.ts) uses labels, aliases and value patterns. A Regional Transport Office (RTO) code drives geography. Engine displacement is measured in cc. No Claim Bonus (NCB) can select a different column. Preserve a missing bonus separately from an explicit zero. Check the previous insurer before classifying renewal or rollover. Calendar age uses the policy start year and manufacturing year when available.

## Optional hybrid extraction


Add the three variables below to .env and restart pnpm dev. Leave all three blank for local extraction. A partial configuration stops the worker at startup.

```dotenv
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
LLM_MODEL=your-enabled-model-id
LLM_API_KEY=your-provider-key
```

The shared function in [libs/engine/llm.ts](../libs/engine/llm.ts) uses the OpenAI JavaScript SDK with an explicit base URL, bearer key and model. It accepts an OpenAI-compatible Chat Completions URL or base URL. Pick a model that accepts system and user messages and returns text. Use a trusted HTTPS endpoint. Unencrypted HTTP is restricted to loopback.

|Provider|Base URL|
|---|---|
|[Gemini](https://ai.google.dev/gemini-api/docs/openai)|https://generativelanguage.googleapis.com/v1beta/openai/|
|[Amazon Bedrock](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-chat-completions.html)|https://bedrock-runtime.REGION.amazonaws.com/openai/v1/|
|OpenAI|https://api.openai.com/v1|
|Local compatible server|http://127.0.0.1:11434/v1|

For Bedrock, replace REGION with the AWS region, use a Bedrock API key and confirm the model supports that route. IAM access key pairs and native provider protocols need a signing proxy or a compatible gateway.


The adapter speaks HTTP Chat Completions. A gRPC endpoint requires a compatible HTTP gateway. The SDK timeout is 30 seconds with one configured retry. Use the first trace entry to distinguish a skipped request, accepted fields, rejected evidence and a provider error. A runtime model error leaves the local evidence available for rating.

1. Request missing fields or revisit inferred fuel. Select up to 45 matching lines per page, 220 characters per line, with a combined line budget below 36,000 characters. Filtering can miss unfamiliar labels and can leave personal details in a line.
2. Validate at most 40 proposed observations. A quote must match a selected line on that page after whitespace cleanup. Its label must match the requested field and the quoted value must be present. Numeric tokens receive an additional check.
3. Normalise accepted candidates. Distinct competing values for one field become a conflict. Recompute derived facts. Even a genuine quote can refer to the wrong column, so review the page.
4. Pass the facts to [rating.ts](../libs/engine/rating.ts). Only this step selects rates. The engine reads the original grids and caches workbook data within an analysis.

A similarity search could surface a nearby slab or a related model without enforcing a strict threshold. Direct lookups keep the selected row, exact inequalities and overrides inspectable. Changes to insurer sheet layouts require code and regression tests. The same validated facts and unchanged grids allow deterministic resolution. OCR and model proposals can vary upstream.

## Four worked decisions


|Policy and full trace|OD|TP|Key evidence|
|---|---|---|---|
|[HDFC ERGO](../results/pvt-car-comprehensive-hdfc-ergo.json)|15%|No separate rate|Haryana, Zone 2, OD ₹8,053, non-petrol NCB|
|[Go Digit](../results/pvt-car-satp-go-digit.json)|N/A|29.5%|UP78, UP_Bad, petrol above 1,000 cc, E293|
|[Reliance](../results/pvt-car-comprehensive-reliance.json)|17.5%|No separate rate|UP16 maps to Delhi. C11 gives 22.5%, H3 deducts five points below 1,000 cc|
|[Tata AIG](../results/pvt-car-satp-tata-aig.json)|N/A|Unsupported|Delhi SATP base rows exist. The workbook does not establish the vehicle Type and final incremental payout|

A null percentage with applicable=true means cover exists but no separate rate was established. The resolved package decisions concern the published OD payout only. Never apply OD to TP. No money is calculated.


### HDFC ERGO · package

Follow `HR26` through `CV RTO Mapping!A746:C746` for geographic context. The PDF's Haryana row on page 2 selects Zone 2. Page 1 places ₹8,053 of OD in the below-₹10,000 slab. The non-petrol branch with NCB selects package column 2 and 15% OD. The policy premium proxies for portfolio GWP in this exercise. Exact slab boundaries need review.

### Go Digit · SATP

`4W  RTO!B1609:C1609` maps UP78 to `UP_Bad`. Petrol and 1,086 cc select the above-1,000 band with age “All”. `4W SATP!B293:E293` ends at the Max CD2 value 0.295. Multiplying by 100 gives 29.5%. This is a ceiling interpretation. The invalid manufacturing date stays unknown because this row accepts every age.

### Reliance · package

`RTO List!A1253:E1253` maps UP16 to Delhi. `Make Model wise segment!A397:C397` supplies the KWID segment. In `PRIVATE CAR COMP, SAOD & STP`, C11 gives 22.5%. H3 deducts five percentage points because 999 cc is below 1,000. Check H4 through H6 for add-ons before accepting 17.5%. The sheet caption and filename disagree on month, so preserve that discrepancy in the audit.

### Tata AIG · SATP

Read `General Guidelines!C7:C10` alongside `Pvtcar!G5:BP565`. Delhi base cells V511 through V535 at four-row intervals contain 0.38. The `pci checks` ranges A186:P199 and A690:P703 include zero check values. Neither establishes the vehicle Type mapping and incremental payout. Publishing 38% or 0% would require evidence absent from this bundle. The terminal result is unsupported.

## Scope and assumptions


- The two model-based fuel inferences use [Mahindra specifications](https://auto.mahindra.com/suv/bolero-neo-n10-%28r%29-diesel/NEOM082718116085.html) and [Renault specifications](https://www.renault.co.in/cars/kwid-ice-india/configurator.html). These are assumptions about stock engines. Explicit fuel takes priority. 
- libs/engine/rating.ts reads original workbook values and HDFC PDF rows, caches workbooks per run and attaches source references. Only state and city labels are borrowed from the Digit geographic directory. Manual aliases translate insurer region names. Supplied vintages apply regardless of policy issue date. Confirm vintages for actual settlement.
- For HDFC the exercise uses policy OD as a slab proxy. The PDF mentions comprehensive plus SAOD GWP. Actual portfolio achievement is unknown. Exact threshold cases are held. For Digit, Max CD2 is treated as a percentage ceiling. Strict inequality gaps and cluster notes prevent an automatic payout. Reliance deductions are percentage points. Its January caption differs from the February filename. Standalone ZD and uncertain Tyre/RTI bundles are held. Tata base figures alone cannot verify the payable rate.
- Coverage is intentionally limited. Digit supports private-car SATP, HDFC supports single-zone package and SAOD cases, Reliance supports mapped old-business OD cases with interpretable add-ons, and Tata explains the coverage gap. Novel wording, mixed PDFs, missing labels and OCR errors can lead to abstention or incorrect fields. Calendar age is approximate. Confidence describes evidence quality without statistical calibration. Review the original policy before relying on a result.
