import node from '@prisma/composer/node';
import { secretString } from '@prisma/composer/arktype';
import { compute } from '@prisma/composer-prisma-cloud';
import { triggerContract } from '@prisma/composer-prisma-cloud/cron';
import { type } from 'arktype';
export default compute({
    name: 'pipelineRunner',
    deps: {},
    input: type({
        openRouterApiKey: secretString(),
        allowedOrigin: secretString(),
        tavilyApiKey: secretString(),
        dbUrl: secretString(),
        enabled: 'boolean',
    }),
    expose: { trigger: triggerContract },
    build: node({ module: import.meta.url, entry: '../dist/scheduled-server.mjs' }),
});
