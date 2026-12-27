// First spelling is the canonical label consumed by the schedule parser.
export const fieldAliases = {
  previous_insurer: [
    "Previous Insurer",
    "Previous Insurer Name",
    "Prior Insurer",
    "Last Insurer",
    "Previous Insurance Company",
  ],
  insurer: [
    "Insurer",
    "Current Insurer",
    "Insurance Company",
    "Insurer Name",
    "Name of Insurer",
    "Name of the Insurer",
    "Issued by",
    "Underwritten by",
  ],
  make: ["Make", "Manufacturer", "Vehicle Make", "Brand"],
  model: [
    "Model",
    "Vehicle Model",
    "Model and Variant",
    "Model & Variant",
    "Variant",
  ],
  fuel: ["Fuel", "Fuel Type", "Propulsion", "Power Source"],
  rto: [
    "RTO",
    "RTO Code",
    "Registration Number",
    "Registration No",
    "Regn No",
    "Regn. No",
    "Vehicle Registration No",
    "Vehicle Registration Number",
    "Vehicle No",
    "Number Plate",
    "Registration Mark",
    "Registration / RTO",
  ],
  cc: [
    "CC",
    "Cubic Capacity",
    "Engine CC",
    "C.C.",
    "CC / KW",
    "Engine Capacity",
    "Engine Displacement",
    "Engine Size",
    "Engine Capacity (CC)",
    "Cubic Capacity (CC)",
  ],
  ncb: [
    "NCB",
    "No Claim Bonus",
    "No-Claim Bonus",
    "Claim-free Discount",
    "No Claim Bonus (NCB)",
  ],
  cover: [
    "Policy Type",
    "Type of Policy",
    "Coverage Type",
    "Cover Type",
    "Coverage",
  ],
  business: ["Business Type", "Business"],
  year: [
    "Manufacture Year",
    "Year of Manufacture",
    "MFG Year",
    "Mfg. Year",
    "Manufacture",
  ],
  start_year: ["Policy Start Year", "Start Year", "Start"],
  age: ["Vehicle Age", "Age of Vehicle", "Age"],
  od: [
    "OD Premium",
    "Own Damage Premium",
    "Net OD Premium",
    "Total OD Premium",
    "Net Own Damage Premium",
    "Total Own Damage Premium",
  ],
  tp: [
    "TP Premium",
    "Third Party Premium",
    "Third-Party Premium",
    "Liability Premium",
    "Total Liability Premium",
    "Net TP Premium",
    "Total TP Premium",
  ],
  net: ["Net Premium", "Total Package Premium", "Net Premium (before tax)"],
  gross: [
    "Gross Premium",
    "Total Premium",
    "Total Policy Premium",
    "Final Premium",
  ],
} as const;
export type Field = keyof typeof fieldAliases;
const lookup = new Map<string, Field>();
for (const key of Object.keys(fieldAliases) as Field[])
  for (const name of fieldAliases[key]) lookup.set(name.toLowerCase(), key);
const alternatives = [...lookup.keys()]
  .sort((a, b) => b.length - a.length)
  .map((s) => s.replace(/[.*+?^$()|[\]\\]/g, "\\$&"))
  .join("|");
const boundary = new RegExp(
  "(^|[ \\t,;|]+)(" + alternatives + ")[. \\t]*[:=][ \\t]*",
  "gi",
);
export function headingKey(label: string) {
  return lookup.get(
    label
      .toLowerCase()
      .replace(/[. :|-]+$/, "")
      .trim(),
  );
}
export function canonicalize(line: string) {
  // Do not rewrite "Basic OD Premium" as a total component.
  return line.replace(boundary, (all, space, label, offset) => {
    if (
      /(?:basic|previous|prior|last|date of|tax|irdai|gst)$/i.test(
        line.slice(0, offset),
      )
    )
      return all;
    return (offset ? "\n" : "") + fieldAliases[headingKey(label)!][0] + ": ";
  });
}
export function hasLabel(key: string, line: string) {
  return (fieldAliases[key as Field] ?? []).some((alias) =>
    line.toLowerCase().includes(alias.toLowerCase()),
  );
}
