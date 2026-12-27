import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { once } from "node:events";

const compose = (...args) =>
  execFileSync("docker", ["compose", "-p", "broker-roadmap-preview", ...args], {
    stdio: "inherit",
  });
mkdirSync(".local", { recursive: true });
const key = ".local/preview-db-key";
if (!existsSync(key))
  writeFileSync(key, randomBytes(24).toString("hex"), {
    flag: "wx",
    mode: 0o600,
  });
Object.assign(process.env, {
  NODE_ENV: "preview",
  PORT: "18145",
  PG_HOST_PORT: "35465",
  REDIS_HOST_PORT: "36389",
  DATABASE_URL:
    "postgresql://preview:" +
    readFileSync(key, "utf8") +
    "@127.0.0.1:35465/preview",
  REDIS_URL: "redis://127.0.0.1:36389",
});
for (const name of ["LLM_API_KEY", "LLM_BASE_URL", "LLM_MODEL", "LLM_ENABLED"])
  delete process.env[name];
const control = ".local/preview-state";
if (process.argv.includes("--stop")) {
  writeFileSync(control,"stop");
  await new Promise(resolve=>setTimeout(resolve,1000));
  compose("down");
} else {
  compose("up", "-d", "--wait");
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"],
    { stdio: "inherit" },
  );
  const children = ["api", "worker"].map((role) =>
    spawn(process.execPath, ["dist/" + role + ".mjs"], { stdio: "inherit" }),
  );
  const stop = () => children.forEach((p) => p.kill());
  writeFileSync(control,"running");
  const watcher=setInterval(()=>{
    if (!existsSync(control)||readFileSync(control,"utf8")==="stop") stop();
  },500);
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  try {
    const [code] = await Promise.race(children.map((p) => once(p, "exit")));
    process.exitCode = code ?? 0;
  } finally {
    clearInterval(watcher);
    stop();
  }
}
