import { describe, expect, it } from 'vitest'
import { getTaskOutputImageZipEntries } from './downloadImages'

describe('批量图像下载文件名', () => {
  it('按图片所属任务的提示词命名，并为同批文件编号', () => {
    const entries = getTaskOutputImageZipEntries([
      { id: 'task-a', createdAt: 1, prompt: '一只猫', outputImages: ['image-a'] },
      { id: 'task-b', createdAt: 2, prompt: '一只猫', outputImages: ['image-b', 'image-c'] },
    ], { downloadFileNameFormat: 'prompt-timestamp', downloadFileNameText: '' }, new Date(2024, 0, 2, 3, 4, 5))

    expect(entries).toEqual([
      { imageId: 'image-b', fileNameBase: '一只猫_2024-01-02_03-04-05-01', prompt: '一只猫' },
      { imageId: 'image-c', fileNameBase: '一只猫_2024-01-02_03-04-05-02', prompt: '一只猫' },
      { imageId: 'image-a', fileNameBase: '一只猫_2024-01-02_03-04-05-03', prompt: '一只猫' },
    ])
  })

  it('默认设置下保留原有按任务编号的命名', () => {
    const entries = getTaskOutputImageZipEntries([
      { id: 'task-a', createdAt: 1, prompt: '一只猫', outputImages: ['image-a', 'image-b'] },
    ])

    expect(entries.map((entry) => entry.fileNameBase)).toEqual(['task-task-a-01', 'task-task-a-02'])
    expect(entries.map((entry) => entry.prompt)).toEqual(['一只猫', '一只猫'])
  })
})
