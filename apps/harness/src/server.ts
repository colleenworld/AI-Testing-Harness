import { createServer } from 'node:http'
import type { APIGatewayProxyEvent } from 'aws-lambda'
import { handler } from './apiHandler'
import { closePool, initializeDatabaseSchema } from './lib/dbPool'
import { logger } from './lib/logger'

const port = Number.parseInt(process.env.PORT ?? '3000', 10)

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`)

  if (url.pathname === '/health') {
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ status: 'ok' }))
    return
  }

  if (url.pathname !== '/api/v1/evaluations') {
    response.writeHead(404, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ error: 'Not found' }))
    return
  }

  const headers = Object.fromEntries(
    Object.entries(request.headers)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  )

  const event = {
    httpMethod: request.method ?? 'GET',
    headers,
    queryStringParameters: Object.fromEntries(url.searchParams.entries())
  } as unknown as APIGatewayProxyEvent

  const result = await handler(event)
  const responseHeaders = Object.fromEntries(
    Object.entries(result.headers ?? {}).map(([ name, value ]) => [
      name,
      typeof value === 'number' ? value : String(value)
    ])
  )

  response.writeHead(result.statusCode, responseHeaders)
  response.end(result.body)
})

async function start(): Promise<void> {
  await initializeDatabaseSchema()

  server.listen(port, '0.0.0.0', () => {
    logger.info('Evaluation API listening', { port })
  })
}

async function shutdown(signal: string): Promise<void> {
  logger.info('Shutting down evaluation API', { signal })

  server.close(async () => {
    await closePool()
    process.exit(0)
  })
}

process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))

void start().catch(error => {
  logger.error('Evaluation API failed to start', {
    error: error instanceof Error ? error.message : String(error)
  })
  process.exit(1)
})
