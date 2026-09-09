import {
  beforeEach,
  describe,
  expect,
  it,
  jest
} from '@jest/globals'
import OpenAI from 'openai'
import { judgeResults } from '../pipeline/judge'
import { safeQuery } from '../lib/dbPool'
import { ModelOutput } from '../lib/types'

const mockCompletionCreate = jest.fn(async (_request: unknown) => ({
  choices: [
    {
      message: {
        content: JSON.stringify({
          factuality: 5,
          citation: 4,
          formatting: 3
        })
      }
    }
  ]
}))

jest.mock('openai', () => ({
  __esModule: true,
  default: jest.fn()
}))

jest.mock('../lib/dbPool', () => ({
  __esModule: true,
  safeQuery: jest.fn(),
  initializeDatabaseSchema: jest.fn()
}))

const MockedOpenAI =
  OpenAI as jest.MockedClass<typeof OpenAI>

const mockedSafeQuery =
  jest.mocked(safeQuery)

const fakeKeys = {
  TAVILY_API_KEY: 'test-tavily-key',
  OPENROUTER_API_KEY: 'test-openrouter-key',
  GEMINI_API_KEY: 'test-gemini-key',
  OPENAI_API_KEY: 'test-openai-key',
}

describe('⚖️ Production LLM-as-a-Judge Handler Suite', () => {
  beforeEach(() => {
    jest.clearAllMocks()

    mockCompletionCreate.mockImplementation(async (_request: unknown) => ({
      choices: [
        {
          message: {
            content: JSON.stringify({
              factuality: 5,
              citation: 4,
              formatting: 3
            })
          }
        }
      ]
    }))

    MockedOpenAI.mockImplementation((() => ({
      chat: {
        completions: {
          create: mockCompletionCreate
        }
      }
    })) as any)

    mockedSafeQuery.mockResolvedValue({
      command: 'INSERT',
      rowCount: 1,
      oid: 0,
      rows: [],
      fields: []
    })
  })

  it('processes and saves valid judge scores', async () => {
    const results =  [
      {
        task_id: 'task_1_01',
        category: 'Testing',
        model_name: 'test-model',
        prompt: 'Test prompt',
        raw_output: 'Test model output',
        ground_truth: 'Expected answer',
        latency_ms: 100
      }
    ]

    const result = await judgeResults(
      fakeKeys,
      'test-execution-123',
      results
    )

    expect(result).toEqual({
      execution_id: 'test-execution-123',
      status: 'SUCCESS',
      count: 1
    })

    expect(MockedOpenAI).toHaveBeenCalledTimes(1)

    expect(MockedOpenAI).toHaveBeenCalledWith({
      apiKey: 'test-openrouter-key',
      baseURL: 'https://openrouter.ai/api/v1'
    })

    expect(mockCompletionCreate).toHaveBeenCalledTimes(1)

    expect(mockCompletionCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gpt-4o',
        messages: expect.any(Array),
        response_format: expect.any(Object)
      })
    )

    expect(mockedSafeQuery).toHaveBeenCalledTimes(2)

    expect(mockedSafeQuery).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining(
        'INSERT INTO evaluation_batches'
      ),
      [
        'test-execution-123',
        'evaluation-harness',
        'test',
        1
      ]
    )

    expect(mockedSafeQuery).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining(
        'INSERT INTO evaluation_results'
      ),
      [
        'test-execution-123',
        'task_1_01',
        'Testing',
        'Test prompt',
        'Test model output',
        'Expected answer',
        100,
        JSON.stringify({
          factuality: 5,
          citation: 4,
          formatting: 3
        }),
        'test-model'
      ]
    )
  })
})
