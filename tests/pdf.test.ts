import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { pages } from "@/libs/engine/pdf";
import { analyseText } from "@/libs/engine";

for (const file of readdirSync("results")
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.replace(".json", ".pdf"))) {
  test("fresh OCR and grid lookup: " + file, async () => {
    const expected = JSON.parse(
      readFileSync("results/" + file.replace(".pdf", ".json"), "utf8"),
    );
    const report = await analyseText(
      await pages(readFileSync("sample-policies/" + file)),
    );
    assert.equal(report.status, expected.status, report.reason);
    for (const key of Object.keys(expected.facts)) {
      assert.equal(report.facts[key].value, expected.facts[key].value, key);
      if (report.facts[key].value != null) assert.ok(report.facts[key].page);
    }
    assert.deepEqual(report.od, expected.od);
    assert.deepEqual(report.tp, expected.tp);
  });
}
