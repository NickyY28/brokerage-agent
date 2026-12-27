import { canonicalize } from "./field-aliases";
import {
  amount,
  placeholder,
  registration,
  reconcileAge,
  validate,
} from "./validation";
import { vehicleSpecs } from "./vehicle-specs";
import { adjacent, contextualize } from "./layout";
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
export function issuer(raw: string) {
  if (placeholder(raw)) return null;
  const name = raw.trim().replace(/[.,]+$/, "");
  if (
    /^(?:unknown|missing|not available|n\/?a|none)$/i.test(name) ||
    /previous|prior|@|\d{5}/i.test(name)
  )
    return null;
  return (
    brand(name) ??
    (/^[a-z][a-z &.'()-]{1,75}\b(?:insurance|assurance|insurer)\b(?: company| co\.?| ltd| limited| india| corporation)*$/i.test(
      name,
    )
      ? name.toUpperCase()
      : null)
  );
}

export function parse(input: string[]) {
  const docs = input.map(contextualize).map((page) =>
    [page, ...adjacent(page)]
      .flatMap((s) => s.split("\n").map(canonicalize))
      .join("\n")
      // OCR can merge the registration and the adjacent policy end date.
      .replace(
        /(^RTO: [^\n]+?) +to +(?=\d{1,2}[ -][a-z]{3,9}[ -]\d{4}\b)/gim,
        "$1\nTo ",
      )
      .replace(/^[ \t]+/gm, "")
      .replace(
        /^(?:type of policy|coverage type|cover type)\b/gim,
        "Policy Type",
      )
      .replace(/^manufacturer[ \t]*[:|-]+/gim, "Make: ")
      .replace(
        /^(?:vehicle )?reg(?:istration|n)?\.? (?:mark|no\.?|number)\b/gim,
        "Registration No",
      )
      .replace(
        /^(?:policy type|cover type)[ :|-]+(?:tp only|third[ -]party only|stand[ -]?alone (?:tp|third[ -]party))\b/gim,
        "Policy Type: SATP",
      )
      .replace(
        /^(?:policy type|cover type)[ :|-]+(?:od only|stand[ -]?alone own damage)\b/gim,
        "Policy Type: SAOD",
      )
      .replace(/^no[ -]claim bonus(?: \(ncb\))?/gim, "NCB")
      .replace(
        /\b(?:engine capacity|cubic capacity|displacement)\s*\((?:cc|cm\u00b3)\)/gi,
        "CC",
      )
      .replace(/\b(?:engine displacement|engine size)\b/gi, "Engine Capacity")
      .replace(/\bthird[ -]party premium\b/gi, "TP Premium")
      .replace(/(premium[ :|=-]*)(?:rs\.?|inr|\u20b9)[ \t]*/gi, "$1 "),
  );

  const f: Facts = {};
  const get = (k: string) => f[k]?.value;
  function find(
    key: string,
    regex: RegExp,
    convert: (v: string) => Value = (s) => s.trim(),
    check = false,
  ) {
    const hits = new Map<string | number, number>();
    const prior = f[key];
    if (prior?.value != null && prior.page != null)
      hits.set(prior.value, prior.page);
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
    true,
  );
  find(
    "insurer",
    /^(?!.*(?:previous|prior|last insurer))[ \t]*(?:(?:current )?insurer(?: name)?|issued by|underwritten by)[ :=|-]+([^|\n]+)/,
    issuer,
    true,
  );
  if (!get("insurer") && !f.insurer.conflicts)
    find(
      "insurer",
      /^(?!.*(?:previous|prior|last insurer))([^\n]{0,65}?(?:HDFC\s*ERGO|Go Digit|Reliance|IndusInd|Tata AIG)\s+(?:General Insurance|Private Car|as your Insurer))/,
      brand,
      true,
    );
  if (!get("insurer") && !f.insurer.conflicts)
    find(
      "insurer",
      /^([a-z][a-z &.'()-]{1,75}\b(?:insurance|assurance)(?: company| co\.?| ltd| limited| india| corporation)+\.?)$/,
      issuer,
      true,
    );
  find(
    "previous_insurer",
    /(?:previous insurer(?: name)?[ :|.-]+|previous policy no\.?[^\n]{0,100}? of |previous insurance details:\s*Name of the Insurer: *)([^\n]+)/,
    (v) =>
      /^previous policy/i.test(v) || placeholder(v) ? null : issuer(v) || v,
    true,
  );
  if (!get("previous_insurer") && !f.previous_insurer.conflicts)
    find(
      "previous_insurer",
      /previous insurer\s*\nPrevious Policy No[\s\S]{0,180}?\n([^\n]+ General Insurance Limited)/,
      brand,
    );
  find(
    "business",
    /business(?: type)?[ :|-]+(new|renewal|rollover)\b/,
    title,
    true,
  );
  find(
    "cover",
    /\b((?:private car |auto secure - )?(?:liability only|stand[ -]?alone (?:tp|third party)|SATP|comprehensive|package|SAOD|stand[ -]?alone own damage)) policy(?! wording)/,
    cover,
    true,
  );
  if (!f.cover.conflicts)
    find(
      "cover",
      /policy type[ :|-]+(SATP|SAOD|Package|Comprehensive|Liability Only)/,
      cover,
      true,
    );
  find(
    "rto",
    /\b(?:registration (?:no|number)|regn\.? no|rto(?: code)?)[. :|_-]*([a-z]{2}[ -]?\d+(?:[ -]?[a-z](?:[ -]?[a-z]){0,2}[ -]?\d+)?)(?![a-z0-9-])/,
    registration,
    true,
  );
  docs.forEach((doc, i) => {
    for (const match of doc.matchAll(
      /^RTO: *([a-z]{2}[ -]?\d[\w-]*(?: +[a-z]{1,3} +\d+)?)/gim,
    )) {
      if (!registration(match[1]))
        f.rto = {
          value: null,
          page: i + 1,
          state: "invalid",
          rawValue: match[1],
          issue: "Malformed registration number",
        };
    }
  });
  find(
    "cc",
    /\b(?:cubic capacity(?: watts)?|c{2,4}(?:\/(?:hp|kw))?|engine capacity)[ :|_]*([+-]?\d{3,5})\b/,
    Number,
    true,
  );
  // A year-shaped number beside a heading needs a delimiter or explicit units.
  if (
    f.cc.value != null &&
    /^(19|20)\d\d$/.test(String(f.cc.value)) &&
    !docs.some((doc) =>
      new RegExp(
        "\\b(?:cc|cubic capacity|engine capacity)(?:[ :=|]*" +
          f.cc.value +
          " *(?:cc|cm3|cm\u00b3)|[ :=|]*[:=] *" +
          f.cc.value +
          "\\b)",
        "i",
      ).test(doc),
    )
  ) {
    f.cc = {
      value: null,
      page: f.cc.page,
      state: "suspicious",
      rawValue: String(f.cc.value),
      issue: "Year-like capacity without a delimiter or unit",
    };
  }
  find(
    "year",
    /(?:year of (?:manufacture|mfg)|mfg\.? (?:month & )?year|manufacture year)[. :|-]*(?:[A-Z]{3}-)?((?:19|20)\d\d)/,
    Number,
    true,
  );
  find("registration_year", /year of regn\.? *(20\d\d)/, Number);
  find("age", /vehicle age[ :|]+([+-]?\d{1,2})\b/, Number, true);
  if (!f.age.conflicts)
    find(
      "age",
      /vehicle age[ :|]+\d{1,2}(?: years?)? *(?:and|or|\/|,) *(\d{1,2})\b/,
      Number,
      true,
    );
  find(
    "start_year",
    /^(?:policy start year|policy start date): *((?:19|20)\d\d)\b/,
    Number,
    true,
  );
  find(
    "start_year",
    /(?:(?<!\d )from|policy start date|effective date)[ :|-]+(?:[0-9:]+ Hrs on )?\d{1,2}[ /-](?:[A-Za-z]{3}|\d{1,2})[, /-]+(20\d\d)/,
    Number,
    true,
  );
  find(
    "make",
    /(?<!Let.s )\bMake(?: of vehicle| *\/ *Model(?: & Variant)? *\/?)?[ |]+(?!(?:any|changes|of|a|the|your|sure)\b)([a-z]+)\b(?! *\/ *model)/,
    upper,
    true,
  );
  if (!f.make.conflicts)
    find(
      "make",
      /^Make: *([a-z][a-z0-9 .&()-]{0,65}?)(?= +(?:Model|Policy No|Proposal No|Fuel|CC|Year)\b|[|,;\n]|$)/,
      upper,
      true,
    );
  find(
    "model",
    /\bModel(?:\/Vehicle Variant \(Sub-Type\)| & Variant +\w+| *\/ +\w+ *\/)?[ :|]+([A-Z0-9][^\n|]*?)(?= +(?:Period of|Date of|CC\/|\/ Mfg|Fuel|Year|Registration)|[|\n]|$)/,
    upper,
    true,
  );
  find(
    "fuel",
    /(?<!bi )\b(?:fuel(?: type)?|propulsion|power source)[ :|-]+(gasoline|petrol|diesel|cng|lpg|hybrid|electric|ev)\b/,
    fuel,
    true,
  );
  find(
    "ncb",
    /\b(?:NCB|no claim bonus)[ :|_]*([+-]?\d{1,3}(?:\.\d+)?) *%/,
    Number,
    true,
  );
  if (!f.ncb.conflicts) find("ncb", /deduct (\d+) *% for NCB/, Number, true);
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
          "(?: *\\([^\\n)]{1,24}\\))?[ =:\u20b9|\u00a2ahdztx()Oo>.]*([+\\-\u2212]? *(?:(?:INR|Rs\\.?|\u20b9) *)?[\\d,]+(?:\\.\\d+)?)\\b(?![\\d.)])",
      ),
      amount,
      true,
    );
  }
  find(
    "addons",
    /add[ -]?on(?: cover\/s| covers?)(?: opted| selected)?[ :|-]*([^\f]{1,600}?)(?=\b(?:total )?(?:own damage|od) premium\b)/,
    (v) =>
      v
        .split("\n")
        .filter((s) =>
          /depreciation|expenses|protect|belongings|assistance|tyre|invoice|\b(?:rsa|rti|zd)\b/i.test(
            s,
          ),
        )
        .map((line) =>
          line
            .split(/\s+(?:\(?IRDA|IGST\b)/i)[0]
            .trim()
            .replace(/(\d),(?=\d)/g, "$1"),
        )
        .filter((line, i, all) => line && all.indexOf(line) === i)
        .join(", "),
  );
  return derive(validate(f));
}

