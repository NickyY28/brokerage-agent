import { validate } from "./validation";
import Excel from "exceljs";
import mupdf from "mupdf";
import { readFileSync, readdirSync } from "node:fs";
import { basename } from "node:path";
import { states, regions } from "@/libs/engine/regions";
import type { Report } from "@/libs/core/report";
import type { Facts } from "@/libs/engine/extract";

const folders: Record<string, string> = {
  "Go Digit": "godigit",
  Reliance: "reliance-indusind",
  "HDFC ERGO": "hdfc-ergo",
  "Tata AIG": "tata-aig",
};
const cards = new Map(
  Object.entries(folders).map(([name, folder]) => [
    name,
    readdirSync("raters/" + folder, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => /^[^/]+\/[^/]+\.(xlsx|pdf)$/.test(file))
      .sort()
      .map((file) => "raters/" + folder + "/" + file)[0],
  ]),
);
type Row = { i: number; c: (string | number | null)[] };
const books = new Map<string, Promise<Excel.Workbook>>();
async function sheet(company: string, title: string) {
  if (!books.has(company))
    books.set(company, new Excel.Workbook().xlsx.readFile(cards.get(company)!));
  const book = await books.get(company)!;
  const rows: Row[] = [];
  book.getWorksheet(title)!.eachRow((row) => {
    const c: Row["c"] = [];
    row.eachCell((cell, j) => {
      const v =
        cell.type === Excel.ValueType.Formula ? cell.result : cell.value;
      c[j] = typeof v === "number" ? v : cell.text.trim();
    });
    rows.push({ i: row.number, c });
  });
  return rows;
}
class Gap extends Error {
  constructor(
    message: string,
    public status: "unsupported" | "ambiguous" = "unsupported",
  ) {
    super(message);
  }
}
function only<T>(items: T[], where: string) {
  if (!items.length) throw new Gap("No matching row in " + where);
  if (items.length > 1)
    throw new Gap("Multiple candidates in " + where, "ambiguous");
  return items[0];
}
function within(band: string, v: number) {
  if (!band || band === "All") return true;
  if (band.startsWith("<")) return v < Number(band.slice(1));
  if (band.startsWith(">")) return v > Number(band.slice(1));
  const [lo, hi] = band.split("-").map(Number);
  return v >= lo && v <= hi;
}
type Log = (step: string, source: string) => void;
type Values = Record<string, string | number | null>;
function need(f: Values, ...keys: string[]) {
  const missing = keys.filter((k) => f[k] == null || f[k] === "");
  if (missing.length)
    throw new Gap(
      "Missing or conflicting fields: " + missing.join(", "),
      "ambiguous",
    );
}

async function geography(f: Values, log: Log) {
  const { i, c } = only(
    (await sheet("Go Digit", "CV RTO Mapping")).filter((r) => r.c[1] === f.rto),
    "CV RTO Mapping!A3:C1923",
  );
  log(
    c[1] + " → " + c[2] + " / " + c[3] + " (geography only)",
    basename(cards.get("Go Digit")!) + " • CV RTO Mapping!A" + i + ":C" + i,
  );
}
async function digit(f: Values, log: Log) {
  if (f.cover !== "SATP")
    throw new Gap("Only the 4W SATP grid is implemented for Digit.");
  need(f, "rto", "fuel", "cc");
  const geo = "4W  RTO";
  const row = only(
    (await sheet("Go Digit", geo)).filter((r) => r.c[2] === f.rto),
    geo + "!B3:C1724",
  );
  const cluster = String(row.c[3]);
  log(f.rto + " → 4WTP cluster " + cluster, geo + "!B" + row.i + ":C" + row.i);
  if (/decline/i.test(cluster)) throw new Gap("Cluster explicitly declined.");
  const rows = (await sheet("Go Digit", "4W SATP")).filter(
    (r) => r.c[2] === cluster,
  );
  const fuel = String(f.fuel).toLowerCase();
  const { i, c } = only(
    rows.filter(({ c }) => {
      const segment = String(c[3]).toLowerCase().replaceAll(" ", "");
      if (
        !segment.startsWith(fuel) ||
        !within(segment.slice(fuel.length), Number(f.cc))
      )
        return false;
      if (c[4] !== "All") need(f, "age");
      return within(String(c[4]), Number(f.age));
    }),
    "4W SATP!B3:F328",
  );
  log(
    f.fuel +
      " " +
      f.cc +
      " cc → " +
      c[3] +
      ", age " +
      c[4] +
      ". Max CD2 = " +
      c[5],
    "4W SATP!B" + i + ":E" + i,
  );
  for (const r of rows)
    if (r.c[6]) {
      log(String(r.c[6]), "4W SATP!F" + r.i);
      throw new Gap(
        "Cluster exception requires confirmation before payout.",
        "ambiguous",
      );
    }
  if (typeof c[5] !== "number" || c[5] < 0)
    throw new Gap("Missing or invalid Max CD2.");
  return Number((c[5] * 100).toFixed(5));
}

