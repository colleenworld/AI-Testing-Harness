import { serve } from '@prisma/composer/service-rpc'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { getEvaluations } from './evaluations.js'
import { logger } from './lib/logger.js'
import service from './service.js'

export function createRpcHandler(getRows: typeof getEvaluations = getEvaluations) {
  return serve(service, {
    rpc: { getEvaluations: ({ category }) => getRows(category) },
  })
}

export async function handleNodeRpc(
  request: IncomingMessage,
  response: ServerResponse,
  handler: ReturnType<typeof createRpcHandler>,
) {
  try {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`)
    const method = request.method ?? 'GET'
    const headers = new Headers()
    for (const [name, value] of Object.entries(request.headers)) {
      if (Array.isArray(value)) value.forEach(item => headers.append(name, item))
      else if (value !== undefined) headers.set(name, value)
    }
    const rpcRequest = new Request(url, {
      method,
      headers,
      ...(method === 'GET' || method === 'HEAD' ? {} : {
        body: Readable.toWeb(request) as ReadableStream<Uint8Array>,
        duplex: 'half',
      }),
    } as RequestInit)
    const result = await handler(rpcRequest)
    response.writeHead(result.status, Object.fromEntries(result.headers))
    response.end(Buffer.from(await result.arrayBuffer()))
  } catch (error) {
    logger.error('RPC request failed', { error: error instanceof Error ? error.message : String(error) })
    if (!response.headersSent) response.writeHead(500, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ error: 'Internal server error' }))
  }
}
