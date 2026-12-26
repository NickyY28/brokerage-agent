import mupdf from "mupdf";
import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { createServer } from "node:http";
import { once } from "node:events";
import { analyseText } from "@/libs/engine";
import { pages } from "@/libs/engine/pdf";
import { parse } from "@/libs/engine/extract";

test("new PDF with a column table, split labels and Indian amounts", async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  page.drawText(
    "Issued by: Go Digit\nType of Policy\nLiability Only\nGross Premium: INR 1,23,456.50\nVehicle schedule and certificate of motor insurance",
    { x: 40, y: 770, size: 11, lineHeight: 15 },
  );
  // Emit by column, rather than in reading order.
  for (const [i, key, value] of [
    [0, "RTO Code", "UP78"],
    [1, "Engine displacement", "950"],
    [2, "Fuel", "Petrol"],
  ] as const) {
    const x = 40 + i * 165;
    page.drawText(key, { x, y: 620, size: 11 });
    page.drawText(value, { x, y: 605, size: 11 });
  }
  const docs = await pages(await pdf.save());
  const report = await analyseText(docs);
  assert.equal(report.facts.gross.value, 123456.5);
  assert.equal(report.facts.cc.page, 1);
  assert.equal(report.tp.rate_percent, 15, report.reason);
});

test("new PDF with separate label and value lines", async () => {
  const pdf = await PDFDocument.create();
  pdf
    .addPage()
    .drawText(
      "Issued by: HDFC ERGO\nPolicy Type\nComprehensive\nRegistration No\nMH12\nCC\n1197\nFuel Type\nDiesel\nNet OD Premium\nRs. 12,450.00",
      { x: 45, y: 780, size: 10, lineHeight: 15 },
    );
  const facts = parse(await pages(await pdf.save()));
  assert.deepEqual(
    ["insurer", "cover", "rto", "cc", "fuel", "od"].map((k) => facts[k].value),
    ["HDFC ERGO", "Package", "MH12", 1197, "Diesel", 12450],
  );
});

test("missing issuer, previous carrier and unknown grid are distinct", async () => {
  for (const text of [
    "",
    "Previous Insurer: Go Digit General Insurance",
    "Previous Insurer\nGo Digit General Insurance",
    "Insurer: unknown",
  ]) {
    const r = await analyseText([text]);
    assert.equal(r.status, "ambiguous", text);
    assert.equal(r.facts.insurer.value, null, text);
    assert.equal(r.grid, null);
  }
  const r = await analyseText([
    "Issued by: Sunrise General Insurance Company Limited",
  ]);
  assert.equal(r.status, "unsupported");
  assert.match(r.reason, /SUNRISE/);
  assert.equal(r.facts.insurer.page, 1);
});

test("direct and derived contradictions withhold decisions", async () => {
  for (const [key, text] of [
    ["business", "Business Type: New\nPrevious Insurer: Go Digit"],
    ["insurer", "Insurer: HDFC ERGO"],
    ["cover", "Private Car Comprehensive Policy"],
    ["tp", "TP Premium: 100\nTP Premium: 200\nNet Premium: 300"],
  ]) {
    const r = await analyseText([
      "Insurer: Go Digit\nPolicy Type: SATP\n" + text,
    ]);
    assert.equal(r.status, "ambiguous");
    assert.ok(r.facts[key].conflicts, key);
    assert.equal(r.tp.rate_percent, null);
  }
});

test("provider failures keep diagnostics without leaking request content", async () => {
  let status = 400;
  const server = createServer((req, res) => {
    req.resume();
    res.writeHead(status, {
      "Content-Type": "application/json",
      "x-amzn-requestid": "12345678-1234-1234-1234-123456789012",
      "x-should-retry": "false",
    });
    res.end(
      JSON.stringify({
        error: {
          message:
            status === 400 ? "Operation not allowed" : "private policy text",
          code: "validation_error",
        },
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    for (status of [400, 403, 429]) {
      const r = await analyseText(["Policy Type: Comprehensive"], {
        baseURL: "http://127.0.0.1:" + addr.port,
        model: "mock",
        apiKey: "mock-key",
      });
      assert.equal(r.status, "ambiguous");
      const note = r.trace[0].step;
      assert.match(note, new RegExp(String(status)));
      assert.doesNotMatch(note, /private policy text|mock-key/);
      if (status === 400)
        assert.match(note, /Operation not allowed.*validation_error.*12345678/);
    }
  } finally {
    server.close();
  }
});

test("mixed page reads image fields even with a substantial text layer", async () => {
  const raster = await PDFDocument.create();
  raster
    .addPage([450, 250])
    .drawText("Engine Capacity: 1598\nFuel Type: Diesel", {
      x: 42,
      y: 170,
      size: 20,
      lineHeight: 34,
    });
  const source = mupdf.Document.openDocument(
    await raster.save(),
    "application/pdf",
  );
  const scan = source.loadPage(0);
  const pix = scan.toPixmap(
    mupdf.Matrix.scale(2, 2),
    mupdf.ColorSpace.DeviceRGB,
    false,
  );
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([500, 600]);
  try {
    const image = await pdf.embedPng(pix.asPNG());
    page.drawImage(image, { x: 20, y: 90, width: 450, height: 250 });
  } finally {
    pix.destroy();
    scan.destroy();
    source.destroy();
  }
  page.drawText(
    "Insurer: HDFC ERGO\nPolicy Type: Comprehensive\nRegistration No: MH12\nPlease read the schedule of benefits together with the terms of your policy.",
    { x: 30, y: 540, size: 10, lineHeight: 15 },
  );
  const facts = parse(await pages(await pdf.save()));
  assert.equal(facts.cc.value, 1598);
  assert.equal(facts.fuel.value, "Diesel");
  assert.equal(facts.fuel.page, 1);
});

test("common motor policy aliases and numeric formatting", () => {
  const facts = parse([
    "Underwritten by: Tata AIG\nCover Type: Third Party Only\nReg. No: DL-2\nEngine Capacity (CC): 1200\nNo-Claim Bonus (NCB): 0%\nThird Party Premium: INR 4,650.00",
  ]);
  assert.deepEqual(
    ["insurer", "cover", "rto", "cc", "ncb", "tp"].map((k) => facts[k].value),
    ["Tata AIG", "SATP", "DL02", 1200, 0, 4650],
  );
});
