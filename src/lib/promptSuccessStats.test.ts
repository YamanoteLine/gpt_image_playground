import { describe, expect, it } from 'vitest'
import { getPromptSuccessStats } from './promptSuccessStats'

describe('提示词成功率统计', () => {
  it('把自动重试前保留的失败次数计入同一提示词的请求次数', () => {
    const stats = getPromptSuccessStats([
      { prompt: '海边日落', status: 'done', retrySuccessCount: 1 },
      { prompt: '海边日落', status: 'running', retryFailureCount: 2 },
      { prompt: '海边日落', status: 'error', retryFailureCount: 1 },
    ]).get('海边日落')

    expect(stats).toEqual({ successes: 2, failures: 4, attempts: 6, successRate: 2 / 6 })
  })

  it('不把尚未结束或仍可恢复的任务当作失败', () => {
    const stats = getPromptSuccessStats([
      { prompt: '测试', status: 'running' },
      { prompt: '测试', status: 'error', asyncJob: { kind: 'fal', jobId: 'job', recoverable: true } },
    ]).get('测试')

    expect(stats).toEqual({ successes: 0, failures: 0, attempts: 0, successRate: null })
  })

  it('不把用户主动停止的任务计入失败', () => {
    const stats = getPromptSuccessStats([
      { prompt: '测试', status: 'error', error: '已停止生成。' },
    ]).get('测试')

    expect(stats).toEqual({ successes: 0, failures: 0, attempts: 0, successRate: null })
  })
})