type Line = { text: string; x: number; y: number };
async function hdfc(f: Values, log: Log) {
  if (f.cover === "SATP")
    throw new Gap(
      "Page 1 lists Package and SAOD only. SATP excluded from slabs.",
    );
  need(f, "rto", "od", "fuel");
  await geography(f, log);
  const state = states[String(f.rto).slice(0, 2)];
  if (!state)
    throw new Gap("No verified single-zone state mapping for this RTO.");
  const doc = mupdf.Document.openDocument(
    readFileSync(cards.get("HDFC ERGO")!),
    "application/pdf",
  );
  const locations: { page: number; zone: number }[] = [];
  let table = "";
  try {
    for (let n = 0; n < doc.countPages(); n++) {
      const p = doc.loadPage(n);
      const text = p.toStructuredText("");
      if (!n) table = text.asText();
      const lines: Line[] = JSON.parse(text.asJSON()).blocks.flatMap(
        (b: { lines?: Line[] }) => b.lines ?? [],
      );
      const headers = ["Zone-1", "Zone-2"].map((z) =>
        lines.find((l) => l.text.trim() === z),
      );
      const cells = lines.filter(
        (l) => l.text.trim().toLowerCase() === state.toLowerCase(),
      );
      if (cells.length === 2 && headers[0] && headers[1]) {
        const x = Math.max(...cells.map((l) => l.x));
        locations.push({
          page: n + 1,
          zone: x >= (headers[0].x + headers[1].x) / 2 ? 2 : 1,
        });
      }
      text.destroy();
      p.destroy();
    }
  } finally {
    doc.destroy();
  }
  const { page, zone } = only(locations, "state tables pp. 1–2");
  log(
    f.rto + " prefix → " + state + " (state code convention) → Zone " + zone,
    "p. " + page + " • " + state + " row, Zone-" + zone,
  );
  const od = Number(f.od),
    bounds = [10000, 50000, 100000, 200000];
  if (od <= 0 || bounds.includes(od))
    throw new Gap(
      "Premium is nonpositive or on an unclear slab boundary.",
      "ambiguous",
    );
  const slab = bounds.filter((x) => od > x).length;
  const petrol = ["Petrol", "EV", "Electric", "Hybrid"].includes(
    String(f.fuel),
  );
  if (!petrol && f.business !== "New") need(f, "ncb");
  const ncb = f.business === "New" || Boolean(f.ncb);
  const col = (f.cover === "Package" ? 0 : 3) + (petrol ? 0 : ncb ? 1 : 2);
  const rows = Array.from(table.matchAll(/^([<>]\S+)((?:\s+\d+\.\d+%){6})/gm));
  if (rows.length !== 10) throw new Gap("Unexpected HDFC slab table layout.");
  const line = rows[5 * (zone - 1) + slab];
  const rates = line[2].trim().split(/\s+/);
  log(
    f.fuel +
      " → " +
      (petrol ? "Petrol" : "Non-petrol") +
      ", " +
      (petrol ? "both NCB bands" : ncb ? "NCB" : "N-NCB") +
      ". Use OD ₹" +
      od +
      " as the challenge slab proxy for GWP.",
    "p. 1 • slab and fuel notes",
  );
  log(
    f.cover +
      " column " +
      (col + 1) +
      " → " +
      rates[col] +
      " on OD. No separate TP rate published.",
    "p. 1 • Zone " + zone + " • " + line[1],
  );
  return parseFloat(rates[col]);
}

