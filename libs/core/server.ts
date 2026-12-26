import { existsSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { Queue } from "bullmq";

if (process.env.NODE_ENV === "development") process.loadEnvFile(".env");
if (process.env.NODE_ENV === "production" && existsSync(".env.production"))
  process.loadEnvFile(".env.production");

if (!process.env.DATABASE_URL || !process.env.REDIS_URL)
  throw Error("DATABASE_URL and REDIS_URL are required");

const db = new PrismaClient();
const url = new URL(process.env.REDIS_URL);

const connection = {
  host: url.hostname,
  port: Number(url.port || 6379),
  username: decodeURIComponent(url.username) || undefined,
  password: decodeURIComponent(url.password) || undefined,
  tls: url.protocol === "rediss:" ? {} : undefined,
  db: Number(url.pathname.slice(1) || 0),
};

const name = "{broker-agent}";

const queue = new Queue(name, {
  connection: {
    ...connection,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  },
});

async function runStage(id: string) {
  try {
    const job = await queue.getJob(id);
    const state = await job?.getState();
    if (state === "active")
      return typeof job?.progress === "string" ? job.progress : "Opening PDF";
    if (state === "delayed") return "Retrying analysis shortly";
    if (!job) return "Waiting for queue recovery";
    if (!(await queue.getWorkersCount()))
      return "Worker offline. Waiting for restart";
    return "Waiting for an available worker";
  } catch {
    return "Queue unavailable. Waiting to reconnect";
  }
}

async function enqueue(id: string) {
  await queue.add(
    "analyse",
    { id },
    {
      jobId: id,
      attempts: 3,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: true,
      removeOnFail: true,
    }
  );
}

const summary = {
  id: true,
  created: true,
  filename: true,
  status: true,
  insurer: true,
} as const;

export { runStage, db, connection, name, enqueue, summary, queue };
