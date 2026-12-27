import type { StructuredText } from "mupdf";

// Only pair isolated field headings with a nearby value, on the same page.
import { headingKey, fieldAliases } from "./field-aliases";
import { pairable } from "./validation";
const heading = { test: (s: string) => Boolean(headingKey(s)) };
function joined(label: string, value: string) {
  return fieldAliases[headingKey(label)!][0] + ": " + value;
}
const isValue = (s: string) =>
  s.length > 0 &&
  s.length <= 100 &&
  !heading.test(s) &&
  !/[:|@]|phone|mobile|address|chassis|policy no|insured name/i.test(s);

// Retain the previous-carrier label when a PDF puts its value on a separate line.
// Otherwise the detached company name can be mistaken for the issuing header.
export function contextualize(text: string) {
  return (
    text
      // Some schedules append a vehicle series before the city in the RTO column.
      // Do not truncate a partial plate in a standalone registration field.
      .replace(
        /^((?:Registration *\/ *RTO|RTO code)[ :\t]*\s*)([a-z]{2}-?\d{2})[a-z](?= +\/ +[a-z][a-z .()-]*$)/gim,
        "$1$2",
      )
      .replace(
        /previous insurance details:\s*name of (?:the )?insurer:/gi,
        "Previous Insurer:",
      )
      .replace(
        /^[ \t]*(?:previous|prior|last) insurer(?: name)?[ :|-]*\r?\n(?:[ \t]*\r?\n)*[ \t]*([^\r\n]+)/gim,
        (original, value: string) =>
          isValue(value.trim())
            ? "Previous Insurer: " + value.trim()
            : original,
      )
      // A bare issuer needs a nearby policy title, not just a matching brand.
      .replace(
        /^(Go Digit|HDFC ERGO|Tata AIG|Reliance|[a-z][a-z .&-]{2,60} Insurer)[ \t]*\r?\n\s*(?=Motor (?:vehicle |insurance |policy )|Private car policy)/gim,
        (all, name: string) =>
          /previous|prior|last insurer/i.test(name)
            ? all
            : "Insurer: " + name + "\n",
      )
      .replace(
        /^Make *\/ *Model[ :|\t]*(?:\r?\n\s*)?(Maruti Suzuki|Land Rover|Mercedes Benz|[a-z]+ Motors|Mahindra|Renault|Hyundai|Toyota|Honda|Tata|Kia|Maruti|Ford|Skoda|Volkswagen) +([a-z0-9][a-z0-9 .&()-]{0,64})$/gim,
        (_all, make: string, model: string) =>
          "Make: " + make + "\nModel: " + model,
      )
  );
}

export function adjacent(text: string) {
  const lines = text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  return lines.flatMap((line, i) =>
    heading.test(line) &&
    isValue(lines[i + 1] ?? "") &&
    !heading.test(lines[i - 1] ?? "") &&
    pairable(line, lines[i + 1])
      ? [joined(line, lines[i + 1])]
      : [],
  );
}

export function tablePairs(st: StructuredText) {
  type Cell = { x: number; y: number; h: number; text: string };
  const cells: Cell[] = [];
  let cell: Cell;
  st.walk({
    beginLine([x, y, , bottom]) {
      cell = { x, y, h: bottom - y, text: "" };
    },
    onChar(c) {
      cell.text += c;
    },
    endLine() {
      cell.text = cell.text.trim();
      if (cell.text) cells.push(cell);
    },
  });
  const pairs: string[] = [];
  cells.sort((a, b) => a.y - b.y || a.x - b.x);
  for (const label of cells.filter((c) => heading.test(c.text)).slice(0, 150)) {
    const nearby = cells.filter(
      (c) =>
        c !== label &&
        c.y >= label.y - label.h * 0.5 &&
        c.y <= label.y + label.h * 2.5,
    );
    const right = nearby
      .filter(
        (c) =>
          Math.abs(c.y - label.y) < label.h * 0.5 &&
          c.x > label.x &&
          c.x - label.x < 240,
      )
      .sort((a, b) => a.x - b.x)[0];
    const below = nearby.find(
      (c) => c.y > label.y + label.h * 0.5 && Math.abs(c.x - label.x) < label.h,
    );
    const value = right && !heading.test(right.text) ? right : below;
    if (!value || !isValue(value.text) || !pairable(label.text, value.text))
      continue;
    if (
      right === value &&
      below &&
      isValue(below.text) &&
      pairable(label.text, below.text) &&
      below.text !== value.text
    )
      continue;
    if (
      nearby.some(
        (c) =>
          c !== value &&
          heading.test(c.text) &&
          c.y <= value.y &&
          Math.abs(c.x - value.x) < label.h &&
          c.y > label.y,
      )
    )
      continue;
    pairs.push(joined(label.text, value.text));
  }
  return pairs;
}
