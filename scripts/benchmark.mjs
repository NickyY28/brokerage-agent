import { readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { pages } from "../libs/engine/pdf.ts";
import { analyseText } from "../libs/engine/index.ts";
import { schema } from "../libs/core/report.ts";
import { resolve } from "../libs/engine/rating.ts";

const results = [];
const group = process.argv[2] || "samples";
const suite = ["samples", "synthetic"].includes(group) ? group : "pack";
const fields = [
  "insurer",
  "cover",
  "business",
  "rto",
  "cc",
  "fuel",
  "year",
  "ncb",
  "od",
  "tp",
];
async function run(id, pdf, status, od, tp, expected = {}) {
  const start = performance.now();
  try {
    const r = schema.parse(await analyseText(await pages(pdf)));
    const ms = Math.round(performance.now() - start);
    const repeat = await resolve(r.facts);
    const decision = (x) => [x.status, x.od.rate_percent, x.tp.rate_percent];
    const actual = decision(r);
    const correct = JSON.stringify(actual) === JSON.stringify([status, od, tp]);
    const stable = JSON.stringify(actual) === JSON.stringify(decision(repeat));
    const mismatch = Object.keys(expected).filter(
      (k) => r.facts[k]?.value !== expected[k],
    );
    const missingPages = Object.entries(r.facts)
      .filter(([, v]) => v.value != null && !v.page && !v.basis)
      .map(([k]) => k);
    results.push({
      id,
      expected: [status, od, tp],
      actual,
      correct,
      stable,
      ms,
      mismatch,
      checked: Object.keys(expected).length,
      missingPages,
      traceSteps: r.trace.length,
      reason: r.reason,
    });
  } catch (e) {
    results.push({ id, correct: false, error: String(e) });
  }
}
if (suite === "samples") {
  for (const file of readdirSync("results").filter((x) =>
    x.endsWith(".json"),
  )) {
    const r = JSON.parse(readFileSync(join("results", file)));
    await run(
      file,
      readFileSync(join("sample-policies", file.replace(/json$/, "pdf"))),
      r.status,
      r.od.rate_percent,
      r.tp.rate_percent,
    );
  }
} else if (suite === "pack") {
  // The pack has ten simple fact columns and a trailing free-text reason.
  const rows = readFileSync(join(group, "expected_results.csv"), "utf8")
    .trim()
    .split(/\r?\n/)
    .slice(1);
  for (const line of rows) {
    const [file, ...values] = line.split(",");
    const [status, payout] = values.slice(10);
    const rate = /^(OD|TP) ([\d.]+)%$/.exec(payout);
    if (
      !file ||
      /[\\/]/.test(file) ||
      !file.endsWith(".pdf") ||
      !["ambiguous", "unsupported", "resolved"].includes(status) ||
      (status === "resolved" && !rate)
    )
      throw Error("Invalid expected_results.csv row");
    const expected = Object.fromEntries(
      fields.map((k, i) => [
        k,
        values[i] === "N/A"
          ? null
          : [4, 6, 7, 8, 9].includes(i)
            ? Number(values[i])
            : values[i],
      ]),
    );
    await run(
      file,
      readFileSync(join(group, file)),
      status,
      rate?.[1] === "OD" ? +rate[2] : null,
      rate?.[1] === "TP" ? +rate[2] : null,
      expected,
    );
  }
} else {
  // Fixed expectations from the reference cases. No rating code in the fixture generator.
  for (let i = 0; i < 10; i++) {
    const small = 900 + i * 10,
      large = 1050 + i * 10;
    const cases = [
      [
        "Go Digit",
        "SATP",
        "UP78",
        small,
        "Petrol",
        0,
        null,
        "resolved",
        null,
        15,
      ],
      [
        "Go Digit",
        "SATP",
        "UP78",
        large,
        "Petrol",
        0,
        null,
        "resolved",
        null,
        29.5,
      ],
      [
        "HDFC ERGO",
        "Package",
        "HR26",
        1493,
        "Diesel",
        25,
        8000 + i,
        "resolved",
        15,
        null,
      ],
      [
        "HDFC ERGO",
        "Package",
        "HR26",
        1493,
        "Diesel",
        0,
        14000 + i,
        "resolved",
        10,
        null,
      ],
      [
        "HDFC ERGO",
        "Package",
        "HR26",
        1493,
        "Diesel",
        25,
        10000,
        "ambiguous",
        null,
        null,
      ],
      [
        "HDFC ERGO",
        "SATP",
        "MH02",
        large,
        "Petrol",
        0,
        null,
        "unsupported",
        null,
        null,
      ],
      [
        "Reliance",
        "Package",
        "UP16",
        small,
        "Petrol",
        25,
        4714,
        "resolved",
        17.5,
        null,
      ],
      [
        "Tata AIG",
        "SATP",
        "DL09",
        998,
        "CNG",
        0,
        null,
        "unsupported",
        null,
        null,
      ],
      [
        "Example Insurance",
        "SATP",
        "UP78",
        large,
        "Petrol",
        0,
        null,
        "unsupported",
        null,
        null,
      ],
      [
        "Go Digit",
        "SATP",
        null,
        small,
        "Petrol",
        0,
        null,
        "ambiguous",
        null,
        null,
      ],
    ];
    for (const [
      j,
      [insurer, cover, rto, cc, fuel, ncb, od, status, o, t],
    ] of cases.entries()) {
      const doc = await PDFDocument.create();
      const labels = [
        "CC",
        "Engine Capacity",
        "Cubic Capacity",
        "Engine CC",
        "Engine Displacement",
      ];
      const rows = [
        "Insurer: " + insurer,
        "Policy Type: " + cover,
        "Business Type: Renewal",
        "Make: RENAULT",
        "Model: KWID",
        "Fuel: " + fuel,
        "Year of Manufacture: 2020",
        "Period of Insurance From 01 Mar 2026",
        labels[i % 5] + ": " + cc,
        "NCB: " + ncb + "%",
        "TP Premium: 2519",
      ];
      if (rto) rows.push((i % 2 ? "Registration No: " : "RTO: ") + rto);
      if (i % 2) rows.reverse();
      if (od)
        rows.push(
          "Add-on Covers Selected",
          "Nil Depreciation: 500",
          "Engine Protector: 200",
          "Total Own Damage Premium: " + od,
        );
      doc
        .addPage()
        .drawText(["SYNTHETIC QA " + i + "-" + j, ...rows].join("\n"), {
          x: 35 + i * 2,
          y: 760,
          size: 10 + (i % 5),
          lineHeight: 22,
        });
      await run(i + "-" + j, await doc.save(), status, o, t, {
        rto,
        cc,
        fuel,
        ncb,
        od,
      });
    }
  }
}
if (!results.length) throw Error("Empty suite");
const times = results
  .map((r) => r.ms)
  .filter(Number.isFinite)
  .sort((a, b) => a - b);
const summary = {
  suite,
  total: results.length,
  correct: results.filter((r) => r.correct).length,
  wrongPayouts: results.filter(
    (r) => !r.correct && r.actual?.slice(1).some((x) => x !== null),
  ).length,
  checked: results.reduce((n, r) => n + (r.checked || 0), 0),
  fieldErrors: results.reduce((n, r) => n + (r.mismatch?.length || 0), 0),
  p95ms: times[Math.ceil(times.length * 0.95) - 1],
};
mkdirSync(".local", { recursive: true });
writeFileSync(
  ".local/" + suite + "-benchmark.json",
  JSON.stringify({ summary, results }, null, 2),
);
console.log(summary);
if (
  results.some(
    (r) =>
      !r.correct ||
      !r.stable ||
      r.mismatch.length ||
      r.missingPages.length ||
      !r.traceSteps,
  )
)
  process.exitCode = 1;
