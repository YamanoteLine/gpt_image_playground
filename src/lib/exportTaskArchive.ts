import type { TaskRecord } from '../types'
import { formatExportFileTime } from './exportFileName'
import { endDataProgress, startDataProgress, updateDataProgress } from './dataProgress'
import { saveFile } from './saveFile'
import { buildTaskArchive } from './taskArchive'

export async function exportTaskArchive(tasks: TaskRecord[]) {
  const signal = startDataProgress('export', true)
  try {
    updateDataProgress('准备任务档案')
    const { blob } = await buildTaskArchive(tasks, {
      signal,
      onProgress: (stage, done, total) => updateDataProgress(stage, done, total, 'image'),
    })
    if (signal.aborted) return null
    const fileName = `gpt-image-playground-task-archive_${formatExportFileTime(new Date())}.zip`
    updateDataProgress('保存轻量任务档案')
    return await saveFile(blob, fileName, {
      signal,
      onProgress: (written, total) => updateDataProgress('保存轻量任务档案', written, total, 'byte'),
    })
  } finally {
    endDataProgress()
  }
}
