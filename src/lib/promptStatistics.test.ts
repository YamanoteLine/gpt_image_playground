import { describe, expect, it } from 'vitest'
import type { TaskRecord } from '../types'
import { getPromptStatistics, getPromptStatisticsByPrompt } from './promptStatistics'

const task = (overrides: Partial<TaskRecord>): TaskRecord => ({
  id: overrides.id ?? 'task',
  prompt: overrides.prompt ?? 'same prompt',
  inputImageIds: [],
  outputImages: [],
  status: overrides.status ?? 'done',
  error: null,
  createdAt: overrides.createdAt ?? 1,
  startedAt: overrides.startedAt ?? 1,
  finishedAt: overrides.finishedAt ?? 2,
  elapsed: 1,
  params: {} as TaskRecord['params'],
  ...overrides,
})

describe('prompt statistics', () => {
  it('保留成功任务之前自动重试产生的失败次数', () => {
    const tasks = [
      task({ id: 'success', autoRetryFailures: 2 }),
      task({ id: 'failure', status: 'error', finishedAt: 3, autoRetryFailures: 1 }),
      task({ id: 'running', status: 'running', finishedAt: null, autoRetryFailures: 4 }),
    ]

    expect(getPromptStatistics(tasks, 'same prompt')).toEqual({ successes: 1, failures: 3, rate: 0.25 })
    expect(getPromptStatisticsByPrompt(tasks).get('same prompt')).toEqual({ successes: 1, failures: 3, rate: 0.25 })
  })
})
