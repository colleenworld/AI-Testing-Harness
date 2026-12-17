import { runEvaluations } from './runner.js';
import { judgeResults } from './judge.js';
export async function runPipeline(event = {}) {
    const executionId = event.execution_id ?? `evaluation_${Date.now()}`;
    const runnerResult = await runEvaluations(executionId);
    const judgeResult = await judgeResults(executionId, runnerResult.results);
    return {
        execution_id: executionId,
        status: 'SUCCESS',
        inference_count: runnerResult.completed,
        evaluation_count: judgeResult.count
    };
}
