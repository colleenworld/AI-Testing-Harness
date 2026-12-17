import { createServer } from 'node:http'
import { handler } from './handler.js'
import { hydrateTasks } from './hydrate.js'
import { closePool, initializeDatabaseSchema, safeQuery, withAdvisoryLock } from './lib/dbPool.js'
import { logger } from './lib/logger.js'
import { runPipeline } from './pipeline/pipeline.js'
import { createRpcHandler, handleNodeRpc } from './rpc-server.js'
import { isPipelineSchedulerEnabled } from './scheduler-config.js'
import service from './service.js'
import { setRuntimeConfig } from './runtime-config.js'

const port = Number.parseInt(process.env.PORT ?? '3000', 10)
const PIPELINE_LOCK_ID = 928341
const INITIAL_HYDRATE_LOCK_ID = 928342
const INITIAL_HYDRATE_JOB_NAME = 'initial-hydrate'
const pipelineCron = process.env.PIPELINE_CRON ?? '0 2 * * *'
const initialHydrateEnabled = false

async function start(): Promise<void> {
  setRuntimeConfig({
    dbUrl: service.input().dbUrl.expose(),
    openRouterApiKey: service.input().openRouterApiKey.expose(),
    tavilyApiKey: service.input().tavilyApiKey.expose(),
    allowedOrigin: service.input().allowedOrigin.expose(),
  })
  const schedulerEnabled = isPipelineSchedulerEnabled(
    process.env.ENABLE_PIPELINE_SCHEDULER,
    service.input().composerManagedScheduler
  )
  await initializeDatabaseSchema()
  await initializeSchedulerState()

  if (initialHydrateEnabled) {
    await hydrateInitialDeployment()
  }

  const rpcHandler = createRpcHandler()
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`)

    if (url.pathname === '/rpc' || url.pathname.startsWith('/rpc/')) {
      await handleNodeRpc(request, response, rpcHandler)
      return
    }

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

    const result = await handler({
      method: request.method ?? 'GET',
      headers,
      category: url.searchParams.get('category') ?? undefined,
    })
    const responseHeaders = Object.fromEntries(
      Object.entries(result.headers ?? {}).map(([ name, value ]) => [
        name,
        typeof value === 'number' ? value : String(value),
      ])
    )
    response.writeHead(result.statusCode, responseHeaders)
    response.end(result.body)
  })

  let stopCronScheduler: (() => void) | undefined

  if (schedulerEnabled) {
    stopCronScheduler = startCronScheduler(
      pipelineCron,
      runScheduledPipeline
    )
  }

  server.listen(port, '0.0.0.0', () => {
    logger.info('Evaluation API listening', {
      port,
      scheduler_enabled: schedulerEnabled,
      scheduler_cron: pipelineCron,
      initial_hydrate_enabled: initialHydrateEnabled
    })
  })

  const shutdown = (signal: string): void => {
    logger.info('Shutting down evaluation API', { signal })
    stopCronScheduler?.()
    server.close(async () => {
      await closePool()
      process.exit(0)
    })
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

async function initializeSchedulerState(): Promise<void> {
  await safeQuery(`CREATE TABLE IF NOT EXISTS scheduler_state (
      job_name TEXT PRIMARY KEY,
      completed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`)
}

async function hydrateInitialDeployment(): Promise<void> {
  const lockResult = await withAdvisoryLock(
    INITIAL_HYDRATE_LOCK_ID,
    async () => {
      const stateResult = await safeQuery(
        `SELECT completed_at
         FROM scheduler_state
         WHERE job_name = $1`,
        [ INITIAL_HYDRATE_JOB_NAME ]
      )

      if (stateResult.rows.length > 0) {
        logger.info('Initial hydration already completed; skipping')
        return false
      }

      await hydrateTasks()
      await safeQuery(
        `INSERT INTO scheduler_state (job_name)
         VALUES ($1)`,
        [ INITIAL_HYDRATE_JOB_NAME ]
      )

      return true
    }
  )

  if (!lockResult) {
    logger.info('Initial hydration skipped because another process is already handling it')
    return
  }

  if (lockResult) {
    logger.info('Initial hydration completed')
  }
}

async function runScheduledPipeline(): Promise<void> {
  const result = await withAdvisoryLock(
    PIPELINE_LOCK_ID,
    () => runPipeline()
  )

  if (!result) {
    logger.info('Pipeline skipped because another worker holds the lock')
    return
  }

  logger.info('Pipeline worker completed', result)
}

function startCronScheduler(
  cronExpression: string,
  job: () => Promise<void>
): () => void {
  validateCronExpression(cronExpression)
  let lastTriggeredMinute = ''

  const timer = setInterval(() => {
    const now = new Date()
    const minuteKey = formatMinuteKey(now)

    if (minuteKey === lastTriggeredMinute) {
      return
    }

    if (!matchesCron(now, cronExpression)) {
      return
    }

    lastTriggeredMinute = minuteKey

    void job().catch(error => {
      logger.error('Scheduled pipeline run failed', {
        error: error instanceof Error ? error.message : String(error)
      })
    })
  }, 15_000)

  timer.unref()
  return () => clearInterval(timer)
}

function formatMinuteKey(now: Date): string {
  return [
    now.getUTCFullYear(),
    now.getUTCMonth() + 1,
    now.getUTCDate(),
    now.getUTCHours(),
    now.getUTCMinutes()
  ].join('-')
}

function matchesCron(date: Date, cronExpression: string): boolean {
  const [ minute, hour, dayOfMonth, month, dayOfWeek ] = cronExpression.trim().split(/\s+/)

  if (!minute || !hour || !dayOfMonth || !month || !dayOfWeek) {
    return false
  }

  return [
    matchesField(minute, date.getUTCMinutes()),
    matchesField(hour, date.getUTCHours()),
    matchesField(dayOfMonth, date.getUTCDate()),
    matchesField(month, date.getUTCMonth() + 1),
    matchesField(dayOfWeek, date.getUTCDay()),
  ].every(Boolean)
}

function matchesField(field: string, value: number): boolean {
  if (field === '*') {
    return true
  }

  const segments = field.split(',')

  return segments.some(segment => {
    const trimmed = segment.trim()
    if (trimmed.includes('/')) {
      const [ rangePart, stepPart ] = trimmed.split('/')
      const step = Number.parseInt(stepPart ?? '', 10)

      if (!Number.isInteger(step) || step <= 0) {
        return false
      }

      if (rangePart === '*') {
        return value % step === 0
      }

      const [ min, max ] = parseRange(rangePart)
      return value >= min && value <= max && (value - min) % step === 0
    }

    if (trimmed.includes('-')) {
      const [ min, max ] = parseRange(trimmed)
      return value >= min && value <= max
    }

    const exact = Number.parseInt(trimmed, 10)
    return Number.isInteger(exact) && value === exact
  })
}

function parseRange(range: string): [number, number] {
  const [ minPart, maxPart ] = range.split('-')
  const min = Number.parseInt(minPart ?? '', 10)
  const max = Number.parseInt(maxPart ?? '', 10)

  if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
    throw new Error(`Invalid cron range segment: "${range}"`)
  }

  return [ min, max ]
}

function validateCronExpression(cronExpression: string): void {
  const fields = cronExpression.trim().split(/\s+/)
  if (fields.length !== 5) {
    throw new Error(`PIPELINE_CRON must contain exactly five fields. Received "${cronExpression}"`)
  }

  const fieldBounds: Array<[number, number]> = [
    [ 0, 59 ],
    [ 0, 23 ],
    [ 1, 31 ],
    [ 1, 12 ],
    [ 0, 6 ],
  ]

  fields.forEach((field, index) => {
    validateField(field, fieldBounds[index][0], fieldBounds[index][1])
  })
}

function validateField(field: string, minAllowed: number, maxAllowed: number): void {
  const segments = field.split(',')

  for (const segment of segments) {
    const trimmed = segment.trim()
    if (!trimmed) {
      throw new Error(`Invalid cron segment in "${field}"`)
    }

    const [ rangePart ] = trimmed.split('/')

    if (rangePart === '*') {
      continue
    }

    if (rangePart.includes('-')) {
      const [ min, max ] = parseRange(rangePart)
      ensureBounds(min, minAllowed, maxAllowed)
      ensureBounds(max, minAllowed, maxAllowed)
      continue
    }

    const exact = Number.parseInt(rangePart, 10)
    ensureBounds(exact, minAllowed, maxAllowed)
  }
}

function ensureBounds(value: number, minAllowed: number, maxAllowed: number): void {
  if (!Number.isInteger(value) || value < minAllowed || value > maxAllowed) {
    throw new Error(`Cron field value "${value}" is outside bounds ${minAllowed}-${maxAllowed}`)
  }
}

void start().catch(error => {
  logger.error('Evaluation API failed to start', {
    error: error instanceof Error ? error.message : String(error),
  })
  process.exit(1)
})
