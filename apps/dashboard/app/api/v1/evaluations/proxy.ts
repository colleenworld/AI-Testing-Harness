import type { Client } from '@prisma/composer/service-rpc'
import type { evaluationContract } from '../../../../../harness/src/contract'

export async function proxyEvaluations(request: Request, api: Client<typeof evaluationContract>) {
    try {
        const category = new URL(request.url).searchParams.get('category') ?? undefined
        const result = await api.getEvaluations({ category })
        return Response.json(result.ok ? result.rows : { error: result.error }, {
            status: result.ok ? 200 : 500,
        })
    } catch (error) {
        console.error('Evaluation RPC request failed', error)
        return Response.json({ error: 'Internal Database Retrieval Failure' }, { status: 500 })
    }
}
