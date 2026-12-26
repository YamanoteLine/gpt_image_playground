import { strFromU8, unzipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PARAMS, type TaskRecord } from '../types'

const { getStoredImageRecord } = vi.hoisted(() => ({ getStoredImageRecord: vi.fn() }))

vi.mock('./imageBlob', () => ({ getStoredImageRecord }))
vi.mock('./dbTauri', () => ({ getImageFile: vi.fn() }))
vi.mock('./platform', () => ({ isTauri: false }))

import { buildTaskArchive } from './taskArchive'

function task(patch: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 'task-1',
    prompt: '一只猫\n完整提示词',
    params: DEFAULT_PARAMS,
    inputImageIds: ['missing-reference'],
    outputImages: ['missing-output'],
    remoteOutputs: [{ requestIndex: 1, url: 'https://example.invalid/private-output' }],
    status: 'done',
    error: null,
    createdAt: 1_700_000_000_000,
    startedAt: 1_700_000_001_000,
    finishedAt: 1_700_000_010_000,
    elapsed: 9_000,
    ...patch,
  }
}

describe('轻量任务档案导出', () => {
  beforeEach(() => getStoredImageRecord.mockResolvedValue(undefined))
  afterEach(() => vi.unstubAllGlobals())

  it('保存完整任务时间和 Prompt，标记缺失图像且不导出远程图片链接', async () => {
    const { blob } = await buildTaskArchive([task({ autoRetryFailures: 2 })], { exportedAt: 1_700_000_020_000 })
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()))
    const manifest = JSON.parse(strFromU8(files['manifest.json']))
    const html = strFromU8(files['index.html'])

    expect(Object.keys(files).sort()).toEqual(['index.html', 'manifest.json'])
    expect(manifest.tasks[0]).toMatchObject({
      prompt: '一只猫\n完整提示词',
      retryFailureCount: 2,
      retrySuccessCount: 0,
      currentFailure: false,
      times: {
        createdAt: { unixMs: 1_700_000_000_000, iso: '2023-11-14T22:13:20.000Z' },
        startedAt: { unixMs: 1_700_000_001_000 },
        finishedAt: { unixMs: 1_700_000_010_000 },
        elapsedMs: 9_000,
      },
      referenceImages: [{ imageId: 'missing-reference', path: null, missing: true }],
      outputs: [
        { imageId: 'missing-output', path: null, missing: true },
        { requestIndex: 1, path: null, note: '成品尚未下载到本机' },
      ],
    })
    expect(manifest.preview).toMatchObject({ maxEdge: 768, quality: 0.82, includesFullSizeOutputs: false })
    expect(JSON.stringify(manifest)).not.toContain('private-output')
    expect(html).toContain('一只猫')
    expect(html.indexOf("imageSection(card,'成品图'")).toBeLessThan(html.indexOf("imageSection(card,'参考图'"))
    expect(html).toContain('const PAGE_SIZE=30')
    expect(html).toContain('id="grid-view"')
    expect(html).toContain('id="grid-view" class="view-button" type="button" aria-pressed="true"')
    expect(html).toContain('content="dark"')
    expect(html).toContain('id="prompt-modal"')
    expect(html).toContain('retryFailureCount')
    expect(html).toContain('提示词成功率')
    expect(html).toContain('aria-modal="true"')
  })

  it('嵌入离线页面时转义 Prompt 中的 HTML 标签', async () => {
    const { blob } = await buildTaskArchive([task({ prompt: '</script><img src=x onerror=alert(1)>' })])
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()))
    const html = strFromU8(files['index.html'])

    expect(html).not.toContain('</script><img src=x')
    expect(html).toContain('\\u003c/script>')
  })

  it('统计同一完整 Prompt 的成功率，并纳入被自动重试覆盖的失败次数', async () => {
    const { blob } = await buildTaskArchive([
      task({ id: 'success', prompt: '同一个提示词', status: 'done', autoRetryFailures: 2, error: null }),
      task({ id: 'failure', prompt: '同一个提示词', status: 'error', autoRetryFailures: 1, error: '接口失败' }),
    ])
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()))
    const html = strFromU8(files['index.html'])

    expect(html).toContain("'成功 '+stats.successes+' · 失败 '+stats.failures")
    expect(html).toContain('提示词成功率')
    expect(html).toContain('retryFailureCount')
  })

  it('按图像内容哈希复用不同 ID 下重复的参考图', async () => {
    vi.stubGlobal('crypto', { subtle: { digest: vi.fn(async () => new ArrayBuffer(32)) } })
    getStoredImageRecord.mockImplementation(async (id: string) => ({
      id,
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      width: 1,
      height: 1,
    }))
    const { blob } = await buildTaskArchive([
      task({ id: 'task-a', inputImageIds: ['reference-a'], outputImages: [], remoteOutputs: [] }),
      task({ id: 'task-b', inputImageIds: ['reference-b'], outputImages: [], remoteOutputs: [] }),
    ])
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()))
    const manifest = JSON.parse(strFromU8(files['manifest.json']))
    const referencePaths = Object.keys(files).filter((path) => path.startsWith('references/'))

    expect(referencePaths).toHaveLength(1)
    expect(manifest.tasks[0].referenceImages[0].path).toBe(manifest.tasks[1].referenceImages[0].path)
  })
})
