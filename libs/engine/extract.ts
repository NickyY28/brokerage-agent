import type { Report } from "@/libs/core/report";

export type Facts = Report["facts"];
type Value = string | number | null;
const brands: Record<string, RegExp> = {
  "HDFC ERGO": /\bHDFC\s*ERGO\b/i,
  "Go Digit": /\bG[oe]\s*Digit\b/i,
  Reliance: /\b(?:Reliance|IndusInd)\b/i,
  "Tata AIG": /\bTata\s*AIG\b/i,
};

export const brand = (s: string) =>
  Object.keys(brands).find((k) => brands[k].test(s)) ?? null;
const upper = (s: string) => s.trim().toUpperCase();
const title = (s: string) => s[0].toUpperCase() + s.slice(1).toLowerCase();

export const fuel = (s: string) =>
  /^(gasoline|petrol)$/i.test(s)
    ? "Petrol"
    : s.length <= 3
      ? upper(s)
      : title(s);
export const cover = (s: string) =>
  /package|comprehensive/i.test(s)
    ? "Package"
    : /damage|saod/i.test(s)
      ? "SAOD"
      : "SATP";
export const rto = (s: string) =>
  upper(s.slice(0, 2)) + s.replace(/\D/g, "").padStart(2, "0");

export function parse(docs: string[]) {
  const f: Facts = {};
  const get = (k: string) => f[k]?.value;
  function find(
    key: string,
    regex: RegExp,
    convert: (v: string) => Value = (s) => s.trim(),
    check = false
  ) {
    const hits = new Map<string | number, number>();
    docs.forEach((text, i) => {
      for (const m of text.matchAll(new RegExp(regex.source, "gim"))) {
        const v = convert(m[1].trim());
        if (v !== null && v !== "" && !Number.isNaN(v) && !hits.has(v))
          hits.set(v, i + 1);
      }
    });
    const [value, page] = hits.entries().next().value ?? [null, null];
    f[key] =
      check && hits.size > 1
        ? {
            value: null,
            page: null,
            conflicts: Array.from(hits, ([value, page]) => ({ value, page })),
          }
        : { value, page };
  }
  find(
    "vehicle_class",
    /\b(private car|two[ -]wheeler|commercial vehicle|motorcycle|goods carrying vehicle) (?:package |liability only |comprehensive )?policy/,
    (v) => (v.toLowerCase() === "private car" ? "Private car" : "Other"),
    true
  );
  find(
    "insurer",
    /^(?!.*previous insurer)([^\n]{0,65}?(?:HDFC\s*ERGO|Go Digit|Reliance|IndusInd|Tata AIG)\s+(?:General Insurance|Private Car|as your Insurer))/,
    brand
  );
  if (!get("insurer"))
    find("insurer", /^\s*(?:current )?insurer\s*[:=-]\s*(.+)/, brand);
  find(
    "previous_insurer",
    /(?:previous insurer(?: name)?[ :|.-]+|previous policy no\.?[^\n]{0,100}? of |previous insurance details:\s*Name of the Insurer: *)([^\n]+)/,
    (v) => brand(v) || v
  );
  if (!get("previous_insurer"))
    find(
      "previous_insurer",
      /previous insurer\s*\nPrevious Policy No[\s\S]{0,180}?\n([^\n]+ General Insurance Limited)/,
      brand
    );
  find(
    "business",
    /business(?: type)?[ :|-]+(new|renewal|rollover)\b/,
    title,
    true
  );
  find(
    "cover",
    /\b((?:private car |auto secure - )?(?:liability only|stand[ -]?alone (?:tp|third party)|SATP|comprehensive|package|SAOD|stand[ -]?alone own damage)) policy(?! wording)/,
    cover,
    true
  );
  if (!get("cover") && !f.cover.conflicts)
    find(
      "cover",
      /policy type[ :|-]+(SATP|SAOD|Package|Comprehensive|Liability Only)/,
      cover,
      true
    );
  find(
    "rto",
    /\b(?:registration (?:no|number)|regn\.? no|rto(?: code)?)[. :|_-]*([a-z]{2}[ -]?\d{1,2})/,
    rto,
    true
  );
  find(
    "cc",
    /\b(?:cubic capacity(?: watts)?|c{2,4}(?:\/(?:hp|kw))?|engine capacity)[ :|_-]*(\d{3,5})\b/,
    Number,
    true
  );
  find(
    "year",
    /(?:year of (?:manufacture|mfg)|mfg\.? (?:month & )?year|manufacture year)[. :|-]*(?:[A-Z]{3}-)?((?:19|20)\d\d)/,
    Number
  );
  find("registration_year", /year of regn\.? *(20\d\d)/, Number);
  find("age", /vehicle age[ :|-]+(\d{1,2})\b/, Number);
  find(
    "start_year",
    /(?:from|policy start date|effective date)[ :|-]+(?:[0-9:]+ Hrs on )?\d{1,2}[ /-](?:[A-Za-z]{3}|\d{1,2})[, /-]+(20\d\d)/,
    Number
  );
  find(
    "make",
    /(?<!Let.s )\bMake(?: *\/ *Model(?: & Variant)? *\/?)?[ :|]+([a-z]+)\b(?! *\/ *model)/,
    upper
  );
  find(
    "model",
    /\bModel(?:\/Vehicle Variant \(Sub-Type\)| & Variant +\w+| *\/ +\w+ *\/)?[ :|]+([A-Z0-9][^\n|]*?)(?= +(?:Period of|CC\/|\/ Mfg|Fuel|Year|Registration)|[|\n]|$)/,
    upper
  );
  find(
    "fuel",
    /(?<!bi )\bfuel(?: type)?[ :|-]+(petrol|diesel|cng|lpg|hybrid|electric|ev)\b/,
    fuel,
    true
  );
  find("ncb", /\b(?:NCB|no claim bonus)[ :|_-]*(\d{1,2}) *%/, Number, true);
  if (get("ncb") === null && !f.ncb.conflicts)
    find("ncb", /deduct (\d+) *% for NCB/, Number);
  const labels = {
    od: "(?:net |total )?(?:own damage|od) premium",
    tp: "(?:net |total )?(?:liability|tp) premium",
    net: "(?:net|total package) premium",
    gross: "(?:total(?: policy)?|final|gross) premium",
    basic_tp: "basic (?:tp premium|third-party liability)",
  };
  for (const [key, label] of Object.entries(labels)) {
    find(
      key,
      new RegExp(
        "(?<!basic )\\b" +
          label +
          "(?: *\\([^\\n)]{1,24}\\))?[ =:₹|¢ahdztx()Oo>.-]*([\\d,]+(?:\\.\\d+)?)\\b(?!\\))"
      ),
      (v) => Number(v.replaceAll(",", "")),
      key === "od"
    );
  }
  find(
    "addons",
    /add[ -]?on cover\/s opted([^\f]{0,450}?)total own damage premium/,
    (v) =>
      v
        .split("\n")
        .filter((s) =>
          /depreciation|expenses|protect|belongings|assistance|tyre|invoice|rsa/i.test(
            s
          )
        )
        .join(", ")
  );
  return derive(f);
}

