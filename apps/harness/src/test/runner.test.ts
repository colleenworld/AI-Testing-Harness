import {
  beforeEach,
  describe,
  expect,
  jest,
  test
} from '@jest/globals'
import OpenAI from 'openai'
import { runEvaluations, RunnerResult } from '../pipeline/runner'
import { safeQuery } from '../lib/dbPool'
import { ModelOutput } from '../lib/types'
const fakeKeys = {
  TAVILY_API_KEY: 'test-tavily-key',
  OPENROUTER_API_KEY: 'test-openrouter-key',
  GEMINI_API_KEY: 'test-gemini-key',
  OPENAI_API_KEY: 'test-openai-key',
}
const mockOpenRouterCreate = jest.fn(
  async () => ({
    choices: [
      {
        message: {
          content: 'Mock OpenRouter response'
        }
      }
    ]
  })
)

jest.mock('../lib/dbPool', () => ({
  __esModule: true,
  safeQuery: jest.fn(),
  initializeDatabaseSchema: jest.fn()
}))

jest.mock('openai', () => ({
  __esModule: true,
  default: jest.fn()
}))

const mockedSafeQuery =
  safeQuery as jest.MockedFunction<typeof safeQuery>

const MockedOpenAI =
  OpenAI as jest.MockedClass<typeof OpenAI>

describe('🤖 Production Parallel Model Runner Suite', () => {
  beforeEach(() => {
    jest.clearAllMocks()

    mockOpenRouterCreate.mockImplementation(async () => ({
      choices: [
        {
          message: {
            content: 'Mock OpenRouter response'
          }
        }
      ]
    }))

    MockedOpenAI.mockImplementation((() => ({
      chat: {
        completions: {
          create: mockOpenRouterCreate
        }
      }
    })) as any)

    mockedSafeQuery.mockResolvedValue({
      command: 'SELECT',
      rowCount: 1,
      oid: 0,
      fields: [],
      rows: [
        {
          task_id: 'task_1_01',
          category: 'Testing',
          prompt: 'Concurrency Test Prompt',
          dynamic_ground_truth: 'Verified Ground Truth Context'
        }
      ]
    })
  })

  test('maps database tasks to all configured model providers', async () => {
    const execution_id ='run-sync-test'

    const result = await runEvaluations(
      fakeKeys,
      execution_id
    ) as RunnerResult

    expect(result.execution_id).toBe('run-sync-test')
    expect(result.attempted).toBe(4)
    expect(result.completed).toBe(4)
    expect(result.results).toHaveLength(4)

    expect(mockedSafeQuery).toHaveBeenCalledWith(
      expect.stringContaining('FROM golden_tasks'),
      [ 10 ]
    )

    expect(MockedOpenAI).toHaveBeenCalledTimes(1)
    expect(MockedOpenAI).toHaveBeenCalledWith({
      apiKey: 'test-openrouter-key',
      baseURL: 'https://openrouter.ai/api/v1'
    })

    expect(mockOpenRouterCreate).toHaveBeenCalledTimes(4)

    const outputs = result.results.map(
      (item: ModelOutput) => item.raw_output
    )

    expect(outputs).toHaveLength(4)

    expect(
      outputs.filter(
        output => output === 'Mock OpenRouter response'
      )
    ).toHaveLength(4)

    expect(
      outputs.some(output => output.includes('Error:'))
    ).toBe(false)
  })
})
