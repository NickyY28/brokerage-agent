import { Cluster } from "ioredis";

export const name = "{broker-agent}";

export function redisConnection(endpoint: string, role: "queue" | "worker") {
  const url = new URL(endpoint);
  const host = url.hostname;
  const port = Number(url.port || 6379);
  const db = Number(url.pathname.slice(1) || 0);
  const mode = url.searchParams.get("cluster");
  const clustered =
    mode === "true" || (mode === null && host.endsWith(".redis.azure.net"));
  const producer = role === "queue";
  const options = {
    username: decodeURIComponent(url.username) || undefined,
    password: decodeURIComponent(url.password) || undefined,
    tls: url.protocol === "rediss:" ? { servername: host } : undefined,
    maxRetriesPerRequest: producer ? 1 : null,
    enableOfflineQueue: !producer,
  };

  if (!clustered) return { ...options, host, port, db };
  if (db !== 0) throw Error("Redis Cluster requires database 0");

  return new Cluster([{ host, port }], {
    redisOptions: options,
    enableOfflineQueue: !producer,
  });
}
