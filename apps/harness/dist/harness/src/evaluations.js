import { evaluationRow } from './contract.js';
import { safeQuery } from './lib/dbPool.js';
import { logger } from './lib/logger.js';
export async function getEvaluations(category = 'All', query = safeQuery) {
    try {
        let queryText = `
      SELECT
        id, execution_id, task_id, category, prompt, raw_output, ground_truth,
        latency_ms, model_version, prompt_tokens, completion_tokens, total_tokens,
        calculated_cost_usd, parsed_metrics, created_at
      FROM evaluation_results
    `;
        const params = [];
        if (category !== 'All') {
            queryText += ' WHERE category = $1';
            params.push(category);
        }
        queryText += ' ORDER BY created_at ASC LIMIT 200';
        const result = await query(queryText, params);
        // pg returns Date objects and NUMERIC strings; preserve the direct API's JSON representation.
        const rows = evaluationRow.array().parse(JSON.parse(JSON.stringify(result.rows)));
        return { ok: true, rows };
    }
    catch (error) {
        logger.error('API Handler failed to extract evaluation records', {
            error: error instanceof Error ? error.message : String(error)
        });
        return { ok: false, error: 'Internal Database Retrieval Failure' };
    }
}