export function derive(f: Facts) {
  const get = (k: string) => f[k]?.value;
  if (
    get("previous_insurer") &&
    get("insurer") &&
    !f.business.conflicts &&
    issuer(String(get("previous_insurer")))
  ) {
    const inferred = {
      value:
        get("insurer") === get("previous_insurer") ? "Renewal" : "Rollover",
      page: f.previous_insurer.page,
      basis: "Compare current and previous insurers",
    };
    if (!get("business")) f.business = inferred;
    else if (get("business") !== inferred.value)
      f.business = {
        value: null,
        page: null,
        conflicts: [f.business, inferred],
      };
  }
  if (!get("year") && !f.year.conflicts && get("registration_year"))
    f.year = {
      value: null,
      page: f.registration_year.page,
      basis:
        "Invalid or missing manufacture year. Registration year retained separately.",
    };
  reconcileAge(f);
  if (
    get("cover") === "SATP" &&
    !f.tp.conflicts &&
    f.tp.state !== "invalid" &&
    get("tp") == null &&
    get("net")
  )
    f.tp = { ...f.net, basis: "SATP net premium including ancillary covers" };
  if (!get("fuel") && !f.fuel.conflicts)
    for (const [make, model, cc, value, url] of vehicleSpecs) {
      if (
        get("make") === make &&
        String(get("model"))
          .replace(/[^A-Z0-9]+/g, " ")
          .trim() === model &&
        get("cc") === cc
      )
        f.fuel = {
          value,
          page: f.model.page,
          basis: "Inferred from model and cc • " + url,
        };
    }
  return validate(f);
}
