import { rawHttpContract } from '@prisma/composer/http';
import { rpc } from '@prisma/composer/service-rpc';
import nextjs from '@prisma/composer/nextjs';
import { compute } from '@prisma/composer-prisma-cloud';
import { evaluationContract } from '../harness/src/contract';

export default compute({
    name: 'dashboardService',
    deps: { api: rpc(evaluationContract) },
    expose: { http: rawHttpContract },
    build: nextjs({ module: import.meta.url, appDir: '.' }),
});
