import { getEvaluations } from './evaluations.js'
import { logger } from './lib/logger.js'
import service from './service.js'
import { getRuntimeConfig } from './runtime-config.js'

export interface EvaluationRequest {
  method: string
  headers: Record<string, string>
  category?: string
}

export interface EvaluationResponse {
  statusCode: number
  headers: Record<string, string>
  body: string
}

export async function handler(
    request: EvaluationRequest,
): Promise<EvaluationResponse> {
  logger.info('Received evaluation query request')

  const corsOrigin = resolveCorsOrigin(request.headers)

  if (request.method === 'OPTIONS') {
    return emptyResponse(204, corsOrigin)
  }

  const result = await getEvaluations(request.category)
  return result.ok
    ? jsonResponse(200, result.rows, corsOrigin)
    : jsonResponse(500, { error: result.error }, corsOrigin)
}

function resolveCorsOrigin(headers: Record<string, string>): string {
  const allowedOrigin = getRuntimeConfig().allowedOrigin ?? service.input().allowedOrigin.expose() ?? 'http://localhost:3000'

  const allowedOrigins = allowedOrigin
      .split(',')
      .map((origin) => origin.trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean)

  const requestOrigin = headers.origin ?? headers.Origin

  if (requestOrigin && allowedOrigins.includes('*')) return '*'

  if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
    return requestOrigin
  }

  return allowedOrigins[0] ?? 'http://localhost:3000'
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'Content-Type,X-Api-Key',
    'Access-Control-Allow-Methods': 'GET,OPTIONS',
    Vary: 'Origin'
  }
}

function jsonResponse(
    statusCode: number,
    body: unknown,
    origin: string
): EvaluationResponse {
  return {
    statusCode,
    headers: corsHeaders(origin),
    body: JSON.stringify(body)
  }
}

function emptyResponse(
    statusCode: number,
    origin: string
): EvaluationResponse {
  return {
    statusCode,
    headers: corsHeaders(origin),
    body: ''
  }
}
