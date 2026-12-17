import { hydrateTasks } from './hydrate.js';
import { closePool, withAdvisoryLock } from './lib/dbPool.js';
import { logger } from './lib/logger.js';
import { runPipeline } from './pipeline/pipeline.js';
const PIPELINE_LOCK_ID = 928341;
async function main() {
    const mode = process.argv[2] ?? 'pipeline';
    if (mode === 'hydrate') {
        const result = await hydrateTasks();
        logger.info('Hydration worker completed', result);
        return;
    }
    if (mode !== 'pipeline') {
        throw new Error(`Unknown worker mode: ${mode}`);
    }
    const result = await withAdvisoryLock(PIPELINE_LOCK_ID, () => runPipeline());
    if (!result) {
        logger.info('Pipeline skipped because another worker holds the lock');
        return;
    }
    logger.info('Pipeline worker completed', result);
}
void main()
    .catch(error => {
    logger.error('Worker failed', {
        error: error instanceof Error ? error.message : String(error)
    });
    process.exitCode = 1;
})
    .finally(async () => {
    await closePool();
});
