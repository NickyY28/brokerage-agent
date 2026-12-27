import type { Report } from "@/libs/core/report";
import { headingKey } from "./field-aliases";

type Facts = Report["facts"];
export const placeholder = (s: string) =>
  /^(?:n\/?a|not (?:applicable|available|provided)|missing|unknown|null|none|[-\u2013\u2014]+)$/i.test(
    s.trim(),
  );
export function registration(token: string) {
  const m =
    /^([a-z]{2})[ -]?(\d{1,2})(?:[ -]?[a-z](?:[ -]?[a-z]){0,2}[ -]?\d{4})?$/i.exec(
      token.trim(),
    );
  return m && Number(m[2]) > 0
    ? m[1].toUpperCase() + m[2].padStart(2, "0")
    : null;
}
export const supportedBonus = (v: number) =>
  [0, 20, 25, 35, 45, 50].includes(v);
export function amount(raw: string) {
  const cleaned = raw
    .replace(/\u2212/g, "-")
    .replace(/(?:\u20b9|INR|Rs\.?)/gi, "")
    .replace(/[ \t]/g, "");
  return /^[+-]?(?:\d+|\d{1,3}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(
    cleaned,
  )
    ? Number(cleaned.replaceAll(",", ""))
    : null;
}
export function pairable(label: string, value: string) {
  const key = headingKey(label);
  if (!key || placeholder(value)) return false;
  switch (key) {
    case "cc":
      return (
        /^\d{3,5}(?: *(?:cc|cm3|cm\u00b3))?$/i.test(value) &&
        !/^(19|20)\d\d$/.test(value)
      );
    case "rto":
      return (
        registration(value.replace(/ +\/ +[a-z][a-z .()-]*$/i, "")) !== null
      );
    case "cover":
      return /^(?:comprehensive|package|liability only|saod|satp|stand[ -]?alone (?:tp|od|third party|own damage))\b/i.test(
        value,
      );
    case "ncb":
      return /^[+-]?\d{1,3} *%$/.test(value);
    case "age":
      return /^\d{1,2}(?: *years?)?$/i.test(value);
    case "year":
    case "start_year":
      return /^(19|20)\d{2}$/.test(value);
    case "od":
    case "tp":
    case "net":
    case "gross":
      return amount(value) != null;
    case "fuel":
      return /^(petrol|diesel|gasoline|hybrid|lpg|cng|electric|ev)$/i.test(
        value,
      );
    default:
      return /[a-z]/i.test(value);
  }
}

export function validate(f: Facts) {
  for (const [key, fact] of Object.entries(f)) {
    if (fact.conflicts) {
      fact.state = "conflicting";
      fact.issue ??= "Conflicting observations";
      fact.value = null;
      continue;
    }
    if (fact.value == null) {
      fact.state ??= "missing";
      continue;
    }
    const v = Number(fact.value);
    if (key === "ncb" && !supportedBonus(v)) {
      fact.state = v < 0 || v > 100 ? "invalid" : "suspicious";
      fact.issue = "Outside standard private-car NCB schedule";
      fact.basis = "https://www.hdfcergo.com/car-insurance/no-claim-bonus";
    } else if (
      ["od", "tp", "net", "gross", "basic_tp", "age", "cc"].includes(key) &&
      (!Number.isFinite(v) || v < 0 || (key === "cc" && v === 0))
    ) {
      fact.state = "invalid";
      fact.issue = "Invalid " + key + " amount or measurement";
    } else if (
      key === "rto" &&
      registration(String(fact.value)) !== fact.value
    ) {
      fact.state = "invalid";
      fact.issue = "Invalid registration";
    } else {
      fact.state =
        fact.basis && !fact.basis.startsWith("LLM") ? "inferred" : "verified";
      continue;
    }
    fact.rawValue ??= String(fact.value) + (key === "ncb" ? "%" : "");
    fact.value = null;
  }
  return f;
}

export function reconcileAge(f: Facts) {
  const start = f.start_year.value,
    year = f.year.value;
  if (!start || !year || f.age.conflicts || f.age.state === "invalid") return;
  const delta = Number(start) - Number(year);
  const inferred = {
    value: delta,
    page: f.year.page,
    basis:
      "Calendar age from policy start p. " +
      f.start_year.page +
      " and manufacture p. " +
      f.year.page,
  };
  if (
    delta < 0 ||
    (f.age.value != null && ![delta, delta - 1].includes(Number(f.age.value)))
  ) {
    f.age = {
      value: null,
      page: null,
      conflicts: [f.age, inferred],
      issue: "Vehicle age disagrees with policy and manufacture years",
    };
  } else if (f.age.value == null) f.age = inferred;
}
