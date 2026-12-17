import service from '../../../../service';
import { proxyEvaluations } from './proxy';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
    try {
        return await proxyEvaluations(request, service.load().api);
    } catch (error) {
        console.error('Failed to load evaluation RPC client', error);
        return Response.json({ error: 'Internal Database Retrieval Failure' }, { status: 500 });
    }
}