export function derive(f: Facts) {
  const get = (k: string) => f[k]?.value;
  if (get("previous_insurer") && get("insurer"))
    f.business = {
      value:
        get("insurer") === get("previous_insurer") ? "Renewal" : "Rollover",
      page: f.previous_insurer.page,
      basis: "Compare current and previous insurers",
    };
  if (!get("year") && get("registration_year"))
    f.year = {
      value: null,
      page: f.registration_year.page,
      basis:
        "Invalid or missing manufacture year. Registration year retained separately.",
    };
  if (
    get("age") == null &&
    get("year") &&
    get("start_year") &&
    Number(get("start_year")) >= Number(get("year"))
  )
    f.age = {
      value: Number(get("start_year")) - Number(get("year")),
      page: f.year.page,
      basis: "Approximate calendar age from start year minus manufacture year",
    };
  if (get("cover") === "SATP" && get("tp") == null && get("net"))
    f.tp = { ...f.net, basis: "SATP net premium including ancillary covers" };
  const specs = [
    [
      "MAHINDRA",
      "BOLERO NEO N10",
      1493,
      "Diesel",
      "https://auto.mahindra.com/suv/bolero-neo-n10-%28r%29-diesel/NEOM082718116085.html",
    ],
    [
      "RENAULT",
      "KWID 1 0",
      999,
      "Petrol",
      "https://www.renault.co.in/cars/kwid-ice-india/configurator.html",
    ],
  ] as const;
  if (!get("fuel") && !f.fuel.conflicts)
    for (const [make, model, cc, value, url] of specs) {
      if (
        get("make") === make &&
        String(get("model"))
          .replace(/[^A-Z0-9]+/g, " ")
          .startsWith(model) &&
        get("cc") === cc
      )
        f.fuel = {
          value,
          page: f.model.page,
          basis: "Inferred from model and cc • " + url,
        };
    }
  return f;
}
