import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { Load } from '@prisma/composer'
import { makeClient } from '@prisma/composer/service-rpc'
import { runScheduler, triggerContract } from '@prisma/composer-prisma-cloud/cron'
import root from '../module.js'
import { createScheduledHandler } from '../scheduled-handler.js'
import { eligibleDate, runDailyPipeline } from '../scheduled-pipeline.js'
import { handleNodeRpc } from '../rpc-server.js'
import { schedule } from '../schedule.js'
import type { safeQuery, withAdvisoryLock } from '../lib/dbPool.js'
import type { runPipeline } from '../pipeline/pipeline.js'

test('Composer graph has one scheduler and an isolated runner, enabled only in production', () => {
  for (const [name, enabled] of [['production', true], ['dev', false], ['preview', false]] as const) {
    const graph = Load(root, { environment: { name } })
    const binding = (address: string) => graph.inputBindings.find(item => item.serviceAddress === address)!.binding as Record<string, unknown>
    assert.equal(binding('harness.cron.runner').enabled, enabled)
    assert.equal(binding('harness.harness').composerManagedScheduler, true)
    assert.deepEqual(binding('harness.cron.scheduler').jobs, [{ jobId: 'dailyPipeline', every: '60s' }])
    assert.equal(graph.edges.filter(edge => edge.kind === 'dependency' && edge.from === 'harness.cron.runner').length, 1)
  }
})

test('installed scheduler dispatches the configured job at one-minute intervals', async () => {
  let tick!: () => void
  let interval = 0
  const jobs: string[] = []
  runScheduler({
    jobs: schedule.jobs,
    setTimer: (fn, ms) => { tick = fn; interval = ms },
    call: async job => { jobs.push(job) },
  })
  assert.equal(interval, 60_000)
  assert.deepEqual(jobs, [])
  tick()
  await Promise.resolve()
  assert.deepEqual(jobs, ['dailyPipeline'])
})

test('scheduled pipeline hydrates missing tasks before claiming', async () => {
  let hydrated = 0
  let claimed = false
  const lock = (async (_id: number, operation: () => Promise<unknown>) => operation()) as typeof withAdvisoryLock
  const query = (async (sql: string) => {
    if (sql.includes('COUNT(*)::int')) return { rows: [{ count: hydrated > 0 ? 10 : 0 }] }
    if (sql.includes('INSERT INTO scheduled_pipeline_runs')) {
      claimed = true
      return { rows: [{ job_date: '2026-12-17' }] }
    }
    if (sql.includes('SELECT status FROM scheduled_pipeline_runs')) return { rows: [] }
    if (sql.includes('SELECT 1 FROM evaluation_batches')) return { rows: [] }
    return { rows: [] }
  }) as unknown as typeof safeQuery
  await runDailyPipeline(new Date('2026-12-17T02:00:00Z'), {
    lock,
    query,
    run: (async () => ({ execution_id: 'test', status: 'SUCCESS', inference_count: 0, evaluation_count: 0 })) as typeof runPipeline,
    hydrate: (async () => { hydrated++; return { execution_id: 'test', hydrated_tasks: [] } }) as typeof import('../hydrate.js').hydrateTasks,
  })
  assert.equal(hydrated, 1)
  assert.equal(claimed, true)
})

test('UTC calendar gate, durable daily claim, failure and cross-instance locking', async () => {
  assert.equal(eligibleDate(new Date('2026-12-17T01:59:59Z')), undefined)
  assert.equal(eligibleDate(new Date('2026-12-17T02:00:00Z')), '2026-12-17')
  assert.equal(eligibleDate(new Date('2026-12-17T03:00:00Z')), undefined)
  assert.equal(eligibleDate(new Date('2026-12-16T20:35:00Z')), undefined)
  const claims = new Map<string, string>()
  let locked = false
  let runs = 0
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const lock = (async (_id: number, operation: () => Promise<unknown>) => {
    if (locked) return undefined
    locked = true
    try { return await operation() } finally { locked = false }
  }) as typeof withAdvisoryLock
  const query = (async (sql: string, params?: unknown[]) => {
    const date = params?.[0] as string
    if (sql.includes('INSERT INTO scheduled_pipeline_runs')) {
      if (claims.has(date)) return { rows: [] }
      claims.set(date, 'started')
      return { rows: [{ job_date: date }] }
    }
    if (sql.includes('UPDATE scheduled_pipeline_runs')) {
      claims.set(date, sql.includes("'succeeded'") ? 'succeeded' : 'failed')
    }
    return { rows: [] }
  }) as unknown as typeof safeQuery
  const run = (async () => {
    runs++
    if (runs === 1) await pending
    if (runs === 2) throw new Error('test failure')
    return { execution_id: 'test', status: 'SUCCESS', inference_count: 0, evaluation_count: 0 }
  }) as typeof runPipeline
  const deps = { lock, query, run }
  const firstDay = new Date('2026-12-17T02:00:00Z')
  await runDailyPipeline(new Date('2026-12-17T01:59:59Z'), deps)
  const first = runDailyPipeline(firstDay, deps)
  await new Promise(resolve => setImmediate(resolve))
  await runDailyPipeline(firstDay, deps)
  assert.equal(runs, 1)
  release()
  await first
  await runDailyPipeline(firstDay, deps)
  assert.equal(runs, 1)
  assert.equal(claims.get('2026-12-17'), 'succeeded')
  const nextDay = new Date('2026-12-18T02:01:00Z')
  await assert.rejects(runDailyPipeline(nextDay, deps), /test failure/)
  await runDailyPipeline(nextDay, deps)
  assert.equal(runs, 2)
  assert.equal(claims.get('2026-12-18'), 'failed')
})

