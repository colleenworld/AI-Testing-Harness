import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isPipelineSchedulerEnabled } from '../scheduler-config.js'

test('legacy scheduler defaults on and honors an explicit override', () => {
  assert.equal(isPipelineSchedulerEnabled(undefined, undefined), true)
  assert.equal(isPipelineSchedulerEnabled('true', false), true)
  assert.equal(isPipelineSchedulerEnabled('TRUE', false), true)
  assert.equal(isPipelineSchedulerEnabled('false', false), false)
})

test('Composer-managed scheduling disables the legacy scheduler regardless of override', () => {
  for (const requested of [undefined, 'true', 'false']) {
    assert.equal(isPipelineSchedulerEnabled(requested, true), false)
  }
})
