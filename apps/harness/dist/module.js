import { appRoot } from '@prisma/composer';
import { variable } from '@prisma/composer-prisma-cloud';
import api from './service.js';
export default appRoot('harness', ({ provision }) => {
    const allowedOrigin = provision(variable.secret({ name: 'ALLOWED_ORIGIN' }));
    const tavilyApiKey = provision(variable.secret({ name: 'TAVILY_API_KEY' }));
    const openRouterApiKey = provision(variable.secret({ name: 'OPENROUTER_API_KEY' }));
    const dbUrl = provision(variable.secret({ name: 'DB_URL' }));
    provision(api, {
        input: {
            openRouterApiKey,
            tavilyApiKey,
            dbUrl,
            allowedOrigin
        }
    });
});
