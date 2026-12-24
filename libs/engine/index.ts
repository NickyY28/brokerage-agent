import { pages } from "@/libs/engine/pdf";
import { parse } from "@/libs/engine/extract";
import { resolve } from "@/libs/engine/rating";
import { configuration, enrich, type Config } from "@/libs/engine/llm";
type Progress = (stage: string) => void;
function modelError(e: unknown) {
  const status = (e as { status?: number })?.status;
  if (
    status === 403 &&
    e instanceof Error &&
    /account is currently being verified/i.test(e.message)
  )
    return "Bedrock access denied (403). AWS account verification is pending.";
  if (status === 403 || status === 401)
    return (
      "Model access denied (" +
      status +
      "). Check credentials, model access and region."
    );
  if (status === 429) return "Model request rate limited (429).";
  if (status === 400 || status === 404)
    return (
      "Model request rejected (" + status + "). Check the model and endpoint."
    );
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
      progress?.("Checking missing fields with the model");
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
