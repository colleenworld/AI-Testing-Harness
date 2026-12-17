import OpenAI from 'openai'
import { InferenceErrorOutput, ModelOutput, EvalTask } from '../lib/types.js'
import { settleWithConcurrency } from '../lib/concurrency.js'
import { logger } from '../lib/logger.js'
import { safeQuery } from '../lib/dbPool.js'
const CONCURRENCY_LIMIT = 5
const DEFAULT_REQUESTS_PER_MINUTE = 20
const TASKS_PER_RUN = 10
const ModelSlugs = [
    'scaledown/toolcall-fast:free',
    'z-ai/glm-5.3:free',
    'recursive/flint-v1.1:free',
    'nvidia/nemotron-3.5-super-vl:free'
]
export interface RunnerResult {
  execution_id: string
  results: ModelOutput[]
  attempted: number
  completed: number
}
import service from '../service.js'
import { getRuntimeConfig } from '../runtime-config.js'

export async function loadHydratedTasks(): Promise<EvalTask[]> {
  const result = await safeQuery(
    `SELECT
       gt.task_id,
       gt.category,
       gt.prompt,
       gt.dynamic_ground_truth
     FROM golden_tasks gt
     LEFT JOIN (
       SELECT
         task_id,
         MAX(created_at) AS last_evaluated_at
       FROM evaluation_results
       GROUP BY task_id
     ) er
       ON er.task_id = gt.task_id
     WHERE gt.dynamic_ground_truth IS NOT NULL
     ORDER BY
       er.last_evaluated_at ASC NULLS FIRST,
       gt.task_id ASC
     LIMIT $1`,
    [ TASKS_PER_RUN ]
  )

  return result.rows as EvalTask[]
}

export async function runEvaluations(
  executionId: string
): Promise<RunnerResult> {
  const openRouterApiKey = getRuntimeConfig().openRouterApiKey ?? service.input().openRouterApiKey.expose()
  const hydratedTasks = await loadHydratedTasks()

  if (hydratedTasks.length === 0) {
    throw new Error(
      'No hydrated tasks found. Run the hydration bootstrap first.'
    )
  }

  const openrouter = new OpenAI({
    apiKey: openRouterApiKey,
    baseURL: 'https://openrouter.ai/api/v1'
  })

  const startTime = Date.now()
  const requestsPerMinute = Number.parseInt(
    process.env.RUNNER_REQUESTS_PER_MINUTE ??
      String(DEFAULT_REQUESTS_PER_MINUTE),
    10
  )

  if (!Number.isFinite(requestsPerMinute) || requestsPerMinute < 1) {
    throw new Error('RUNNER_REQUESTS_PER_MINUTE must be a positive integer')
  }

  const requestIntervalMs = process.env.NODE_ENV === 'test'
    ? 0
    : Math.ceil(60_000 / requestsPerMinute)

  const inferenceQueue: Array<() => Promise<ModelOutput>> = []

  for (const task of hydratedTasks) {
    for (const modelSlug of ModelSlugs) {
      inferenceQueue.push(
        () => runOpenRouterModel(
          openrouter,
          task,
          modelSlug
        )
      )
    }
  }

  logger.info('Starting concurrent model evaluation batch', {
    execution_id: executionId,
    task_count: hydratedTasks.length,
    inference_count: inferenceQueue.length,
    concurrency: CONCURRENCY_LIMIT
  })

  const settledResults = await settleWithConcurrency(
    inferenceQueue.map((inferenceTask, index) =>
      async () => {
        const scheduledStart = startTime + (index * requestIntervalMs)
        const delayMs = scheduledStart - Date.now()

        if (delayMs > 0) {
          await delay(delayMs)
        }

        return inferenceTask()
      }
    ),
    CONCURRENCY_LIMIT
  )

  const evaluationResults: ModelOutput[] = []

  for (const result of settledResults) {
    if (result.status === 'fulfilled') {
      evaluationResults.push(result.value)
    }
    else {
      logger.error('Unhandled model inference failure', {
        execution_id: executionId,
        error: getErrorMessage(result.reason)
      })
    }
  }

  const durationMs = Date.now() - startTime
  const failedInferences = inferenceQueue.length - evaluationResults.length +
    evaluationResults.filter(result => result instanceof InferenceErrorOutput).length

  logger.info('Model evaluation batch completed', {
    execution_id: executionId,
    duration_seconds: durationMs / 1000,
    attempted: inferenceQueue.length,
    completed: inferenceQueue.length - failedInferences,
    failed: failedInferences
  })

  return {
    execution_id: executionId,
    results: evaluationResults,
    attempted: inferenceQueue.length,
    completed: evaluationResults.length
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

export async function runOpenRouterModel(
  openrouter: OpenAI,
  task: EvalTask,
  modelSlug: string
): Promise<ModelOutput> {
  const start = Date.now()
  const reportedModel = modelSlug.replace(':free', '')

  try {
    const response = await openrouter.chat.completions.create({
      model: modelSlug,
      messages: [
        {
          role: 'user',
          content: task.prompt
        }
      ],
      temperature: 0.2
    })

    const outputText = response.choices?.[0]?.message?.content

    if (!outputText) {
      throw new Error('OpenRouter returned an empty response')
    }

    return new ModelOutput(
      reportedModel,
      task,
      outputText,
      Date.now() - start
    )
  }
  catch (error) {
    logger.warn('OpenRouter inference failed', {
      task_id: task.task_id,
      model: modelSlug,
      error: getErrorMessage(error)
    })

    return new InferenceErrorOutput(
      reportedModel,
      task,
      `OpenRouter Error: ${getErrorMessage(error)}`,
      Date.now() - start
    )
  }
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
