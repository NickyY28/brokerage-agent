import { test } from "node:test";
import assert from "node:assert/strict";
import { Cluster } from "ioredis";
import { name, redisConnection } from "@/libs/core/redis";

test("Docker Redis keeps its database and standalone connection", () => {
  const connection = redisConnection("redis://127.0.0.1:6379/2", "queue");
  assert.ok(!(connection instanceof Cluster));
  assert.equal(connection.db, 2);
  assert.equal(connection.maxRetriesPerRequest, 1);
});

test("Azure OSS Cluster uses database zero and a shared BullMQ hash tag", () => {
  assert.equal(name, "{broker-agent}");
  const endpoint = "rediss://example.centralindia.redis.azure.net:10000/1";
  for (const role of ["queue", "worker"] as const) {
    assert.throws(() => redisConnection(endpoint, role), /database 0/);
    const standalone = redisConnection(endpoint + "?cluster=false", role);
    assert.ok(!(standalone instanceof Cluster));
    assert.equal(
      standalone.tls?.servername,
      "example.centralindia.redis.azure.net",
    );
  }
});