async function reliance(f: Values, log: Log) {
  need(f, "business", "rto", "make", "model", "cc", "fuel");
  const title = "PRIVATE CAR COMP, SAOD & STP";
  if (f.business === "New" || f.cover === "SATP")
    throw new Gap(
      "Old business OD table cannot establish this payout. " + title + "!A1:H2",
    );
  const geo = only(
    (await sheet("Reliance", "RTO List")).filter((r) => r.c[2] === f.rto),
    "RTO List!A2:E1502",
  );
  const city = String(geo.c[3]);
  log(
    f.rto + " → " + geo.c[5] + " / " + city + " (insurer region)",
    "RTO List!A" + geo.i + ":E" + geo.i,
  );
  const model = only(
    (await sheet("Reliance", "Make Model wise segment")).filter(
      ({ c }) =>
        String(c[1]).toUpperCase() === f.make &&
        (String(f.model) + " ").startsWith(String(c[2]).toUpperCase() + " "),
    ),
    "Make Model wise segment!A2:C536",
  );
  log(
    model.c[1] +
      " " +
      model.c[2] +
      " → " +
      model.c[3] +
      ". The old business table uses fuel and region.",
    "Make Model wise segment!A" + model.i + ":C" + model.i,
  );
  const grid = await sheet("Reliance", title);
  const { i, c } = only(
    grid.filter((r) => regions[r.i]?.split("|").includes(city.toLowerCase())),
    title + "!B3:B17",
  );
  const col =
    f.cover === "SAOD"
      ? 5
      : ["Petrol", "CNG", "LPG"].includes(String(f.fuel))
        ? 3
        : 4;
  let rate = c[col];
  if (typeof rate !== "number") throw new Gap("Missing numeric rate.");
  log(
    city +
      " → " +
      c[2] +
      ", " +
      grid.find((r) => r.i === 2)!.c[col] +
      " = " +
      rate +
      "% on OD only. Sheet caption Jan-26 inside Feb-26 workbook.",
    title +
      "!" +
      String.fromCharCode(64 + col) +
      i +
      " • B" +
      i +
      ", C2:E2, H2",
  );
  if (Number(f.cc) < 1000) {
    const deduction = Number(
      String(grid.find((r) => r.i === 3)?.c[8]).match(/(\d+)%/)?.[1],
    );
    rate -= deduction;
    log(
      f.cc +
        " < 1000 cc → subtract " +
        deduction +
        " percentage points → " +
        rate +
        "%",
      title + "!H3",
    );
  }
  const addons = String(f.addons ?? "");
  if (
    !addons ||
    /tyre|invoice|\brti\b/i.test(addons) ||
    (/depreciation|\bzd\b/i.test(addons) && !addons.includes(", "))
  )
    throw new Gap(
      "Cannot rule out standalone ZD or Tyre / RTI adjustment. " +
        title +
        "!H4:H6",
      "ambiguous",
    );
  log(
    "Multiple covers, no standalone ZD or Tyre / RTI bundle identified. EW is a separate product.",
    title + "!H4:H6",
  );
  return rate;
}

