import {
  runEvaluations
} from './runner.js'
import { judgeResults } from './judge.js'
import { InferenceErrorOutput } from '../lib/types.js'

interface PipelineEvent {
  execution_id?: string
}

interface PipelineResult {
  execution_id: string
  status: 'SUCCESS'
  inference_count: number
  evaluation_count: number
}

type PipelineDependencies = {
  runEvaluations: typeof runEvaluations
  judgeResults: typeof judgeResults
}

export function createPipeline(deps: PipelineDependencies) {
  return async function runPipeline(
    event: PipelineEvent = {},
    options: { failOnInferenceError?: boolean } = {}
  ): Promise<PipelineResult> {
    const executionId =
      event.execution_id ?? `evaluation_${Date.now()}`

    const runnerResult = await deps.runEvaluations(
      executionId
    )

    const judgeResult = await deps.judgeResults(
      executionId,
      runnerResult.results
    )

    const failedInferences = runnerResult.attempted - runnerResult.completed +
      runnerResult.results.filter(result => result instanceof InferenceErrorOutput).length
    if (options.failOnInferenceError && failedInferences > 0) {
      throw new Error(`${failedInferences} model inference(s) failed`)
    }

    return {
      execution_id: executionId,
      status: 'SUCCESS',
      inference_count: runnerResult.completed,
      evaluation_count: judgeResult.count
    }
  }
}

export const runPipeline = createPipeline({ runEvaluations, judgeResults })
