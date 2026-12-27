import { createServer } from "node:http";
import { Queue } from "bullmq";
import { name, redisConnection } from "@/libs/core/redis";
import { chromium } from "playwright";
import { PDFDocument } from "pdf-lib";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";

const project = "broker-agent-test-" + randomBytes(6).toString("hex");
const port = Number(process.env.TEST_API_PORT ?? 18140);
const base = "http://127.0.0.1:" + port;
// Docker reassigns a random host port on restart. Reserve one for this test.
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const address = probe.address();
assert.ok(address && typeof address !== "string");
await new Promise<void>((resolve) => probe.close(() => resolve()));
Object.assign(process.env, {
  PG_HOST_PORT: "0",
  REDIS_HOST_PORT: String(address.port),
  PORT: String(port),
});
function testUrl(source: string | undefined, service: string, target: string) {
  if (!source) throw Error("Missing URL for " + service);
  const url = new URL(source);
  const binding = execFileSync(
    "docker",
    ["compose", "-p", project, "port", service, target],
    { encoding: "utf8" },
  ).trim();
  if (!/^127\.0\.0\.1:\d+$/.test(binding))
    throw Error("Unexpected test port for " + service);
  url.host = binding;
  return url.href;
}
for (const k of ["NODE_ENV", "LLM_BASE_URL", "LLM_MODEL", "LLM_API_KEY"])
  delete process.env[k];
const services: ChildProcess[] = [];
const compose = (...args: string[]) =>
  execFileSync("docker", ["compose", "-p", project, ...args], {
    stdio: "inherit",
  });
