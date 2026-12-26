import { pages } from "@/libs/engine/pdf";
import { parse } from "@/libs/engine/extract";
import { resolve } from "@/libs/engine/rating";
import { configuration, enrich, type Config } from "@/libs/engine/llm";
type Progress = (stage: string) => void;
function modelError(e: unknown) {
  const status = (e as { status?: number })?.status;
  if (status) {
    // Never display raw provider messages, which can echo policy text or credentials.
    const err = e as {
      error?: { code?: string; message?: string };
      headers?: Headers;
      request_id?: string;
    };
    const id = err.headers?.get?.("x-amzn-requestid") ?? err.request_id;
    const reason =
      status === 403 &&
      /account is currently being verified/i.test(err.error?.message ?? "")
        ? "AWS account verification is pending"
        : err.error?.message === "Operation not allowed"
          ? "Operation not allowed"
          : status === 401 || status === 403
            ? "Access denied"
            : status === 429
              ? "Rate limited"
              : "Request rejected";
    const code = err.error?.code;
    return (
      [
        "Model HTTP " + status,
        reason,
        code && /^[a-z_]{2,45}$/.test(code) ? code : null,
        id && /^[\da-f-]{16,64}$/i.test(id) ? "Request ID " + id : null,
      ]
        .filter(Boolean)
        .join(" | ") + "."
    );
  }
  return "Model unavailable or invalid response.";
}
export async function analyseText(
  docs: string[],
  config?: Config,
  progress?: Progress,
) {
  progress?.("Extracting policy fields");
  const facts = parse(docs);
  let note = "Local OCR and extraction rules only";
  if (config) {
    try {
      progress?.("Checking missing and flagged fields with the model");
      const accepted = await enrich(facts, docs, config);
      note =
        accepted === undefined
          ? "Local extraction complete. No model request."
          : accepted.length
            ? "Page-verified model fields: " + accepted.join(", ")
            : "No model fields passed verification";
    } catch (error) {
      note = modelError(error) + " Used local evidence only.";
    }
  }
  progress?.("Checking rate tables and footnotes");
  const result = await resolve(facts);
  result.trace.unshift({
    step: note,
    source: config?.model ?? "Local extraction",
  });
  return result;
}
export async function analyse(
  pdf: Uint8Array,
  config = configuration(),
  progress?: Progress,
) {
  return analyseText(
    await pages(pdf, (page, total) =>
      progress?.("Reading page " + page + " of " + total),
    ),
    config,
    progress,
  );
}
