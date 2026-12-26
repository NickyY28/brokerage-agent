import { z } from "zod";

const rate = z.object({
  applicable: z.boolean().nullable(),
  rate_percent: z.number().nullable(),
});

const fact = z
  .object({
    value: z.union([z.string(), z.number(), z.null()]),
    page: z.number().nullable(),
    basis: z.string().optional(),
    state: z
      .enum([
        "verified",
        "missing",
        "inferred",
        "invalid",
        "suspicious",
        "conflicting",
      ])
      .optional(),
    rawValue: z.string().optional(),
    issue: z.string().optional(),
    conflicts: z
      .array(
        z
          .object({
            value: z.union([z.number(), z.string(), z.null()]),
            page: z.number().nullable(),
            basis: z.string().optional(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();

export const schema = z.object({
  facts: z.record(fact),
  od: rate,
  tp: rate,
  status: z.enum(["resolved", "unsupported", "ambiguous"]),
  reason: z.string(),
  confidence: z.string(),
  grid: z.string().nullable(),
  trace: z.array(z.object({ step: z.string(), source: z.string() })),
  policy: z.string().optional(),
  sha256: z.string().optional(),
});

export type Report = z.infer<typeof schema>;
