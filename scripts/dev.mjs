import concurrently from "concurrently";

process.env.NODE_ENV = "development";
const { result } = concurrently(
  ["node --watch --import tsx apps/api/main.ts", "node --watch --import tsx apps/worker/main.ts"],
  { killOthersOn: ["failure", "success"] },
);
result.catch(() => {
  process.exitCode = 1;
});
