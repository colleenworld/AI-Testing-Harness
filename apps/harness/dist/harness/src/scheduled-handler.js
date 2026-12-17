import { KeepAwakeGuard } from '@prisma/compute';
import { serveSchedule } from '@prisma/composer-prisma-cloud/cron';
import { logger } from './lib/logger.js';
import { schedule } from './schedule.js';
import { runDailyPipeline } from './scheduled-pipeline.js';
import service from './scheduled-service.js';
export function createScheduledHandler(options = {
    enabled: () => service.input().enabled,
    run: () => runDailyPipeline(new Date()),
    keepAwake: () => new KeepAwakeGuard({ signal: AbortSignal.timeout(2 * 60 * 60 * 1000) }),
}) {
    let running;
    const handler = serveSchedule(service, schedule, {
        dailyPipeline: async () => {
            if (!options.enabled() || running)
                return;
            const guard = options.keepAwake();
            running = Promise.resolve().then(options.run).catch(error => {
                logger.error('Scheduled pipeline failed', {
                    error: error instanceof Error ? error.message : String(error),
                });
            }).finally(() => {
                guard.release();
                running = undefined;
            });
        },
    });
    return Object.assign(handler, { drain: async () => { await running; } });
}
