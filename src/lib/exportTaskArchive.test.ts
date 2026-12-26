import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  buildTaskArchive: vi.fn(),
  saveFile: vi.fn(),
}))

vi.mock('./taskArchive', () => ({ buildTaskArchive: mocks.buildTaskArchive }))
vi.mock('./saveFile', () => ({ saveFile: mocks.saveFile }))

import { exportTaskArchive } from './exportTaskArchive'

describe('task archive export', () => {
  it('saves the offline archive as a ZIP file', async () => {
    const tasks = [] as Parameters<typeof exportTaskArchive>[0]
    const blob = new Blob(['archive'], { type: 'application/zip' })
    mocks.buildTaskArchive.mockResolvedValue({ blob })
    mocks.saveFile.mockResolvedValue('archive.zip')

    await exportTaskArchive(tasks)

    expect(mocks.buildTaskArchive).toHaveBeenCalledWith(tasks, expect.objectContaining({
      signal: expect.any(AbortSignal),
      onProgress: expect.any(Function),
    }))
    expect(mocks.saveFile).toHaveBeenCalledWith(blob, expect.stringMatching(/\.zip$/), expect.objectContaining({
      signal: expect.any(AbortSignal),
      onProgress: expect.any(Function),
    }))
  })
})
