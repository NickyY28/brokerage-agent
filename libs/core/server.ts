import { existsSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { name, redisConnection } from "@/libs/core/redis";
import { Cluster } from "ioredis";
import { Queue } from "bullmq";

if (process.env.NODE_ENV === "development") process.loadEnvFile(".env");
if (process.env.NODE_ENV === "production" && existsSync(".env.production"))
  process.loadEnvFile(".env.production");

if (!process.env.DATABASE_URL || !process.env.REDIS_URL)
  throw Error("DATABASE_URL and REDIS_URL are required");

const db = new PrismaClient();
const endpoint = process.env.REDIS_URL;
const producer = redisConnection(endpoint, "queue");
const queue = new Queue(name, { connection: producer });

function workerConnection() {
  return redisConnection(endpoint, "worker");
}

async function closeQueue(connection: ReturnType<typeof workerConnection>) {
  await queue.close();
  if (producer instanceof Cluster) producer.disconnect();
  if (connection instanceof Cluster) connection.disconnect();
}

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

export { runStage, db, workerConnection, name, enqueue, summary, closeQueue };
