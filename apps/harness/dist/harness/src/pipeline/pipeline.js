import { runEvaluations } from './runner.js';
import { judgeResults } from './judge.js';
import { InferenceErrorOutput } from '../lib/types.js';
export function createPipeline(deps) {
    return async function runPipeline(event = {}, options = {}) {
        const executionId = event.execution_id ?? `evaluation_${Date.now()}`;
        const runnerResult = await deps.runEvaluations(executionId);
        const judgeResult = await deps.judgeResults(executionId, runnerResult.results);
        const failedInferences = runnerResult.attempted - runnerResult.completed +
            runnerResult.results.filter(result => result instanceof InferenceErrorOutput).length;
        if (options.failOnInferenceError && failedInferences > 0) {
            throw new Error(`${failedInferences} model inference(s) failed`);
        }
        return {
            execution_id: executionId,
            status: 'SUCCESS',
            inference_count: runnerResult.completed,
            evaluation_count: judgeResult.count
        };
    };
}
export const runPipeline = createPipeline({ runEvaluations, judgeResults });
