import { contract, rpc } from '@prisma/composer/service-rpc';
import { z } from 'zod';
export const evaluationRow = z.object({
    id: z.number(),
    execution_id: z.string().nullable(),
    task_id: z.string(),
    category: z.string(),
    prompt: z.string(),
    raw_output: z.string().nullable(),
    ground_truth: z.string().nullable(),
    latency_ms: z.number().nullable(),
    model_version: z.string(),
    prompt_tokens: z.number().nullable(),
    completion_tokens: z.number().nullable(),
    total_tokens: z.number().nullable(),
    calculated_cost_usd: z.union([z.string(), z.number()]).nullable(),
    parsed_metrics: z.json(),
    created_at: z.string().nullable(),
});
export const evaluationsOutput = z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), rows: z.array(evaluationRow) }),
    z.object({ ok: z.literal(false), error: z.literal('Internal Database Retrieval Failure') }),
]);
export const evaluationContract = contract({
    getEvaluations: rpc({
        input: z.object({ category: z.string().optional() }),
        output: evaluationsOutput,
    }),
});
