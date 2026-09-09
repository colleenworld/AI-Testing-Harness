import { hydrateTasks } from './hydrate'
import { closePool, withAdvisoryLock } from './lib/dbPool'
import { logger } from './lib/logger'
import { runPipeline } from './pipeline/pipeline'

const PIPELINE_LOCK_ID = 928341

async function main(): Promise<void> {
  const mode = process.argv[2] ?? 'pipeline'

  if (mode === 'hydrate') {
    const result = await hydrateTasks()
    logger.info('Hydration worker completed', result)
    return
  }

  if (mode !== 'pipeline') {
    throw new Error(`Unknown worker mode: ${mode}`)
  }

  const result = await withAdvisoryLock(
    PIPELINE_LOCK_ID,
    () => runPipeline()
  )

  if (!result) {
    logger.info('Pipeline skipped because another worker holds the lock')
    return
  }

  logger.info('Pipeline worker completed', result)
}

void main()
  .catch(error => {
    logger.error('Worker failed', {
      error: error instanceof Error ? error.message : String(error)
    })
    process.exitCode = 1
  })
  .finally(async () => {
    await closePool()
  })
