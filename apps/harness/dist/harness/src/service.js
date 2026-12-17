import { evaluationContract } from './contract.js';
import node from '@prisma/composer/node';
import { secretString } from '@prisma/composer/arktype';
import { compute } from '@prisma/composer-prisma-cloud';
import { type } from 'arktype';
export default compute({
    deps: {},
    name: 'harness',
    input: type({
        openRouterApiKey: secretString(),
        allowedOrigin: secretString(),
        tavilyApiKey: secretString(),
        dbUrl: secretString(),
        'composerManagedScheduler?': 'boolean'
    }),
    expose: { rpc: evaluationContract },
    build: node({
        module: import.meta.url,
        entry: '../dist/server.mjs',
    })
});
