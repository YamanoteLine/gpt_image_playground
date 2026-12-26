import { createPortal } from 'react-dom'
import { useEffect, useMemo, useState } from 'react'
import { useDialogLayer } from '../hooks/useDialogLayer'
import { getPromptStatistics } from '../lib/promptStatistics'
import { markTaskViewed, removeTask, reuseConfig, editOutputs, useStore } from '../store'
import { useVisibleTasks } from '../hooks/usePrivacyMode'
import { t, useLanguage } from '../lib/i18n'
import TaskCard from './TaskCard'
import { CloseIcon } from './icons'

export default function SamePromptModal({ prompt, onClose }: { prompt: string; onClose: () => void }) {
  useLanguage()
  const tasks = useVisibleTasks()
  const setDetailTaskId = useStore((state) => state.setDetailTaskId)
  const setConfirmDialog = useStore((state) => state.setConfirmDialog)
  const layer = useDialogLayer(onClose, 'app-dialogs', true)
  const matches = useMemo(() => tasks.filter((task) => task.prompt === prompt).sort((a, b) => b.createdAt - a.createdAt), [tasks, prompt])
  const [page, setPage] = useState(0)
  const pageSize = 24
  const pageCount = Math.max(1, Math.ceil(matches.length / pageSize))
  const pageTasks = matches.slice(page * pageSize, (page + 1) * pageSize)
  const stats = getPromptStatistics(tasks, prompt)

  useEffect(() => {
    setPage((value) => Math.min(value, pageCount - 1))
  }, [pageCount])

  return createPortal((
    <div className="modal-shell backdrop-blur-sm" onClick={onClose}>
      <div className="modal-backdrop" />
      <section role="dialog" aria-modal="true" aria-label={t('taskCard.samePrompt')} className="modal-panel relative z-10 flex max-h-[min(88vh,60rem)] w-[min(96vw,78rem)] flex-col overflow-hidden p-4 sm:p-6" onClick={(event) => event.stopPropagation()}>
        <header className="mb-4 flex shrink-0 items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-fg">{t('taskCard.samePrompt')}</h2>
            <p className="mt-1 text-sm text-fg-muted">{stats.rate == null ? t('taskCard.promptRateUnavailable') : t('taskCard.promptSuccessRate', { rate: Math.round(stats.rate * 100), successes: stats.successes, failures: stats.failures })}</p>
          </div>
          <button type="button" aria-label={t('common.close')} className="rounded-lg p-2 text-fg-muted hover:bg-fill hover:text-fg" onClick={onClose}><CloseIcon className="h-5 w-5" /></button>
        </header>
        <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {pageTasks.map((task) => (
              <TaskCard
                key={task.id}
                task={task}
                onReuse={() => reuseConfig(task)}
                onEditOutputs={() => editOutputs(task)}
                onDelete={() => setConfirmDialog({ title: t('common.deleteTask'), message: t('common.deleteThisTaskImagesUsedOnlyBy'), tone: 'danger', action: () => removeTask(task) })}
                onClick={() => { if (task.status === 'done') markTaskViewed(task.id); setDetailTaskId(task.id, { type: 'gallery' }) }}
              />
            ))}
          </div>
        </div>
        {pageCount > 1 && (
          <nav className="mt-4 flex shrink-0 items-center justify-center gap-3 text-sm">
            <button type="button" className="rounded-lg px-3 py-1.5 text-fg-muted hover:bg-fill disabled:opacity-40" disabled={page === 0} onClick={() => setPage((value) => value - 1)}>‹</button>
            <span className="text-fg-muted">{page + 1} / {pageCount}</span>
            <button type="button" className="rounded-lg px-3 py-1.5 text-fg-muted hover:bg-fill disabled:opacity-40" disabled={page === pageCount - 1} onClick={() => setPage((value) => value + 1)}>›</button>
          </nav>
        )}
      </section>
    </div>
  ), layer)
}