test('real trigger RPC enforces authentication, dispatches once while running and drains', async () => {
  const previous = process.env.COMPOSER_RPC_ACCEPTED_KEYS
  process.env.COMPOSER_RPC_ACCEPTED_KEYS = JSON.stringify(['cron-key'])
  let started = 0
  let released = 0
  let finish!: () => void
  const work = new Promise<void>(resolve => { finish = resolve })
  const handler = createScheduledHandler({
    enabled: () => true,
    run: async () => { started++; await work },
    keepAwake: () => ({ release: () => { released++ } }),
  })
  try {
    const request = (key?: string) => new Request('http://localhost/rpc/trigger', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': crypto.randomUUID(),
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify({ jobId: 'dailyPipeline' }),
    })
    assert.equal((await handler(request())).status, 401)
    assert.equal((await handler(request('wrong'))).status, 401)
    assert.equal(started, 0)
    const client = makeClient(triggerContract, 'http://localhost', {
      serviceKey: 'cron-key',
      fetch: request => handler(request),
    })
    assert.deepEqual(await client.trigger({ jobId: 'dailyPipeline' }), { ok: true })
    assert.deepEqual(await client.trigger({ jobId: 'dailyPipeline' }), { ok: true })
    assert.equal(started, 1)
    let drained = false
    const draining = handler.drain().then(() => { drained = true })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(drained, false)
    finish()
    await draining
    assert.equal(released, 1)
  } finally {
    if (previous === undefined) delete process.env.COMPOSER_RPC_ACCEPTED_KEYS
    else process.env.COMPOSER_RPC_ACCEPTED_KEYS = previous
  }
})

test('disabled runner acknowledges ticks without work', async () => {
  let calls = 0
  const handler = createScheduledHandler({
    enabled: () => false,
    run: async () => { calls++ },
    keepAwake: () => { throw new Error('unexpected guard') },
  })
  const client = makeClient(triggerContract, 'http://localhost', { fetch: request => handler(request) })
  assert.deepEqual(await client.trigger({ jobId: 'dailyPipeline' }), { ok: true })
  assert.equal(calls, 0)
})

test('real Node HTTP adapter accepts only the wired trigger contract', async () => {
  const previous = process.env.COMPOSER_RPC_ACCEPTED_KEYS
  process.env.COMPOSER_RPC_ACCEPTED_KEYS = JSON.stringify(['cron-key'])
  let calls = 0
  const handler = createScheduledHandler({
    enabled: () => true,
    run: async () => { calls++ },
    keepAwake: () => ({ release() {} }),
  })
  const server = createServer((req, res) => void handleNodeRpc(req, res, handler))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}`
  try {
    const denied = await fetch(`${url}/rpc/trigger`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify({ jobId: 'dailyPipeline' }),
    })
    assert.equal(denied.status, 401)
    const client = makeClient(triggerContract, url, { serviceKey: 'cron-key' })
    assert.deepEqual(await client.trigger({ jobId: 'dailyPipeline' }), { ok: true })
    await handler.drain()
    assert.equal(calls, 1)
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    if (previous === undefined) delete process.env.COMPOSER_RPC_ACCEPTED_KEYS
    else process.env.COMPOSER_RPC_ACCEPTED_KEYS = previous
  }
})
