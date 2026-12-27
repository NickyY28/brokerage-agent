import { redisConnection } from "@/libs/core/redis";
import { configuration } from "@/libs/engine/llm";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { Worker } from "bullmq";
import { db, queueConnection, name, enqueue, queue } from "@/libs/core/server";
import { schema, type Report } from "@/libs/core/report";

function analyse(pdf: Uint8Array, progress: (stage: string) => void) {
  return new Promise<Report | null>((resolve, reject) => {
    const args =
      process.env.NODE_ENV === "development"
        ? ["--import", "tsx", "apps/worker/engine.ts"]
        : ["dist/engine.mjs"];
    const child = spawn(process.execPath, args, {
      stdio: ["pipe", "pipe", "pipe", "ipc"],
      timeout: 240000,
      killSignal: "SIGKILL",
    });
    child.on("message", (stage) => {
      if (typeof stage === "string") progress(stage);
    });
    let output = "";
    child.stdout!.setEncoding("utf8").on("data", (part) => (output += part));
    child.stderr!.resume();
    child.stdin!.on("error", () => {});
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 2) return resolve(null);
      if (code !== 0) return reject(new Error("Engine unavailable"));
      try {
        resolve(schema.parse(JSON.parse(output)));
      } catch (error) {
        reject(error);
      }
    });
    child.stdin!.end(pdf);
  });
}

configuration();
const connection = redisConnection(process.env.REDIS_URL!, "worker");
const worker = new Worker<{ id: string }>(
  name,
  async (job) => {
    const where = { id: job.data.id, status: "queued" };
    const run = await db.run.findFirst({ where });
    if (!run) return;
    try {
      await job.updateProgress("Opening PDF");
      const result = await analyse(
        run.policy,
        (stage) =>
          void job
            .updateProgress(stage)
            .catch(() => console.error("Could not update progress")),
      );
      if (!result) {
        await db.run.updateMany({ where, data: { status: "invalid" } });
        return;
      }
      const insurer = result.facts.insurer.value;
      const report = JSON.stringify({
        ...result,
        policy: run.filename,
        sha256: createHash("sha256").update(run.policy).digest("hex"),
      });
      await db.run.updateMany({
        where,
        data: {
          report,
          status: result.status,
          insurer: typeof insurer === "string" ? insurer : null,
        },
      });
    } catch (error) {
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1))
        await db.run.updateMany({ where, data: { status: "failed" } });
      throw error;
    }
  },
  { connection, concurrency: 1 },
);
worker.on("error", (error) => console.error(error.message));
async function recover() {
  const pending = await db.run.findMany({
    where: { status: "queued" },
    select: { id: true },
  });
  for (const { id } of pending) {
    try {
      await enqueue(id);
    } catch (error) {
      console.error(
        "Redis recovery failed for",
        id,
        error instanceof Error ? error.message : error,
      );
      return;
    }
  }
}
const sync = () =>
  recover().catch((error: unknown) => {
    const code =
      (error as { code?: string; errorCode?: string }).errorCode ??
      (error as { code?: string }).code;
    const hint =
      code === "P2021"
        ? "Missing runs table. Run pnpm db."
        : code === "P1000"
          ? "Check PostgreSQL credentials."
          : "Check DATABASE_URL and the PostgreSQL container.";
    console.error(
      "PostgreSQL recovery failed",
      code ?? "",
      hint,
      "Retrying in 30 seconds.",
    );
  });
const timer = setInterval(sync, 30000);
sync();
process.on("SIGTERM", async () => {
  clearInterval(timer);
  await worker.close();
  await queue.close();
  if ("disconnect" in connection) connection.disconnect();
  if ("disconnect" in queueConnection) queueConnection.disconnect();
  await db.$disconnect();
});
