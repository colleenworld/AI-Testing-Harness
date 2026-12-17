import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, before, test } from 'node:test'
import { makeClient } from '@prisma/composer/service-rpc'
import { proxyEvaluations } from '../../../dashboard/app/api/v1/evaluations/proxy.js'
import { evaluationContract, evaluationsOutput } from '../contract.js'
import { getEvaluations } from '../evaluations.js'
import type { safeQuery } from '../lib/dbPool.js'
import { createRpcHandler, handleNodeRpc } from '../rpc-server.js'

const row = {
  id: 1, execution_id: null, task_id: 'task', category: 'Safety',
  prompt: 'prompt', raw_output: null, ground_truth: 'answer', latency_ms: 42,
  model_version: 'model', prompt_tokens: 3, completion_tokens: null,
  total_tokens: 3, calculated_cost_usd: '0.012300',
  parsed_metrics: { factuality: 4, extra: [true, null] },
  created_at: new Date('2025-01-02T03:04:05.000Z'),
}
const jsonRow = { ...row, created_at: row.created_at.toISOString() }
const queries: Array<{ sql: string, params: unknown[] | undefined }> = []
const query = (async (sql: string, params?: unknown[]) => {
  queries.push({ sql, params })
  if (params?.[0] === 'broken') throw new Error('private database detail')
  return { rows: [row] }
}) as unknown as typeof safeQuery

const rpcHandler = createRpcHandler(category => getEvaluations(category, query))
const server = createServer((req, res) => void handleNodeRpc(req, res, rpcHandler))
let url: string
const previousKeys = process.env.COMPOSER_RPC_ACCEPTED_KEYS

before(async () => {
  process.env.COMPOSER_RPC_ACCEPTED_KEYS = JSON.stringify(['test-service-key'])
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert(address && typeof address !== 'string')
  url = `http://127.0.0.1:${address.port}`
})

after(async () => {
  if (previousKeys === undefined) delete process.env.COMPOSER_RPC_ACCEPTED_KEYS
  else process.env.COMPOSER_RPC_ACCEPTED_KEYS = previousKeys
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})

test('real RPC client, HTTP adapter and proxy preserve JSON rows and category filtering', async () => {
  const client = makeClient(evaluationContract, url, { serviceKey: 'test-service-key' })
  const result = await proxyEvaluations(new Request('http://dashboard/api/v1/evaluations?category=Safety%20%26%20Trust&ignored=1'), client)
  assert.equal(result.status, 200)
  assert.deepEqual(await result.json(), [jsonRow])
  assert.match(queries.at(-1)!.sql, /WHERE category = \$1/)
  assert.deepEqual(queries.at(-1)!.params, ['Safety & Trust'])
  assert.match(queries.at(-1)!.sql, /ORDER BY created_at ASC LIMIT 200/)

  await client.getEvaluations({})
  assert.doesNotMatch(queries.at(-1)!.sql, /WHERE category/)
  assert.deepEqual(queries.at(-1)!.params, [])
})

test('database and transport failures become safe browser errors', async () => {
  const client = makeClient(evaluationContract, url, { serviceKey: 'test-service-key' })
  const result = await proxyEvaluations(new Request('http://dashboard/api/v1/evaluations?category=broken'), client)
  assert.equal(result.status, 500)
  assert.deepEqual(await result.json(), { error: 'Internal Database Retrieval Failure' })
  const failed = await proxyEvaluations(new Request('http://dashboard/api/v1/evaluations'), {
    getEvaluations: async () => { throw new Error('private transport detail') },
  })
  assert.equal(failed.status, 500)
  assert.deepEqual(await failed.json(), { error: 'Internal Database Retrieval Failure' })
})

test('service key and schemas are enforced by the real RPC server', async () => {
  const post = (body: unknown, key?: string) => fetch(`${url}/rpc/getEvaluations`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': crypto.randomUUID(),
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify(body),
  })
  const count = queries.length
  assert.equal((await post({})).status, 401)
  assert.equal((await post({}, 'wrong-key')).status, 401)
  assert.equal((await post({ category: 123 }, 'test-service-key')).status, 400)
  assert.equal(queries.length, count)
  const invalid = await evaluationsOutput['~standard'].validate({
    ok: true, rows: [{ ...jsonRow, created_at: 123 }],
  })
  assert(invalid.issues)
})

test('invalid handler output is rejected rather than sent to a client', async () => {
  const invalidHandler = createRpcHandler(async () => ({
    ok: true, rows: [{ ...jsonRow, id: 'not a number' }],
  }) as unknown as ReturnType<typeof getEvaluations>)
  const response = await invalidHandler(new Request(`${url}/rpc/getEvaluations`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer test-service-key',
      'content-type': 'application/json',
      'idempotency-key': crypto.randomUUID(),
    },
    body: '{}',
  }))
  assert.equal(response.status, 500)
  assert.deepEqual(await response.json(), { error: 'Internal server error' })
})
