import { analyse } from "@/libs/engine";
import { InvalidPdf } from "@/libs/engine/pdf";
const parts: Buffer[] = [];
for await (const part of process.stdin) parts.push(part);
try {
  process.stdout.write(
    JSON.stringify(
      await analyse(Buffer.concat(parts), undefined, (stage) =>
        process.send?.(stage),
      ),
    ),
  );
} catch (error) {
  process.exitCode = error instanceof InvalidPdf ? 2 : 1;
}