async function tata(f: Values, log: Log): Promise<never> {
  need(f, "business", "fuel", "rto");
  const grid = await sheet("Tata AIG", "Pvtcar");
  log(
    String(
      (await sheet("Tata AIG", "General Guidelines")).find((r) => r.i === 7)
        ?.c[3],
    ),
    "General Guidelines!C7:C10",
  );
  const fuel =
    f.fuel === "Petrol"
      ? "Other Than Diesel"
      : f.fuel === "EV"
        ? "Electric"
        : f.fuel;
  const business = f.business === "New" ? "Brand New" : f.business;
  const matches = (r: Row, col: number) =>
    r.c[col] === business && r.c[col + 1] === fuel && r.c[col + 2] === f.cover;
  const rows = grid.filter((r) => matches(r, 8));
  log(
    business +
      ", " +
      fuel +
      ", " +
      f.cover +
      " → " +
      rows.length +
      " candidate rows. Type and cluster still required.",
    "Pvtcar!G5:BP565",
  );
  if (
    String(f.rto).startsWith("DL") &&
    grid.find((r) => r.i === 5)?.c[22] === "DELHI"
  ) {
    await geography(f, log);
    const refs = rows.map((r) => "V" + r.i).join(", ");
    log(
      "Delhi base values " +
        Array.from(new Set(rows.map((r) => r.c[22]))).join(", ") +
        " (" +
        refs +
        ") cannot establish eligibility or incremental GWP payout.",
      "Pvtcar!V5 • F3 • General Guidelines!C5",
    );
    const hits = (await sheet("Tata AIG", "pci checks")).filter((r) =>
      matches(r, 2),
    );
    const ranges: number[][] = [];
    for (const { i } of hits) {
      const last = ranges.at(-1);
      if (last && last[1] === i - 1) last[1] = i;
      else ranges.push([i, i]);
    }
    if (hits.length)
      log(
        "Delhi check values across NCB and business slabs: " +
          Array.from(new Set(hits.map((r) => r.c[16]))).join(", ") +
          ". These checks do not establish the payable percentage.",
        "pci checks!P3 • " +
          ranges.map(([a, b]) => "A" + a + ":P" + b).join(", "),
      );
  }
  throw new Gap(
    "No authoritative make/model → Type crosswalk or complete incremental rule. A base cell alone cannot prove a payable rate.",
  );
}

export async function resolve(facts: Facts): Promise<Report> {
  facts = validate(structuredClone(facts));
  const f: Values = Object.fromEntries(
    Object.entries(facts).map(([k, v]) => [k, v.value]),
  );
  const trace: Report["trace"] = [];
  const log: Log = (step, source) => trace.push({ step, source });
  const company = String(f.insurer);
  const component = (excluded: string) => ({
    applicable: f.cover ? f.cover !== excluded : null,
    rate_percent: null,
  });
  const result: Report = {
    facts,
    grid: cards.get(company) ?? null,
    trace,
    od: component("SATP"),
    tp: component("SAOD"),
    status: "resolved",
    confidence: "medium",
    reason:
      "Unique lookup under the stated assumptions. Verify OCR and any inferred inputs before use.",
  };
  try {
    for (const [key, fact] of Object.entries(facts)) {
      if (!fact.issue) continue;
      log(
        key + " - " + fact.issue,
        fact.page ? "Policy p. " + fact.page : "See field evidence",
      );
      if (
        ["insurer", "cover", "vehicle_class"].includes(key) ||
        (company === "HDFC ERGO" &&
          key === "business" &&
          !["Petrol", "EV", "Electric", "Hybrid"].includes(String(f.fuel)))
      )
        throw new Gap("Unverified " + key, "ambiguous");
    }
    if (!f.insurer)
      throw new Gap(
        "Extraction incomplete: issuing insurer not identified. No grid selected.",
        "ambiguous",
      );
    if (f.vehicle_class === "Other")
      throw new Gap("Outside private car scope.");
    if (!result.grid)
      throw new Gap("No supplied commission grid for " + company + ".");
    need(f, "cover");
    log(
      company +
        " • " +
        f.cover +
        " • " +
        (f.business || "business unknown") +
        ". Use supplied grid vintage.",
      "Policy facts below",
    );
    for (const [k, v] of Object.entries(facts)) {
      if (v.basis) log(k + " - " + (v.value ?? v.rawValue ?? "unverified"), v.basis);
    }
    const resolvers: Record<string, typeof digit> = {
      "Go Digit": digit,
      "HDFC ERGO": hdfc,
      Reliance: reliance,
      "Tata AIG": tata,
    };
    const rate = await resolvers[company](f, log);
    if (!(rate > 0 && rate <= 100) && !(company === "Go Digit" && rate === 0))
      throw new Gap("No positive supported payout.");
    result[company === "Go Digit" ? "tp" : "od"].rate_percent = rate;
  } catch (e) {
    if (!(e instanceof Gap)) throw e;
    result.status = e.status;
    result.confidence = "low";
    result.reason = e.message;
    log(e.message, "Decision withheld");
  }
  return result;
}
