import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Load } from '@prisma/composer'
import { bootstrapService } from '@prisma/composer-prisma-cloud/testing'
import root from '../module.js'
import runner from '../scheduled-service.js'
import api from '../service.js'

test('runner boot input is readable by the shared pipeline code', async () => {
  for (const name of ['DB_URL', 'ALLOWED_ORIGIN', 'OPENROUTER_API_KEY', 'TAVILY_API_KEY']) {
    process.env[name] = 'test-only'
  }
  const graph = Load(root, { environment: { name: 'production' } })
  const binding = graph.inputBindings.find(item => item.serviceAddress === 'harness.cron.runner')!.binding
  await bootstrapService(runner, { service: { port: 3999 }, input: binding }, async () => {
    assert.equal(runner.input().enabled, true)
    assert.equal(api.input().dbUrl.expose(), 'test-only')
    assert.equal(api.input().openRouterApiKey.expose(), 'test-only')
  })
})
