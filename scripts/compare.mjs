import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { pages } from "../libs/engine/pdf.ts";
import { analyseText } from "../libs/engine/index.ts";
import { configuration } from "../libs/engine/llm.ts";
import { schema } from "../libs/core/report.ts";
import { PDFDocument } from "pdf-lib";

const [dir, split = "dev", mode = "local"] = process.argv.slice(2);
if (
  !dir ||
  !["dev", "holdout", "probes"].includes(split) ||
  !["local", "hybrid", "ollama"].includes(mode)
)
  throw Error(
    "Usage: pnpm benchmark:compare PACK_DIR [dev|holdout|probes] [local|hybrid|ollama]",
  );
const labels = readFileSync(new URL("./motor-labels.json", import.meta.url));
const hash = (data) => createHash("sha256").update(data).digest("hex");
const cases = JSON.parse(labels)
  .filter((x) => x.split === split)
  .map((c) => {
    const pdf = readFileSync(join(dir, "policies", c.file));
    if (hash(pdf) !== c.sha256)
      throw Error("Unexpected PDF bytes for " + c.file);
    return { ...c, pdf };
  });
// Isolate model lift on fields that are not written as a normal label/value pair.
if (split === "probes") {
  const prompts = [
    ["Propulsion uses Gasoline", "Petrol", 1197, 29.5],
    ["The declared fuel is Diesel", "Diesel", 1997, 30],
    ["This vehicle runs on Petrol", "Petrol", 998, 15],
    ["Fuel information unavailable", null, 998, null],
    ["Fuel: Petrol\nFuel: Diesel", null, 1197, null],
  ];
  for (const [line, fuel, cc, rate] of prompts) {
    const doc = await PDFDocument.create();
    doc
      .addPage()
      .drawText(
        [
          "Synthetic QA schedule",
          "Insurer: Go Digit",
          "Policy Type: SATP",
          "Previous Insurer: Go Digit",
          "Business Type: Renewal",
          "Make: Toyota",
          "Model: Test",
          "Vehicle Age: 4",
          "Manufacture Year: 2022",
          "Net Premium: 2000",
          "Gross Premium: 2360",
          "RTO: UP78",
          "CC: " + cc,
          line,
        ].join("\n"),
        { x: 48, y: 740, size: 12 },
      );
    cases.push({
      file: "probe-" + (cases.length + 1),
      pdf: await doc.save(),
      facts: { fuel },
      decision: [rate === null ? "ambiguous" : "resolved", null, rate],
    });
  }
}
if (!cases.length) throw Error("Empty test set");
let config;
if (mode === "hybrid") {
  if (!process.env.LLM_BASE_URL) process.loadEnvFile(".env");
  config = configuration();
  if (!config) throw Error("Missing LLM configuration");
} else if (mode === "ollama") {
  const model = "deepseek-coder:1.3b";
  const baseURL = "http://127.0.0.1:11434";
  config = {
    model,
    baseURL,
    apiKey: "",
    generate: async (instruction, input) => {
      const response = await fetch(baseURL + "/api/chat", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(120000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          stream: false,
          options: {
            num_ctx: 2048,
            num_gpu: 0,
            temperature: 0,
            num_predict: 320,
          },
          messages: [
            { role: "system", content: instruction },
            { role: "user", content: JSON.stringify(input) },
          ],
          format: {
            type: "object",
            required: ["fields"],
            properties: {
              fields: {
                type: "array",
                items: {
                  type: "object",
                  required: ["field", "page", "quote", "value"],
                  properties: {
                    field: { type: "string" },
                    page: { type: "integer" },
                    quote: { type: "string" },
                    value: { type: "string" },
                  },
                },
              },
            },
          },
        }),
      });
      if (!response.ok)
        throw Object.assign(Error("Local inference failed"), {
          status: response.status,
        });
      return JSON.parse((await response.json()).message.content);
    },
  };
}
const rows = [];
function score(c, r) {
  const keys = Object.keys(c.facts);
  const mismatch = keys.filter((k) => r.facts[k]?.value !== c.facts[k]);
  const present = keys.filter((k) => c.facts[k] !== null);
  const predicted = keys.filter((k) => r.facts[k]?.value != null);
  const hits = present.filter((k) => !mismatch.includes(k));
  const actual = [r.status, r.od.rate_percent, r.tp.rate_percent];
  return {
    actual,
    correct: c.decision
      ? JSON.stringify(actual) === JSON.stringify(c.decision)
      : null,
    mismatch,
    hits: hits.length,
    present: present.length,
    predicted: predicted.length,
    missingEvidence: hits.filter((k) => r.facts[k].page !== 1),
    wrongRate: c.decision
      ? actual.slice(1).some((v, i) => v !== null && v !== c.decision[i + 1])
      : null,
  };
}
for (const c of cases) {
  const start = performance.now();
  const docs = await pages(c.pdf),
    t = performance.now();
  const local = score(c, schema.parse(await analyseText(docs)));
  const row = {
    file: c.file,
    readMs: Math.round(t - start),
    local,
    localMs: Math.round(performance.now() - t),
  };
  if (config) {
    const modelStart = performance.now();
    const r = schema.parse(
      await analyseText(
        docs,
        config,
        undefined,
        (event) => (row.model = event),
      ),
    );
    row.hybridMs = Math.round(performance.now() - modelStart);
    row.hybrid = score(c, r);
    row.fixed = local.mismatch.filter((k) => !row.hybrid.mismatch.includes(k));
    row.regressed = row.hybrid.mismatch.filter(
      (k) => !local.mismatch.includes(k),
    );
    if (row.model.outcome === "fallback")
      console.log(c.file, row.model.status ?? "transport or invalid response");
  }
  rows.push(row);
  if ([400, 401, 403, 429].includes(row.model?.status)) break;
}
const summary = {};
for (const key of config ? ["local", "hybrid"] : ["local"]) {
  const scores = rows.map((r) => r[key]);
  const sum = (k) => scores.reduce((n, s) => n + Number(s[k]), 0);
  const times = rows.map((r) => r[key + "Ms"]).sort((a, b) => a - b);
  const pct = (n, d) => (d ? Number(((100 * n) / d).toFixed(2)) : null);
  summary[key] = {
    hits: sum("hits"),
    present: sum("present"),
    predicted: sum("predicted"),
    correct: sum("correct"),
    scored: scores.filter((s) => s.correct !== null).length,
    wrongRates: sum("wrongRate"),
    missingEvidence: scores.flatMap((s) => s.missingEvidence).length,
  };
  const s = summary[key];
  s.precisionPct = pct(s.hits, s.predicted);
  s.recallPct = pct(s.hits, s.present);
  s.decisionPct = pct(s.correct, s.scored);
  s.p95ms = times[Math.ceil(times.length * 0.95) - 1];
}
if (config)
  summary.model = {
    returned: rows.filter((r) => r.model.outcome === "returned").length,
    skipped: rows.filter((r) => r.model.outcome === "skipped").length,
    fallback: rows.filter((r) => r.model.outcome === "fallback").length,
    fixed: rows.flatMap((r) => r.fixed).length,
    regressed: rows.flatMap((r) => r.regressed).length,
    accepted: rows.flatMap((r) => r.model.fields ?? []).length,
  };
const report = {
  split,
  model: config?.model,
  labelHash: hash(labels),
  complete: rows.length === cases.length,
  summary,
  rows,
};
mkdirSync(".local", { recursive: true });
const path = ".local/" + split + "-" + mode + "-comparison.json";
writeFileSync(path, JSON.stringify(report, null, 2));
console.log(path, summary);
const result = summary.hybrid ?? summary.local;
if (
  !report.complete ||
  summary.model?.fallback ||
  summary.model?.regressed ||
  summary.model?.returned === 0 ||
  result.correct !== result.scored ||
  result.hits !== result.present ||
  result.hits !== result.predicted ||
  Object.values(summary).some((s) => s.wrongRates || s.missingEvidence)
)
  process.exitCode = 1;