function launch(role: string) {
  const child = spawn(process.execPath, ["dist/" + role + ".mjs"], {
    stdio: "inherit",
  });
  services.push(child);
  return child;
}
async function start() {
  const api = launch("api");
  for (let i = 0; i < 80; i++) {
    if (api.exitCode !== null) throw Error("API exited");
    if (
      await fetch(base + "/health")
        .then((r) => r.ok)
        .catch(() => false)
    )
      return api;
    await sleep(150);
  }
  throw Error("API startup timeout");
}
async function stop(p: ChildProcess) {
  if (p.exitCode !== null || p.signalCode) return;
  const exited = once(p, "exit");
  p.kill();
  await exited;
}
const browser = await chromium.launch({
  channel: process.env.TEST_BROWSER_CHANNEL,
});
const model = createServer(async (req, res) => {
  let body = "";
  for await (const part of req) body += part;
  await sleep(2000);
  const fields = body.includes("Propulsion uses Gasoline")
    ? [
        {
          field: "fuel",
          page: 1,
          value: "Gasoline",
          quote: "Propulsion uses Gasoline",
        },
      ]
    : [];
  res.setHeader("Content-Type", "application/json");
  res.end(
    JSON.stringify({
      choices: [
        { message: { role: "assistant", content: JSON.stringify({ fields }) } },
      ],
    }),
  );
});
try {
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  const address = model.address();
  assert.ok(address && typeof address !== "string");
  Object.assign(process.env, {
    LLM_MODEL: "mock",
    LLM_API_KEY: "local-test",
    LLM_ENABLED: "1",
    LLM_BASE_URL: "http://127.0.0.1:" + address.port + "/v1",
  });
  compose("up", "-d", "--wait");
  process.env.DATABASE_URL = testUrl(
    process.env.DATABASE_URL,
    "postgres",
    "5432",
  );
  process.env.REDIS_URL = testUrl(process.env.REDIS_URL, "redis", "6379");
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"],
    {
      stdio: "inherit",
    },
  );
  const api = await start();
  const doc = await PDFDocument.create();
  doc
    .addPage()
    .drawText(
      [
        "Go Digit General Insurance Ltd.",
        "Private Car Liability Only Policy",
        "Previous Insurer: Go Digit",
        "Registration No: UP-78-XX-9876",
        "Make: Honda",
        "Model: CITY",
        "Propulsion uses Gasoline",
        "Cubic Capacity: 950",
        "Year of Manufacture: 2018",
        "Net Premium: 3456",
      ].join("\n"),
      { x: 60, y: 720, size: 12 },
    );
  const data = Buffer.from(await doc.save());
  const page = await browser.newPage();
  await page.goto(base);
  await page.setInputFiles("input", {
    name: "unique.pdf",
    mimeType: "application/pdf",
    buffer: data,
  });
  await page.click("button");
  await page.waitForURL("**/runs/*");
  await page.waitForSelector(".progress .spinner");
  assert.match(await page.innerText(".progress"), /Worker offline|Waiting/);
  // Simulate a lost Redis job while keeping the saved upload in PostgreSQL.
  const connection = redisConnection(process.env.REDIS_URL, "queue");
  const queue = new Queue(name, { connection });
  try {
    const job = await queue.getJob(
      new URL(page.url()).pathname.split("/").pop()!,
    );
    assert.ok(job, "API must enqueue the upload in the shared queue");
    await job.remove();
    await page.getByText(/restore the missing queue job/).waitFor();
  } finally {
    await queue.close();
    if ("disconnect" in connection) connection.disconnect();
  }
  const worker = launch("worker");
  await page
    .getByText("Checking missing and flagged fields with the model")
    .waitFor({ timeout: 15000 });
  await page.waitForSelector(".metrics");
  assert.match(await page.innerText(".metrics"), /15%/);
  assert.match(await page.innerText("ol"), /LLM extraction/);
  assert.match(
    (await page.locator(".page-link").first().getAttribute("href")) ?? "",
    /view=1#page=1/,
  );
  await page.locator(".evidence summary").first().click();
  await page.locator(".evidence mark").first().waitFor();
  await page.close();
  await stop(api);
  await start();
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 840 },
  });
  await mobile.goto(base);
  await mobile.locator(".run").filter({ hasText: "unique.pdf" }).click();
  await mobile.waitForSelector(".metrics");
  await mobile.reload();
  assert.match(await mobile.innerText(".metrics"), /15%/);
  assert.deepEqual(
    await (await mobile.request.get(mobile.url() + "/pdf")).body(),
    data,
  );
  assert.ok(
    await mobile.evaluate(() => document.body.scrollWidth <= innerWidth),
  );
  // Lose Redis while the database is healthy, then recover on a new worker.
  await stop(worker);
  compose("stop", "redis");
  const ids = await Promise.all(
    Array.from({ length: 5 }, async (_, i) => {
      const upload = await fetch(base + "/runs?filename=batch-" + i + ".pdf", {
        method: "POST",
        headers: { "Content-Type": "application/pdf" },
        body: new Uint8Array(data),
        signal: AbortSignal.timeout(15000),
      });
      assert.equal(upload.status, 202);
      return (await upload.json()).id as string;
    }),
  );
  assert.equal(new Set(ids).size, 5);
  compose("up", "-d", "--wait", "redis");
  launch("worker");
  const pending = new Set(ids);
  for (let i = 0; i < 120 && pending.size; i++) {
    await sleep(1000);
    for (const id of pending) {
      const reply = await fetch(
        base + "/trpc/run?input=" + encodeURIComponent(JSON.stringify(id)),
      );
      const run = (await reply.json()).result.data;
      if (run.status === "queued") continue;
      assert.equal(run.report.tp.rate_percent, 15);
      pending.delete(id);
    }
  }
  assert.equal(pending.size, 0, "all five uploads must recover");
  assert.equal(
    (
      await mobile.request.post(base + "/runs", {
        data: "bad",
        headers: { "Content-Type": "application/pdf" },
      })
    ).status(),
    400,
  );
  console.log(
    "Upload, queue, restart, history, original PDF and mobile checks passed",
  );
} finally {
  model.close();
  await browser.close();
  for (const p of services.reverse()) await stop(p);
  compose("down", "-v");
}
