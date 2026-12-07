import type { AppSettings } from '../types'

export function formatExportFileTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`
}

export function getNumberedFileNameBase(fileNameBase: string, index: number, total: number) {
  return total > 1 ? `${fileNameBase}-${String(index + 1).padStart(2, '0')}` : fileNameBase
}

export function sanitizeFileNamePart(value: string, maxLength = 120): string {
  return value.trim().replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-').replace(/\s+/g, ' ').slice(0, maxLength)
}

export function getDownloadFileNameBase(
  settings: Pick<AppSettings, 'downloadFileNameFormat' | 'downloadFileNameText'>,
  prompt: string | null | undefined,
  fallback: string,
  date = new Date(),
) {
  const format = settings.downloadFileNameFormat
  if (format === 'original') return fallback

  const timestamp = formatExportFileTime(date)
  if (format === 'prefix-timestamp' || format === 'timestamp-suffix') {
    const text = sanitizeFileNamePart(settings.downloadFileNameText)
    return format === 'prefix-timestamp'
      ? [text, timestamp].filter(Boolean).join('_')
      : [timestamp, text].filter(Boolean).join('_')
  }

  const safePrompt = prompt?.trim().replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-').replace(/\s+/g, ' ').replace(/[. ]+$/, '')
  if (!safePrompt) return fallback
  return format === 'prompt-timestamp' ? `${safePrompt}_${timestamp}` : `${timestamp}_${safePrompt}`
}
