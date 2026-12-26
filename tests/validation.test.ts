import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "@/libs/engine/extract";
import { adjacent, tablePairs } from "@/libs/engine/layout";
import { analyseText } from "@/libs/engine";
import { missing } from "@/libs/engine/llm";
import mupdf from "mupdf";
import { PDFDocument } from "pdf-lib";

test("multi-word make stops at the next field and previous placeholder stays missing", () => {
  const f = parse([
    "Manufacturer: MARUTI SUZUKI Model: SWIFT VXI 1.2\nPrior Insurer: N/A\nInsurance Company: HDFC ERGO",
  ]);
  assert.equal(f.make.value, "MARUTI SUZUKI");
  assert.equal(f.model.value, "SWIFT VXI 1.2");
  assert.equal(f.previous_insurer.value, null);
  assert.equal(f.insurer.value, "HDFC ERGO");
  assert.equal(f.business.value, null);
});
test("amount validation never turns a negative into a positive", () => {
  for (const raw of ["-8053", "-₹8,053", "INR -8,053.50", "−8053", "- 8053"]) {
    const od = parse(["OD Premium: " + raw]).od;
    assert.equal(od.value, null, raw);
    assert.equal(od.state, "invalid", raw);
    assert.ok(od.rawValue?.startsWith("-"));
    assert.equal(od.page, 1);
  }
  assert.equal(parse(["OD Premium: ₹1,23,456.50"]).od.value, 123456.5);
});
test("registration uses the full token", () => {
  for (const [raw, expected] of [
    ["HR-123", null],
    ["MH12345", null],
    ["HR-26-AB-1234", "HR26"],
    ["DL-2", "DL02"],
    ["MH12AB1234", "MH12"],
    ["HR 26 AB 1234", "HR26"],
    ["DL 9C AB 2893", "DL09"],
  ] as const)
    assert.equal(parse(["Vehicle No: " + raw]).rto.value, expected, raw);
});
test("NCB validates explicit zero and unusual values", () => {
  for (const n of [0, 20, 25, 35, 45, 50])
    assert.equal(parse(["Claim-free Discount: " + n + "%"]).ncb.value, n);
  const f = parse(["NCB: 90%\nPropulsion: Gasoline"]);
  assert.equal(f.ncb.state, "suspicious");
  assert.equal(f.ncb.value, null);
  assert.ok(missing(f).includes("ncb"));
  assert.equal(f.fuel.value, "Petrol");
});
test("both direct conflicts and inconsistent age are detected", () => {
  for (const text of [
    "Vehicle Age: 3 and 5",
    "Vehicle Age: 3\nAge of Vehicle: 5",
    "Manufacture: 2023, Start: 2026, Age: 10",
  ]) {
    const { age } = parse([text]);
    assert.equal(age.state, "conflicting", text);
    assert.equal(age.value, null);
  }
  assert.equal(parse(["Manufacture: 2023, Start: 2026, Age: 2"]).age.value, 2);
});
test("a nearby year is not displacement without context", async () => {
  assert.deepEqual(adjacent("Cubic Capacity\n2026"), []);
  assert.equal(parse(["Cubic Capacity\n2026"]).cc.value, null);
  assert.equal(parse(["Cubic Capacity 2026"]).cc.value, null);
  assert.equal(parse(["Cubic Capacity: 2026 cc"]).cc.value, 2026);
  const pdf = await PDFDocument.create(),
    page = pdf.addPage();
  page.drawText("Cubic Capacity", { x: 40, y: 650, size: 11 });
  page.drawText("Manufacture Year", { x: 190, y: 650, size: 11 });
  page.drawText("2026", { x: 190, y: 635, size: 11 });
  const doc = mupdf.Document.openDocument(await pdf.save(), "application/pdf");
  const p = doc.loadPage(0),
    st = p.toStructuredText("");
  try {
    const pairs = tablePairs(st);
    assert.deepEqual(pairs, ["Manufacture Year: 2026"]);
  } finally {
    st.destroy();
    p.destroy();
    doc.destroy();
  }
});
test("fuel lookup rejects a variant suffix", () => {
  const text = "Make: MAHINDRA\nCC: 1493\nModel: BOLERO NEO-N10 (R)";
  assert.equal(parse([text]).fuel.value, "Diesel");
  assert.equal(parse([text + " PLUS"]).fuel.value, null);
  assert.equal(parse([text + "\nFuel: Petrol"]).fuel.value, "Petrol");
});
test("only a disputed field used by the rule blocks rating", async () => {
  const base =
    "Insurer: Go Digit\nPolicy Type: SATP\nCC: 950\nRTO: UP78\nFuel: Petrol";
  const r = await analyseText([base + "\nNCB: 20%\nNCB: 25%"]);
  assert.equal(r.facts.ncb.state, "conflicting");
  assert.equal(r.tp.rate_percent, 15);
  assert.equal((await analyseText([base + "\nCC: 1250"])).status, "ambiguous");
});
