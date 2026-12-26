import type { TaskRecord } from '../types'

function getTaskPromptFailureCount(task: TaskRecord) {
  if (task.status === 'running' || task.finishedAt == null) return 0
  return task.autoRetryFailures ?? (task.status === 'error' ? 1 : 0)
}

export function getPromptStatistics(tasks: TaskRecord[], prompt: string) {
  const matching = tasks.filter((task) => task.prompt === prompt)
  const deletedStats = matching.find((task) => task.deletedPromptStats)?.deletedPromptStats
  const successes = (deletedStats?.successes ?? 0) + matching.filter((task) => task.status === 'done' && task.finishedAt != null).length
  const failures = (deletedStats?.failures ?? 0) + matching.reduce((count, task) => count + getTaskPromptFailureCount(task), 0)
  const total = successes + failures
  return { successes, failures, rate: total ? successes / total : null }
}

export function getPromptStatisticsByPrompt(tasks: TaskRecord[]) {
  const totals = new Map<string, { successes: number; failures: number }>()
  for (const task of tasks) {
    const stats = totals.get(task.prompt) ?? { successes: 0, failures: 0 }
    if (task.deletedPromptStats) {
      stats.successes += task.deletedPromptStats.successes
      stats.failures += task.deletedPromptStats.failures
    }
    if (task.status === 'done' && task.finishedAt != null) stats.successes++
    stats.failures += getTaskPromptFailureCount(task)
    totals.set(task.prompt, stats)
  }
  return new Map(Array.from(totals, ([prompt, stats]) => {
    const total = stats.successes + stats.failures
    return [prompt, { ...stats, rate: total ? stats.successes / total : null }]
  }))
}
