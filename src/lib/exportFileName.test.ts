import { describe, expect, it } from 'vitest'
import { normalizeSettings } from '../store/settingsSchema'
import type { AppSettings } from '../types'
import { getDownloadFileNameBase } from './exportFileName'

const date = new Date(2024, 0, 2, 3, 4, 5)
const fallback = 'task-example'

function settings(downloadFileNameFormat: AppSettings['downloadFileNameFormat'], downloadFileNameText = '') {
  return { downloadFileNameFormat, downloadFileNameText }
}

describe('图像下载文件名', () => {
  it('规范化保存文件名设置并兼容旧配置', () => {
    expect(normalizeSettings({}).downloadFileNameFormat).toBe('original')
    expect(normalizeSettings({ downloadFileNameFormat: 'timestamp-suffix', downloadFileNameText: 'done' }))
      .toMatchObject({ downloadFileNameFormat: 'timestamp-suffix', downloadFileNameText: 'done' })
    expect(normalizeSettings({ downloadFileNameFormat: 'invalid', downloadFileNameText: 42 }))
      .toMatchObject({ downloadFileNameFormat: 'original', downloadFileNameText: '' })
  })

  it('默认保留现有文件名', () => {
    expect(getDownloadFileNameBase(settings('original'), '提示词', fallback, date)).toBe(fallback)
  })

  it.each([
    ['prefix-timestamp', '画图', '画图_2024-01-02_03-04-05'],
    ['timestamp-suffix', '完成', '2024-01-02_03-04-05_完成'],
    ['prompt-timestamp', '', '一只猫_2024-01-02_03-04-05'],
    ['timestamp-prompt', '', '2024-01-02_03-04-05_一只猫'],
  ] as const)('按 %s 方式生成文件名', (format, text, expected) => {
    expect(getDownloadFileNameBase(settings(format, text), '一只猫', fallback, date)).toBe(expected)
  })

  it('移除提示词中的文件名非法字符并保留完整提示词', () => {
    const prompt = `${'猫'.repeat(150)}:蓝色`
    expect(getDownloadFileNameBase(settings('prompt-timestamp'), prompt, fallback, date)).toBe(`${'猫'.repeat(150)}-蓝色_2024-01-02_03-04-05`)
  })

  it('没有提示词时回退到原文件名', () => {
    expect(getDownloadFileNameBase(settings('timestamp-prompt'), '', fallback, date)).toBe(fallback)
  })
})
