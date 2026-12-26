import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { parse, type Facts } from "@/libs/engine/extract";
import { resolve } from "@/libs/engine/rating";
import { configuration, type Config } from "@/libs/engine/llm";
import { analyseText } from "@/libs/engine";

function fixture(name: string): Facts {
  const file = readdirSync("results").find((f) => f.endsWith(name + ".json"))!;
  return JSON.parse(readFileSync("results/" + file, "utf8")).facts;
}
test("original documents resolve through the workbook and PDF tables", async () => {
  for (const [name, component, rate] of [
    ["go-digit", "tp", 29.5],
    ["hdfc-ergo", "od", 15],
    ["reliance", "od", 17.5],
    ["tata-aig", "tp", null],
  ] as const) {
    const r = await resolve(fixture(name));
    assert.equal(r[component].rate_percent, rate);
    assert.equal(r.status, rate ? "resolved" : "unsupported");
    if (component === "tp") assert.equal(r.od.applicable, false);
  }
});
test("slab boundaries and missing NCB", async () => {
  const f = fixture("hdfc-ergo");
  for (const [od, ncb, rate] of [
    [10000, 25, null],
    [14000, 0, 10],
    [56000, 25, 20],
    [300000, 25, 23],
    [6000, null, null],
  ]) {
    f.od.value = od;
    f.ncb.value = ncb;
    assert.equal((await resolve(f)).od.rate_percent, rate);
  }
});
test("declines and missing engine bands", async () => {
  const f = fixture("go-digit");
  f.cc.value = 1000;
  assert.equal((await resolve(f)).tp.rate_percent, null);
  f.rto.value = "CG05";
  assert.match((await resolve(f)).reason, /declined/);
});
test("footnotes and add-ons", async () => {
  const f = fixture("reliance");
  f.cc.value = 1000;
  assert.equal((await resolve(f)).od.rate_percent, 22.5);
  f.addons.value = "Nil Depreciation";
  assert.equal((await resolve(f)).status, "ambiguous");
});
test("conflicts and unknown insurers", async () => {
  assert.equal(
    (
      await resolve(
        parse([
          "Go Digit General Insurance\nLiability Only Policy\nCC: 950\nCC: 1400",
        ]),
      )
    ).status,
    "ambiguous",
  );
  assert.equal(
    (await resolve(parse(["Insurer: Example Insurance"]))).status,
    "unsupported",
  );
});
test("require credentials together and reject insecure remote HTTP", () => {
  assert.throws(() => configuration({ LLM_MODEL: "test" }));
  assert.throws(() =>
    configuration({
      LLM_MODEL: "test",
      LLM_BASE_URL: "http://example.com",
      LLM_API_KEY: "abc",
    }),
  );
  assert.equal(configuration({}), undefined);
});
test("SDK uses the configured route, model and key, and rejects fabricated evidence and rate overrides", async () => {
  let reply = "";
  const requests: {
    url: string | undefined;
    model: string;
    auth: string | undefined;
  }[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    requests.push({
      url: req.url,
      model: JSON.parse(body).model,
      auth: req.headers.authorization,
    });
    res.setHeader("content-type", "application/json");
    if (reply === "blocked") {
      res.writeHead(403);
      res.end(
        JSON.stringify({
          error: { message: "Your account is currently being verified." },
        }),
      );
      return;
    }
    res.end(
      JSON.stringify({
        choices: [{ message: { role: "assistant", content: reply } }],
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error();
    for (const prefix of ["/v1beta/openai", "/openai/v1"]) {
      const config: Config = configuration({
        LLM_BASE_URL: "http://127.0.0.1:" + address.port + prefix + "/",
        LLM_MODEL: "custom",
        LLM_API_KEY: "test-key",
      })!;
      const docs = [
        "Go Digit General Insurance\nPrivate Car Liability Only Policy\nRTO UP78\nCC: 950\nPropulsion uses Gasoline",
      ];
      const fuel = {
        field: "fuel",
        quote: "Propulsion uses Gasoline",
        value: "Gasoline",
        page: 1,
      };
      reply = JSON.stringify({
        fields: [
          fuel,
          { ...fuel, field: "rate_percent", value: "99" },
          { ...fuel, field: "cc", value: "1086" },
        ],
      });
      const r = await analyseText(docs, config);
      assert.equal(r.tp.rate_percent, 15);
      assert.equal(r.facts.cc.value, 950);
      assert.deepEqual(requests.at(-1), {
        url: prefix + "/chat/completions",
        auth: "Bearer test-key",
        model: "custom",
      });
      reply = JSON.stringify({
        fields: [
          { ...fuel, page: 2 },
          { ...fuel, quote: "Propulsion Diesel", value: "Diesel" },
        ],
      });
      assert.equal((await analyseText(docs, config)).status, "ambiguous");
      reply = JSON.stringify({
        fields: [
          { field: "od", page: 1, quote: "OD Premium: -8053", value: "8053" },
          { field: "ncb", page: 1, quote: "NCB: 90%", value: "90" },
          {
            field: "rto",
            page: 1,
            quote: "Registration No: HR-12",
            value: "HR-12",
          },
          {
            field: "cc",
            page: 1,
            quote: "Engine Capacity: 2026",
            value: "2026",
          },
        ],
      });
      const flagged = await analyseText(
        [
          "Insurer: HDFC ERGO\nPolicy Type: Comprehensive\nOD Premium: -8053\nNCB: 90%\nRegistration No: HR-123\nEngine Capacity: 2026",
        ],
        config,
      );
      assert.equal(flagged.status, "ambiguous");
      assert.equal(flagged.facts.od.value, null);
      assert.equal(flagged.facts.rto.value, null);
      assert.equal(flagged.facts.ncb.state, "suspicious");
      assert.equal(flagged.facts.cc.value, 2026);
      reply = "blocked";
      const fallback = await analyseText(
        [docs[0].replace("Propulsion uses Gasoline", "Fuel Type Petrol")],
        config,
      );
      assert.match(fallback.trace[0].step, /AWS account verification/);
      assert.equal(fallback.tp.rate_percent, 15);
      reply = "bad JSON";
      assert.equal((await analyseText(docs, config)).facts.fuel.value, null);
    }
  } finally {
    server.close();
  }
});
