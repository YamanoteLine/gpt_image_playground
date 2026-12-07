import { useEffect, useRef, useState, type DragEvent } from 'react'
import { copyTextToClipboard, getClipboardFailureMessage } from '../lib/clipboard'
import { readImageMetadata, type ImageMetadata } from '../lib/imageMetadata'
import { useStore } from '../store'
import { ArrowDownIcon, CopyIcon, ImageMetadataIcon, ImportIcon } from './icons'

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`
}

function getFileFormat(file: File, isPng: boolean) {
  if (isPng) return 'PNG'
  const extension = file.name.split('.').pop()?.toUpperCase()
  return extension && extension !== file.name.toUpperCase() ? extension : file.type || '图像'
}

function getColorType(colorType: number | null) {
  if (colorType === null) return null
  return ({ 0: '灰度', 2: 'RGB', 3: '索引色', 4: '灰度 + Alpha', 6: 'RGBA' } as Record<number, string>)[colorType] ?? `类型 ${colorType}`
}

function DetailRow({ label, value }: { label: string; value: string | number | null | undefined }) {
  if (value === null || value === undefined || value === '') return null
  return (
    <div className="flex items-start justify-between gap-4 border-b border-gray-100 py-3 last:border-0 dark:border-white/[0.06]">
      <dt className="shrink-0 text-sm text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className="min-w-0 break-all text-right text-sm font-medium text-gray-800 dark:text-gray-200">{value}</dd>
    </div>
  )
}

export default function MetadataViewer({ onClose }: { onClose: () => void }) {
  const showToast = useStore((state) => state.showToast)
  const inputRef = useRef<HTMLInputElement>(null)
  const requestIdRef = useRef(0)
  const [file, setFile] = useState<File | null>(null)
  const [metadata, setMetadata] = useState<ImageMetadata | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewDimensions, setPreviewDimensions] = useState<{ width: number; height: number } | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  useEffect(() => () => {
    requestIdRef.current += 1
  }, [])

  const loadFile = async (nextFile: File | undefined) => {
    if (!nextFile) return
    const looksLikeImage = nextFile.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|bmp|tiff?)$/i.test(nextFile.name)
    if (!looksLikeImage) {
      showToast('请选择图像文件', 'warning')
      return
    }

    const requestId = ++requestIdRef.current
    setFile(nextFile)
    setMetadata(null)
    setPreviewDimensions(null)
    setError(null)
    setIsLoading(true)
    try {
      const result = await readImageMetadata(nextFile)
      if (requestId === requestIdRef.current) setMetadata(result)
    } catch (cause) {
      if (requestId === requestIdRef.current) {
        setError(cause instanceof Error ? cause.message : '读取图像元数据失败')
      }
    } finally {
      if (requestId === requestIdRef.current) setIsLoading(false)
    }
  }

  const handleCopy = async () => {
    if (!metadata?.prompt) return
    try {
      await copyTextToClipboard(metadata.prompt)
      showToast('Prompt 已复制', 'success')
    } catch (cause) {
      showToast(getClipboardFailureMessage('复制 Prompt 失败', cause), 'error')
    }
  }

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    setIsDragging(false)
    void loadFile(event.dataTransfer.files[0])
  }

  const imageWidth = metadata?.width ?? previewDimensions?.width ?? null
  const imageHeight = metadata?.height ?? previewDimensions?.height ?? null

  return (
    <main
      data-metadata-viewer
      className="safe-area-x mx-auto min-h-[calc(100vh-var(--header-height,72px))] max-w-7xl pb-12 pt-8 sm:pt-10"
      onDragEnter={(event) => {
        if (Array.from(event.dataTransfer.types).includes('Files')) setIsDragging(true)
      }}
      onDragOver={(event) => {
        if (Array.from(event.dataTransfer.types).includes('Files')) {
          event.preventDefault()
          setIsDragging(true)
        }
      }}
      onDragLeave={(event) => {
        const relatedTarget = event.relatedTarget
        if (!(relatedTarget instanceof Node) || !event.currentTarget.contains(relatedTarget)) setIsDragging(false)
      }}
      onDrop={handleDrop}
    >
      <div className="mx-auto max-w-6xl">
        <div className="mb-7 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-sm font-medium text-blue-600 dark:text-blue-400">
              <ImageMetadataIcon className="h-4 w-4" />
              图像工具
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-100 sm:text-3xl">元数据查看器</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-gray-500 dark:text-gray-400">
              拖入图像，查看尺寸与嵌入的生成 Prompt。图像只在本地浏览器中读取，不会上传。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex w-fit items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm font-medium text-gray-600 shadow-sm transition-colors hover:bg-gray-50 dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-gray-300 dark:hover:bg-white/[0.08]"
          >
            <ArrowDownIcon className="h-4 w-4 rotate-90" />
            返回工作区
          </button>
        </div>

        {!file ? (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className={`group flex min-h-[360px] w-full flex-col items-center justify-center rounded-3xl border-2 border-dashed px-6 py-12 text-center transition-colors sm:min-h-[440px] ${isDragging ? 'border-blue-400 bg-blue-50/80 dark:border-blue-400 dark:bg-blue-500/[0.08]' : 'border-gray-200 bg-white/70 hover:border-blue-300 hover:bg-blue-50/40 dark:border-white/[0.1] dark:bg-white/[0.02] dark:hover:border-blue-500/50 dark:hover:bg-blue-500/[0.04]'}`}
          >
            <span className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 transition-transform group-hover:scale-105 dark:bg-blue-500/10 dark:text-blue-400">
              <ImportIcon className="h-8 w-8" />
            </span>
            <span className="text-lg font-semibold text-gray-800 dark:text-gray-100">拖拽图像到这里</span>
            <span className="mt-2 text-sm text-gray-500 dark:text-gray-400">或点击选择文件 · 支持 PNG、JPEG、WebP 等常见格式</span>
            <span className="mt-6 rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white transition-colors group-hover:bg-blue-600 dark:bg-white dark:text-gray-900 dark:group-hover:bg-blue-500 dark:group-hover:text-white">
              选择图像
            </span>
          </button>
        ) : (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
            <section className="overflow-hidden rounded-3xl border border-gray-200 bg-white shadow-sm dark:border-white/[0.08] dark:bg-gray-900/60">
              <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-4 dark:border-white/[0.06]">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold text-gray-800 dark:text-gray-100" title={file.name}>{file.name}</h3>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{formatBytes(file.size)} · {getFileFormat(file, metadata?.format === 'PNG')}</p>
                </div>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="shrink-0 rounded-lg px-3 py-2 text-sm font-medium text-blue-600 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-500/10"
                >
                  更换图像
                </button>
              </div>
              <div className="flex min-h-[300px] items-center justify-center bg-[linear-gradient(45deg,#f3f4f6_25%,transparent_25%),linear-gradient(-45deg,#f3f4f6_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#f3f4f6_75%),linear-gradient(-45deg,transparent_75%,#f3f4f6_75%)] bg-[length:24px_24px] bg-[position:0_0,0_12px,12px_-12px,-12px_0] p-4 dark:bg-[linear-gradient(45deg,#111827_25%,transparent_25%),linear-gradient(-45deg,#111827_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#111827_75%),linear-gradient(-45deg,transparent_75%,#111827_75%)] sm:min-h-[440px]">
                {previewUrl && <img src={previewUrl} alt={file.name} onLoad={(event) => setPreviewDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} className="max-h-[65vh] max-w-full rounded-lg object-contain shadow-md" />}
              </div>
              <div className="grid grid-cols-2 gap-px border-t border-gray-100 bg-gray-100 dark:border-white/[0.06] dark:bg-white/[0.06]">
                <div className="bg-white px-5 py-3.5 dark:bg-gray-900/80">
                  <p className="text-xs text-gray-500 dark:text-gray-400">图像尺寸</p>
                  <p className="mt-1 text-sm font-semibold text-gray-800 dark:text-gray-200">{imageWidth && imageHeight ? `${imageWidth} × ${imageHeight}` : '读取中…'}</p>
                </div>
                <div className="bg-white px-5 py-3.5 dark:bg-gray-900/80">
                  <p className="text-xs text-gray-500 dark:text-gray-400">文件大小</p>
                  <p className="mt-1 text-sm font-semibold text-gray-800 dark:text-gray-200">{formatBytes(file.size)}</p>
                </div>
              </div>
            </section>

            <section className="rounded-3xl border border-gray-200 bg-white p-5 shadow-sm dark:border-white/[0.08] dark:bg-gray-900/60 sm:p-6">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">图像信息</h3>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">从文件本身读取，不会修改图像</p>
                </div>
                {isLoading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-500 border-r-transparent" aria-label="正在读取" />}
              </div>

              {error && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/[0.08] dark:text-red-300">{error}</div>}

              <dl className="mb-5 divide-y divide-gray-100 rounded-2xl border border-gray-100 px-4 dark:divide-white/[0.06] dark:border-white/[0.06]">
                <DetailRow label="格式" value={getFileFormat(file, metadata?.format === 'PNG')} />
                <DetailRow label="尺寸" value={imageWidth && imageHeight ? `${imageWidth} × ${imageHeight} px` : null} />
                <DetailRow label="位深" value={metadata?.bitDepth ? `${metadata.bitDepth} bit` : null} />
                <DetailRow label="颜色类型" value={getColorType(metadata?.colorType ?? null)} />
                <DetailRow label="创建工具" value={metadata?.creatorTool} />
                <DetailRow label="作者" value={metadata?.creator} />
                <DetailRow label="元数据日期" value={metadata?.createdAt} />
                <DetailRow label="文件修改时间" value={new Date(file.lastModified).toLocaleString()} />
              </dl>

              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">生成 Prompt</h3>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">完整文本保存在 PNG 的 XMP 元数据中</p>
                </div>
                {metadata?.prompt && (
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700"
                  >
                    <CopyIcon className="h-3.5 w-3.5" />
                    复制 Prompt
                  </button>
                )}
              </div>
              {metadata?.prompt ? (
                <pre className="max-h-[min(42vh,480px)] overflow-auto whitespace-pre-wrap break-words rounded-2xl border border-gray-100 bg-gray-50 px-4 py-4 font-sans text-sm leading-6 text-gray-700 dark:border-white/[0.06] dark:bg-black/20 dark:text-gray-300">{metadata.prompt}</pre>
              ) : (
                <div className="rounded-2xl border border-dashed border-gray-200 bg-gray-50/70 px-4 py-5 text-sm leading-6 text-gray-500 dark:border-white/[0.1] dark:bg-white/[0.02] dark:text-gray-400">
                  {isLoading
                    ? '正在读取元数据…'
                    : metadata?.format === 'PNG'
                    ? '这张 PNG 中没有找到 XMP Prompt。新版本生成并下载的图像会将完整 Prompt 写入元数据。'
                    : '当前仅从 PNG 的 XMP 元数据读取 Prompt；此图像格式仍可预览并查看基本尺寸信息。'}
                </div>
              )}

              {metadata?.textEntries && metadata.textEntries.length > 0 && (
                <details className="mt-4 rounded-xl border border-gray-100 px-4 py-3 dark:border-white/[0.06]">
                  <summary className="cursor-pointer text-sm font-medium text-gray-700 dark:text-gray-300">其他文本元数据（{metadata.textEntries.length}）</summary>
                  <div className="mt-3 space-y-3">
                    {metadata.textEntries.map((entry, index) => (
                      <div key={`${entry.keyword}-${index}`}>
                        <p className="text-xs font-semibold text-gray-500 dark:text-gray-400">{entry.keyword}</p>
                        <pre className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-gray-700 dark:text-gray-300">{entry.value}</pre>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </section>
          </div>
        )}
      </div>

      {isDragging && (
        <div className="pointer-events-none fixed inset-0 z-[100] flex items-center justify-center bg-blue-600/10 p-6 backdrop-blur-[2px]">
          <div className="rounded-3xl border-2 border-dashed border-blue-500 bg-white/95 px-10 py-8 text-center shadow-2xl dark:bg-gray-900/95">
            <ImportIcon className="mx-auto mb-3 h-10 w-10 text-blue-600 dark:text-blue-400" />
            <p className="text-lg font-semibold text-gray-900 dark:text-white">松开以查看图像元数据</p>
          </div>
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          void loadFile(event.currentTarget.files?.[0])
          event.currentTarget.value = ''
        }}
      />
    </main>
  )
}
