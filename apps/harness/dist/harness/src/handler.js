import { getEvaluations } from './evaluations.js';
import { logger } from './lib/logger.js';
import service from './service.js';
import { getRuntimeConfig } from './runtime-config.js';
export async function handler(request) {
    logger.info('Received evaluation query request');
    const corsOrigin = resolveCorsOrigin(request.headers);
    if (request.method === 'OPTIONS') {
        return emptyResponse(204, corsOrigin);
    }
    const result = await getEvaluations(request.category);
    return result.ok
        ? jsonResponse(200, result.rows, corsOrigin)
        : jsonResponse(500, { error: result.error }, corsOrigin);
}
function resolveCorsOrigin(headers) {
    const allowedOrigin = getRuntimeConfig().allowedOrigin ?? service.input().allowedOrigin.expose() ?? 'http://localhost:3000';
    const allowedOrigins = allowedOrigin
        .split(',')
        .map((origin) => origin.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean);
    const requestOrigin = headers.origin ?? headers.Origin;
    if (requestOrigin && allowedOrigins.includes('*'))
        return '*';
    if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
        return requestOrigin;
    }
    return allowedOrigins[0] ?? 'http://localhost:3000';
}
function corsHeaders(origin) {
    return {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Headers': 'Content-Type,X-Api-Key',
        'Access-Control-Allow-Methods': 'GET,OPTIONS',
        Vary: 'Origin'
    };
}
function jsonResponse(statusCode, body, origin) {
    return {
        statusCode,
        headers: corsHeaders(origin),
        body: JSON.stringify(body)
    };
}
function emptyResponse(statusCode, origin) {
    return {
        statusCode,
        headers: corsHeaders(origin),
        body: ''
    };
}
