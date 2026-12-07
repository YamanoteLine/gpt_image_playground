import { useEffect, useMemo, useRef, useState } from 'react'
import { useCloseOnEscape } from '../hooks/useCloseOnEscape'
import { usePreventBackgroundScroll } from '../hooks/usePreventBackgroundScroll'
import { getPromptSuccessStats } from '../lib/promptSuccessStats'
import { isPrivacyHiddenTask } from '../lib/privacyMode'
import { getGeneratedImageCount, isGalleryTask, isGalleryTaskViewed } from '../lib/taskState'
import { editOutputs, removeTask, reuseConfig, useStore } from '../store'
import TaskCard from './TaskCard'
import type { TaskRecord } from '../types'

const PAGE_SIZE = 24
const EMPTY_TASKS: TaskRecord[] = []
const EMPTY_TASK_IDS: string[] = []

export default function SamePromptTasksWindow() {
  const prompt = useStore((state) => state.samePromptWindowPrompt)
  const setPrompt = useStore((state) => state.setSamePromptWindowPrompt)
  const detailTaskId = useStore((state) => prompt === null ? null : state.detailTaskId)
  const setDetailTaskId = useStore((state) => state.setDetailTaskId)
  const tasks = useStore((state) => prompt === null ? EMPTY_TASKS : state.tasks)
  const privacyMode = useStore((state) => prompt === null ? null : state.privacyMode)
  const selectedTaskIds = useStore((state) => prompt === null ? EMPTY_TASK_IDS : state.selectedTaskIds)
  const setConfirmDialog = useStore((state) => state.setConfirmDialog)
  const toggleTaskSelection = useStore((state) => state.toggleTaskSelection)
  const galleryViewedBaselineAt = useStore((state) => prompt === null ? null : state.galleryViewedBaselineAt)
  const listRef = useRef<HTMLDivElement>(null)
  const modalRef = useRef<HTMLElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const [page, setPage] = useState(1)
  const promptTasks = useMemo(() => prompt === null ? [] : tasks
    .filter((task) => task.prompt === prompt && (!privacyMode || !isPrivacyHiddenTask(privacyMode, task)))
    .sort((a, b) => b.createdAt - a.createdAt), [tasks, prompt, privacyMode])
  const promptStats = useMemo(() => prompt === null ? undefined : getPromptSuccessStats(promptTasks).get(prompt), [promptTasks, prompt])
  const pageCount = Math.max(1, Math.ceil(promptTasks.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const visibleTasks = promptTasks.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)

  useEffect(() => setPage((current) => Math.min(current, pageCount)), [pageCount])

  const goToPage = (nextPage: number) => {
    setPage(Math.max(1, Math.min(pageCount, nextPage)))
    listRef.current?.scrollTo({ top: 0 })
  }

  useCloseOnEscape(prompt !== null, () => {
    if (detailTaskId) {
      setDetailTaskId(null)
      return
    }
    setPrompt(null)
  })
  usePreventBackgroundScroll(prompt !== null, modalRef)

  useEffect(() => {
    if (prompt !== null) {
      setPage(1)
      listRef.current?.scrollTo({ top: 0 })
      closeButtonRef.current?.focus()
    }
  }, [prompt])

  if (prompt === null) return null

  return (
    <div
      className="fixed inset-0 z-[45] flex items-center justify-center bg-black/35 p-2 backdrop-blur-md sm:p-4"
      data-no-drag-select
      onClick={(event) => {
        if (event.target === event.currentTarget) setPrompt(null)
      }}
    >
      <section
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="相同 Prompt 的任务"
        data-gallery-delete-scope
        className="flex h-[min(92vh,920px)] w-[min(96vw,1280px)] min-w-0 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-gray-50 shadow-[0_20px_80px_rgba(15,23,42,0.3)] dark:border-white/[0.1] dark:bg-gray-950 dark:shadow-black/60"
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return
          const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])'))
          if (!focusable.length) return
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex shrink-0 items-center gap-3 border-b border-gray-200 bg-white/90 px-4 py-3 backdrop-blur-xl dark:border-white/[0.08] dark:bg-gray-900/90 sm:px-5">
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">相同 Prompt</span>
              <span className="text-xs text-gray-500 dark:text-gray-400">{promptTasks.length} 个任务</span>
              {promptStats?.successRate !== null && promptStats?.successRate !== undefined ? (
                <span className="text-xs font-medium text-gray-600 dark:text-gray-300">
                  成功率 <strong className="text-emerald-600 dark:text-emerald-400">{Math.round(promptStats.successRate * 100)}%</strong>
                  <span className="ml-1 text-gray-400 dark:text-gray-500">成功 {promptStats.successes} · 失败 {promptStats.failures}</span>
                </span>
              ) : (
                <span className="text-xs text-gray-400 dark:text-gray-500">暂无已结束的请求</span>
              )}
            </span>
            <span className="mt-1 block line-clamp-2 break-all text-xs leading-5 text-gray-500 dark:text-gray-400" title={prompt}>
              {prompt || '（无提示词）'}
            </span>
          </span>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={() => setPrompt(null)}
            className="shrink-0 rounded-lg p-2 text-gray-400 transition hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-white/[0.08] dark:hover:text-gray-200"
            aria-label="关闭相同 Prompt 窗口"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </header>
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 sm:p-3">
          {promptTasks.length ? (
            <div className="flex flex-wrap justify-center gap-4">
              {visibleTasks.map((task) => (
                <div key={task.id} className="w-full sm:w-[calc(50%-8px)] lg:w-[calc(33.333%-11px)]">
                  <TaskCard
                    task={task}
                    isUnviewed={isGalleryTask(task) && task.status === 'done' && getGeneratedImageCount(task) > 0 && !isGalleryTaskViewed(task, galleryViewedBaselineAt)}
                    onReuse={() => { void reuseConfig(task) }}
                    onEditOutputs={() => editOutputs(task)}
                    onDelete={() => setConfirmDialog({
                      title: '删除任务',
                      message: '确定要删除这个任务吗？关联的图片资源也会被清理（如果没有其他任务引用）。',
                      action: () => removeTask(task),
                    })}
                    onClick={(event) => {
                      if ('metaKey' in event && (event.metaKey || event.ctrlKey)) {
                        toggleTaskSelection(task.id)
                        return
                      }
                      setDetailTaskId(task.id)
                    }}
                    isSelected={selectedTaskIds.includes(task.id)}
                    enableSamePromptSearch
                    onOpenSamePrompt={setPrompt}
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="flex h-full min-h-48 items-center justify-center text-sm text-gray-500 dark:text-gray-400">
              没有找到相同 Prompt 的任务
            </div>
          )}
        </div>
        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-gray-200 bg-white/90 px-3 py-2 text-[11px] text-gray-400 dark:border-white/[0.08] dark:bg-gray-900/90 dark:text-gray-500 sm:px-5">
          <span className="hidden sm:inline">卡片支持画廊中的任务操作</span>
          <span className="flex items-center gap-2">
            <button type="button" disabled={currentPage <= 1} onClick={() => goToPage(currentPage - 1)} className="rounded-md px-2 py-1 hover:bg-gray-100 disabled:opacity-40 dark:hover:bg-white/[0.06]">上一页</button>
            <span>{currentPage} / {pageCount} · 每页 {PAGE_SIZE} 个</span>
            <button type="button" disabled={currentPage >= pageCount} onClick={() => goToPage(currentPage + 1)} className="rounded-md px-2 py-1 hover:bg-gray-100 disabled:opacity-40 dark:hover:bg-white/[0.06]">下一页</button>
          </span>
          <span className="hidden sm:inline">详情关闭后弹窗仍保留</span>
        </footer>
      </section>
    </div>
  )
}
