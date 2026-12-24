import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { schema } from "@/libs/core/report";
for (const filename of readdirSync("results").filter((f) =>
  f.endsWith(".json"),
)) {
  test(filename, () => {
    const report = schema.parse(
      JSON.parse(readFileSync("results/" + filename, "utf8")),
    );
    assert.ok(report.trace.length);
    if (!report.od.applicable) assert.equal(report.od.rate_percent, null);
    assert.equal(
      report.status === "resolved",
      [report.od, report.tp].some((r) => r.rate_percent !== null),
    );
  });
}
