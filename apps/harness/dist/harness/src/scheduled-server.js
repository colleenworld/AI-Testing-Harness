import { createServer } from 'node:http';
import { closePool, initializeDatabaseSchema, safeQuery } from './lib/dbPool.js';
import { logger } from './lib/logger.js';
import { handleNodeRpc } from './rpc-server.js';
import { createScheduledHandler } from './scheduled-handler.js';
import service from './scheduled-service.js';
import { hydrateTasks } from './hydrate.js';
import { setRuntimeConfig } from './runtime-config.js';
const rpcHandler = createScheduledHandler();
const server = createServer((request, response) => void handleNodeRpc(request, response, rpcHandler));
async function start() {
    setRuntimeConfig({
        dbUrl: service.input().dbUrl.expose(),
        openRouterApiKey: service.input().openRouterApiKey.expose(),
        tavilyApiKey: service.input().tavilyApiKey.expose(),
        allowedOrigin: service.input().allowedOrigin.expose(),
    });
    await initializeDatabaseSchema();
    const hydrated = await safeQuery(`SELECT COUNT(*)::int AS count
     FROM golden_tasks
     WHERE dynamic_ground_truth IS NOT NULL`);
    if (Number(hydrated.rows[0]?.count ?? 0) === 0) {
        await hydrateTasks({ execution_id: 'scheduled_hydration_startup' });
    }
    server.listen(service.port(), '0.0.0.0', () => {
        logger.info('Scheduled pipeline runner listening', { enabled: service.input().enabled });
    });
}
void start().catch(error => {
    logger.error('Scheduled pipeline runner failed to start', {
        error: error instanceof Error ? error.message : String(error),
    });
    process.exit(1);
});
for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
        logger.info('Shutting down scheduled pipeline runner', { signal });
        server.close(() => void rpcHandler.drain().then(closePool).finally(() => process.exit(0)));
    });
}
