import { hydrateTasks } from './hydrate.js'
import { safeQuery, withAdvisoryLock } from './lib/dbPool.js'
import { logger } from './lib/logger.js'
import { runPipeline } from './pipeline/pipeline.js'

const PIPELINE_LOCK_ID = 928341

export function eligibleDate(now: Date): string | undefined {
  return now.getUTCHours() === 2 ? now.toISOString().slice(0, 10) : undefined
}

type Dependencies = {
  lock: typeof withAdvisoryLock
  query: typeof safeQuery
  run: typeof runPipeline
  hydrate?: typeof hydrateTasks
}

export async function runDailyPipeline(
  now: Date,
  deps: Dependencies = { lock: withAdvisoryLock, query: safeQuery, run: runPipeline, hydrate: hydrateTasks },
): Promise<void> {
  const date = eligibleDate(now)
  if (!date) return

  const outcome = await deps.lock(PIPELINE_LOCK_ID, async () => {
    await deps.query(`CREATE TABLE IF NOT EXISTS scheduled_pipeline_runs (
      job_date DATE PRIMARY KEY,
      started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      finished_at TIMESTAMPTZ,
      status TEXT NOT NULL
    )`)

    const hydrated = await deps.query(
      `SELECT COUNT(*)::int AS count
       FROM golden_tasks
       WHERE dynamic_ground_truth IS NOT NULL`,
    )
    const hydratedCount = Number(hydrated.rows[0]?.count ?? 0)
    if (hydratedCount === 0 && deps.hydrate) {
      await deps.hydrate({ execution_id: `scheduled_hydration_${date}` })
      logger.info('Hydrated tasks before scheduled pipeline', { execution_id: `scheduled_hydration_${date}` })
    }

    const existing = await deps.query(
      `SELECT status FROM scheduled_pipeline_runs WHERE job_date = $1`,
      [date],
    )
    if (existing.rows[0]?.status === 'failed') {
      const batch = await deps.query(
        `SELECT 1 FROM evaluation_batches WHERE execution_id = $1 LIMIT 1`,
        [`scheduled_${date}`],
      )
      if (batch.rows.length === 0) {
        await deps.query(
          `DELETE FROM scheduled_pipeline_runs WHERE job_date = $1 AND status = 'failed'`,
          [date],
        )
      }
    }

    const claim = await deps.query(
      `INSERT INTO scheduled_pipeline_runs (job_date, status)
       VALUES ($1, 'started') ON CONFLICT (job_date) DO NOTHING RETURNING job_date`,
      [date],
    )
    if (claim.rows.length === 0) return 'already claimed'

    try {
      const result = await deps.run(
        { execution_id: `scheduled_${date}` },
        { failOnInferenceError: true },
      )
      await deps.query(
        `UPDATE scheduled_pipeline_runs SET status = 'succeeded', finished_at = CURRENT_TIMESTAMP WHERE job_date = $1`,
        [date],
      )
      logger.info('Scheduled pipeline completed', result)
    } catch (error) {
      await deps.query(
        `UPDATE scheduled_pipeline_runs SET status = 'failed', finished_at = CURRENT_TIMESTAMP WHERE job_date = $1`,
        [date],
      )
      throw error
    }
    return 'completed'
  })

  if (outcome === undefined) logger.info('Scheduled pipeline deferred: worker holds the lock')
}
