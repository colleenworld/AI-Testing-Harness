import { appRoot, resolve } from '@prisma/composer';
import { publicUrl, variable } from '@prisma/composer-prisma-cloud';
import { cron } from '@prisma/composer-prisma-cloud/cron';
import dashboard from '../../dashboard/service.js';
import api from './service.js';
import runner from './scheduled-service.js';
import { schedule } from './schedule.js';

export default appRoot('harness', ({ provision, environment }) => {
    const allowedOrigin = provision(variable.secret({ name: 'ALLOWED_ORIGIN' }));
    const tavilyApiKey = provision(variable.secret({ name: 'TAVILY_API_KEY' }));
    const openRouterApiKey = provision(variable.secret({ name: 'OPENROUTER_API_KEY' }));
    const dbUrl = provision(variable.secret({ name: 'DB_URL' }));

    const harness = provision(api, {
        input: {
            openRouterApiKey,
            tavilyApiKey,
            dbUrl,
            allowedOrigin,
            composerManagedScheduler: true
        }
    });

    provision(cron({
        schedule,
        runner,
        input: {
            openRouterApiKey,
            tavilyApiKey,
            dbUrl,
            allowedOrigin,
            enabled: resolve([environment.name], ([name]) => name === 'production')
        }
    }));

    const web = provision(dashboard, { deps: { api: harness.rpc } });
    provision(publicUrl({ id: 'dashboard', url: publicUrl.prismaBuild(), target: web.http }));
});