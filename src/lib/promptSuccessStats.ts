import type { TaskRecord } from '../types'
import { AGENT_STOPPED_MESSAGE } from './taskState'

export type PromptAttempt = Pick<TaskRecord, 'prompt' | 'status'> & Partial<Pick<TaskRecord, 'error' | 'retryFailureCount' | 'retrySuccessCount' | 'asyncJob'>>

export interface PromptSuccessStats {
  successes: number
  failures: number
  attempts: number
  successRate: number | null
}

export function getPreviousFailureCount(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

export function getPreviousSuccessCount(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

export function getTaskFailureCount(task: { status: TaskRecord['status']; error?: string | null; asyncJob?: TaskRecord['asyncJob']; retryFailureCount?: number }) {
  const previousFailures = getPreviousFailureCount(task.retryFailureCount)
  return previousFailures + (task.status === 'error' && task.error !== AGENT_STOPPED_MESSAGE && !task.asyncJob?.recoverable ? 1 : 0)
}

export function getPromptSuccessStats(tasks: readonly PromptAttempt[]) {
  const stats = new Map<string, PromptSuccessStats>()
  for (const task of tasks) {
    const current = stats.get(task.prompt) ?? { successes: 0, failures: 0, attempts: 0, successRate: null }
    const previousSuccesses = getPreviousSuccessCount(task.retrySuccessCount)
    current.successes += previousSuccesses + (task.status === 'done' ? 1 : 0)
    current.failures += getTaskFailureCount(task)
    current.attempts = current.successes + current.failures
    current.successRate = current.attempts ? current.successes / current.attempts : null
    stats.set(task.prompt, current)
  }
  return stats
}
