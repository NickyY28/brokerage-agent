import { createServer } from "node:http";
import express from "express";
import { initTRPC, TRPCError } from "@trpc/server";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, basename } from "node:path";
import { z } from "zod";
import { db, enqueue, summary, runStage } from "@/libs/core/server";
import { schema } from "@/libs/core/report";

const production = process.env.NODE_ENV === "production";
const samples = new Map(
  readdirSync("results")
    .filter((f) => f.endsWith(".json"))
    .map((f) => [
      basename(f, ".json"),
      schema.parse(JSON.parse(readFileSync("results/" + f, "utf8"))),
    ]),
);
const t = initTRPC.create();
const id = z.string().regex(/^[a-zA-Z0-9-]{1,120}$/);
const router = t.router({
  history: t.procedure.query(async () => ({
    hybrid:
      process.env.LLM_ENABLED === "1" ||
      Boolean(
        process.env.LLM_BASE_URL &&
        process.env.LLM_MODEL &&
        process.env.LLM_API_KEY,
      ),
    runs: await db.run.findMany({
      select: summary,
      orderBy: { created: "desc" },
    }),
    samples: [...samples].map(([id, r]) => ({
      id,
      insurer: r.facts.insurer.value,
      cover: r.facts.cover.value,
      rto: r.facts.rto.value,
      status: r.status,
    })),
  })),
  run: t.procedure.input(id).query(async ({ input }) => {
    const sample = samples.get(input);
    if (sample)
      return {
        stage: null,
        status: sample.status,
        report: sample,
        filename: sample.policy,
      };
    const row = await db.run.findUnique({
      where: { id: input },
      select: { ...summary, report: true },
    });
    if (!row) throw new TRPCError({ code: "NOT_FOUND" });
    return {
      stage: row.status === "queued" ? await runStage(row.id) : null,
      status: row.status,
      filename: row.filename,
      report: row.report ? schema.parse(JSON.parse(row.report)) : null,
    };
  }),
});
export type Router = typeof router;
const app = express();
app.disable("x-powered-by");
app.get("/health", (_, res) => res.send("ok"));
app.use((req, res, next) => {
  res.set({
    "Cache-Control": "private,no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
  });
  if (req.get("sec-fetch-site") === "cross-site" && req.method !== "GET") {
    res.sendStatus(403);
    return;
  }
  next();
});
app.use("/trpc", createExpressMiddleware({ router }));
app.post(
  "/runs",
  express.raw({ type: "application/pdf", limit: "25mb", inflate: false }),
  async (req, res) => {
    const policy = req.body;
    if (
      !Buffer.isBuffer(policy) ||
      policy.subarray(0, 5).toString() !== "%PDF-"
    ) {
      res.sendStatus(400);
      return;
    }
    const filename = basename(String(req.query.filename || "policy.pdf")).slice(
      0,
      180,
    );
    const { id } = await db.run.create({
      data: {
        policy: new Uint8Array(policy),
        filename,
        created: new Date().toISOString(),
        status: "queued",
        report: "",
      },
      select: { id: true },
    });
    await enqueue(id).catch((error) =>
      console.error("Redis enqueue failed for", id, error.message),
    );
    res.status(202).json({ id });
  },
);
app.get("/runs/:id/pdf", async (req, res) => {
  const preview = req.query.view === "1";
  if (preview) res.type("application/pdf").set("Content-Disposition", "inline");
  const sample = samples.get(req.params.id);
  if (sample?.policy) {
    const path = resolve("sample-policies", basename(sample.policy));
    if (preview) res.sendFile(path);
    else res.download(path);
    return;
  }
  const row = await db.run.findUnique({
    where: { id: req.params.id },
    select: { policy: true },
  });
  if (!row) {
    res.sendStatus(404);
    return;
  }
  if (!preview) res.attachment("policy.pdf");
  res.send(Buffer.from(row.policy));
});
app.get("/grid/:id", (req, res) => {
  const path = samples.get(req.params.id)?.grid;
  if (!path) {
    res.sendStatus(404);
    return;
  }
  if (req.query.view === "1" && path.endsWith(".pdf"))
    res.sendFile(resolve(path));
  else res.download(resolve(path));
});
// Only bundled workbooks are eligible. Never accept a filesystem path from the client.
const workbooks = new Map<string, Promise<import("exceljs").Workbook>>();
app.get("/grid/:id/cells", async (req, res) => {
  const path = samples.get(req.params.id)?.grid;
  const { sheet, range } = req.query;
  if (
    !path?.endsWith(".xlsx") ||
    typeof sheet !== "string" ||
    typeof range !== "string" ||
    !/^[A-Z]{1,2}[1-9]\d{0,4}(:[A-Z]{1,2}[1-9]\d{0,4})?$/.test(range)
  ) {
    res.sendStatus(400);
    return;
  }
  if (!workbooks.has(path)) {
    workbooks.set(
      path,
      import("exceljs")
        .then(({ default: Excel }) =>
          new Excel.Workbook().xlsx.readFile(resolve(path)),
        )
        .catch((error) => {
          workbooks.delete(path);
          throw error;
        }),
    );
  }
  const tab = (await workbooks.get(path)!).getWorksheet(sheet);
  if (!tab) {
    res.sendStatus(404);
    return;
  }
  const bounds = range.split(":").map((address) => {
    const letters = address.match(/^[A-Z]+/)![0];
    return {
      col: [...letters].reduce((n, c) => 26 * n + c.charCodeAt(0) - 64, 0),
      row: Number(address.slice(letters.length)),
    };
  });
  const [a, b = a] = bounds;
  if (
    a.row > b.row ||
    a.col > b.col ||
    b.row > tab.rowCount ||
    b.col > tab.columnCount ||
    (b.row - a.row + 1) * (b.col - a.col + 1) > 64
  ) {
    res.sendStatus(422);
    return;
  }
  const cells = [];
  for (let i = a.row; i <= b.row; i++)
    for (let j = a.col; j <= b.col; j++) {
      const cell = tab.getCell(i, j);
      cells.push({ address: cell.address, value: cell.text });
    }
  res.json(cells);
});
const server = createServer(app);
if (process.env.NODE_ENV === "development") {
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    root: "apps/web",
    configLoader: "runner",
    server: {
      middlewareMode: true,
      hmr: { server },
      fs: { allow: [resolve("apps/web"), resolve("node_modules")] },
    },
  });
  app.use(vite.middlewares);
} else {
  app.use(express.static("dist/web"));
  app.get("/runs/:id", (_, res) =>
    res.sendFile(resolve("dist/web/index.html")),
  );
}
app.use(((err, req, res, next) => {
  res.sendStatus(err.status === 413 ? 413 : 500);
}) as express.ErrorRequestHandler);
const port = Number(process.env.PORT || 8080);
server.listen(port, production ? "0.0.0.0" : "127.0.0.1", () =>
  console.log("Broker Agent http://127.0.0.1:" + port),
);
