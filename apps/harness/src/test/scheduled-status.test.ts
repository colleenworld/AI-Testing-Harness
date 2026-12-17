import assert from 'node:assert/strict'
import { test } from 'node:test'
import type OpenAI from 'openai'
import { InferenceErrorOutput, ModelOutput, type EvalTask } from '../lib/types.js'
import type { safeQuery, withAdvisoryLock } from '../lib/dbPool.js'
import { createPipeline } from '../pipeline/pipeline.js'
import { runOpenRouterModel } from '../pipeline/runner.js'
import { runDailyPipeline } from '../scheduled-pipeline.js'

const task: EvalTask = {
  task_id: 'task',
  category: 'test',
  prompt: 'prompt',
  dynamic_ground_truth: 'truth',
}

function client(response: string | Error | null): OpenAI {
  return {
    chat: {
      completions: {
        create: async () => {
          if (response instanceof Error) throw response
          return { choices: [{ message: { content: response } }] }
        },
      },
    },
  } as unknown as OpenAI
}

test('inference errors are typed without classifying model text as an error', async () => {
  const normal = await runOpenRouterModel(client('OpenRouter Error: quoted text'), task, 'model:free')
  const failed = await runOpenRouterModel(client(new Error('provider failed')), task, 'model:free')
  const empty = await runOpenRouterModel(client(null), task, 'model:free')
  assert(normal instanceof ModelOutput)
  assert(!(normal instanceof InferenceErrorOutput))
  assert(failed instanceof InferenceErrorOutput)
  assert(empty instanceof InferenceErrorOutput)
  assert.equal(failed.raw_output, 'OpenRouter Error: provider failed')
  assert.equal(empty.raw_output, 'OpenRouter Error: OpenRouter returned an empty response')
})

test('scheduled status reflects inference failures while manual pipeline results stay unchanged', async () => {
  const normal = await runOpenRouterModel(client('OpenRouter Error: quoted text'), task, 'model:free')
  const failed = await runOpenRouterModel(client(new Error('provider failed')), task, 'model:free')

  for (const scenario of [
    { name: 'successful output containing error text', outputs: [normal], attempted: 1, fails: false },
    { name: 'partial inference failure', outputs: [normal, failed], attempted: 2, fails: true },
    { name: 'all inference failures', outputs: [failed], attempted: 1, fails: true },
    { name: 'unhandled inference rejection', outputs: [normal], attempted: 2, fails: true },
  ]) {
    let runs = 0
    let judged = 0
    const pipeline = createPipeline({
      runEvaluations: async execution_id => {
        runs++
        return { execution_id, results: scenario.outputs, attempted: scenario.attempted, completed: scenario.outputs.length }
      },
      judgeResults: async (execution_id, results) => {
        judged++
        assert.deepEqual(results, scenario.outputs)
        return { execution_id, status: 'SUCCESS', count: results.length }
      },
    })
    const direct = await pipeline({ execution_id: 'manual' })
    assert.deepEqual(direct, {
      execution_id: 'manual', status: 'SUCCESS',
      inference_count: scenario.outputs.length, evaluation_count: scenario.outputs.length,
    }, scenario.name)

    const claims = new Map<string, string>()
    const query = (async (sql: string, params?: unknown[]) => {
      const date = params?.[0] as string
      if (sql.includes('INSERT INTO scheduled_pipeline_runs')) {
        if (claims.has(date)) return { rows: [] }
        claims.set(date, 'started')
        return { rows: [{ job_date: date }] }
      }
      if (sql.includes('UPDATE scheduled_pipeline_runs')) {
        claims.set(date, sql.includes("'succeeded'") ? 'succeeded' : 'failed')
      }
      return { rows: [] }
    }) as unknown as typeof safeQuery
    const lock = (async (_id: number, operation: () => Promise<unknown>) => operation()) as typeof withAdvisoryLock
    const deps = { query, lock, run: pipeline }
    const date = new Date('2026-12-17T02:00:00Z')
    if (scenario.fails) {
      await assert.rejects(runDailyPipeline(date, deps), /model inference\(s\) failed/, scenario.name)
    } else {
      await runDailyPipeline(date, deps)
    }
    assert.equal(claims.get('2026-12-17'), scenario.fails ? 'failed' : 'succeeded', scenario.name)
    await runDailyPipeline(date, deps)
    assert.equal(runs, 2, scenario.name)
    assert.equal(judged, 2, scenario.name)
  }
})
