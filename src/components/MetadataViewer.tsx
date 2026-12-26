import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDialogLayer } from '../hooks/useDialogLayer'
import { copyTextToClipboard, getClipboardFailureMessage } from '../lib/clipboard'
import { readImageMetadata, type ImageMetadata } from '../lib/imageMetadata'
import { t, useLanguage } from '../lib/i18n'
import { useStore } from '../store'
import { CloseIcon, CopyIcon, FolderIcon, ImageIcon, InfoCircleIcon, SpinnerIcon } from './icons'

export default function MetadataViewer({ onClose }: { onClose: () => void }) {
  useLanguage()
  const layer = useDialogLayer(onClose)
  const titleId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const previewUrl = useRef('')
  const dragDepth = useRef(0)
  const [image, setImage] = useState<{ name: string; url: string } | null>(null)
  const [metadata, setMetadata] = useState<ImageMetadata | null>(null)
  const [error, setError] = useState<'invalidImage' | 'readFailed' | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isDragging, setIsDragging] = useState(false)

  useEffect(() => () => {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
    previewUrl.current = ''
  }, [])

  const loadFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setError('invalidImage')
      return
    }

    setError(null)
    setMetadata(null)
    setIsLoading(true)
    let url = ''
    try {
      url = URL.createObjectURL(file)
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
      previewUrl.current = url
      setImage({ name: file.name, url })
      const bytes = await file.arrayBuffer()
      if (previewUrl.current !== url) return
      const parsed = readImageMetadata(new Uint8Array(bytes), file.type)
      if (parsed.width == null || parsed.height == null) {
        const dimensions = await new Promise<{ width: number; height: number } | null>((resolve) => {
          const img = new Image()
          img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
          img.onerror = () => resolve(null)
          img.src = url
        })
        if (previewUrl.current !== url) return
        if (dimensions) {
          parsed.width = dimensions.width
          parsed.height = dimensions.height
        }
      }
      setMetadata(parsed)
    } catch (err) {
      if (url && previewUrl.current !== url) return
      console.warn('无法读取图像元数据', err)
      setError('readFailed')
    } finally {
      if (!url || previewUrl.current === url) setIsLoading(false)
    }
  }

  const fields = metadata?.fields.filter((field) => field.name !== 'XMP')

  return createPortal(
    <div
      className="modal-shell !pt-[max(1rem,var(--safe-area-top))] !pb-[max(1rem,var(--safe-area-bottom))] text-fg"
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        dragDepth.current++
        setIsDragging(true)
      }}
      onDragOver={(event) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = event.dataTransfer.types.includes('Files') ? 'copy' : 'none'
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (!dragDepth.current) setIsDragging(false)
      }}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        dragDepth.current = 0
        setIsDragging(false)
        const file = event.dataTransfer.files[0]
        if (file) void loadFile(file)
      }}
    >
      <div className="modal-backdrop" aria-hidden="true" />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`modal-panel relative z-10 flex max-h-full w-full min-w-0 flex-col overflow-hidden transition-shadow ${
          image ? 'max-w-5xl md:h-[min(80dvh,48rem)]' : 'max-w-xl'
        } ${isDragging ? '!ring-2 !ring-blue-500' : ''}`}
      >
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-4 py-3 sm:gap-3 sm:px-6 sm:py-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="hidden h-9 w-9 shrink-0 place-items-center rounded-xl bg-tint-blue text-tone-blue sm:grid" aria-hidden="true">
              <InfoCircleIcon className="h-5 w-5" />
            </span>
            <h1 id={titleId} className="text-base font-semibold sm:text-lg">{t('metadataViewer.title')}</h1>
          </div>
          {image && (
            <button
              type="button"
              className="inline-flex w-max items-center gap-2 rounded-lg border border-line bg-card px-3 py-2 text-sm font-medium text-fg-body hover:bg-fill"
              onClick={() => inputRef.current?.click()}
            >
              <FolderIcon className="hidden h-4 w-4 sm:block" />
              {t('metadataViewer.replaceImage')}
            </button>
          )}
          <button type="button" aria-label={t('common.close')} onClick={onClose} className="modal-close shrink-0 !p-2">
            <CloseIcon className="h-5 w-5" />
          </button>
        </header>

        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void loadFile(file)
            event.target.value = ''
          }}
        />

        <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable] md:overflow-hidden md:[scrollbar-gutter:auto]">
          {image ? (
            <div className="grid min-h-full md:h-full md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
              <figure className="m-0 flex min-h-0 min-w-0 flex-col border-b border-line bg-sunken md:border-b-0 md:border-r">
                <div className="flex h-[min(43dvh,22rem)] min-h-0 items-center justify-center p-4 sm:p-6 md:h-auto md:flex-1">
                  <img src={image.url} alt={t('metadataViewer.imagePreview')} className="h-full w-full object-contain" draggable={false} />
                </div>
                <figcaption className="break-all border-t border-line bg-card px-4 py-3 text-sm font-medium text-fg-body sm:px-6">
                  {image.name}
                </figcaption>
              </figure>

              <div className="custom-scrollbar min-h-0 min-w-0 space-y-5 p-4 sm:p-6 md:overflow-y-auto md:[scrollbar-gutter:stable]">
                {error && <p role="alert" className="rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400">{t(`metadataViewer.${error}`)}</p>}
                {isLoading && (
                  <p role="status" className="flex items-center gap-2 text-sm text-fg-muted">
                    <SpinnerIcon className="h-4 w-4 animate-spin" />
                    {t('common.loading')}
                  </p>
                )}
                {metadata && (
                  <>
                    <dl className="grid grid-cols-2 divide-x divide-line rounded-xl border border-line bg-card">
                      <div className="min-w-0 px-3 py-3 sm:px-4">
                        <dt className="text-xs font-medium text-fg-muted">{t('metadataViewer.format')}</dt>
                        <dd className="mt-1 break-words font-mono text-sm font-medium">{metadata.format}</dd>
                      </div>
                      <div className="min-w-0 px-3 py-3 sm:px-4">
                        <dt className="text-xs font-medium text-fg-muted">{t('metadataViewer.size')}</dt>
                        <dd className="mt-1 font-mono text-sm font-medium tabular-nums">
                          {metadata.width && metadata.height ? `${metadata.width} × ${metadata.height}` : '—'}
                        </dd>
                      </div>
                    </dl>

                    <section className="overflow-hidden rounded-xl border border-line bg-card">
                      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
                        <h2 className="text-sm font-semibold">{t('metadataViewer.prompt')}</h2>
                        {metadata.prompt && (
                          <button
                            type="button"
                            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-tone-blue hover:bg-tint-blue"
                            onClick={async () => {
                              try {
                                await copyTextToClipboard(metadata.prompt)
                                useStore.getState().showToast(t('common.promptCopied'), 'success')
                              } catch (err) {
                                useStore.getState().showToast(getClipboardFailureMessage(t('common.copyFailed'), err), 'error')
                              }
                            }}
                          >
                            <CopyIcon className="h-3.5 w-3.5" />
                            {t('common.copy')}
                          </button>
                        )}
                      </div>
                      {metadata.prompt ? (
                        <p className="whitespace-pre-wrap break-words px-4 py-3 text-sm leading-relaxed text-fg-body">{metadata.prompt}</p>
                      ) : (
                        <p className="px-4 py-3 text-sm text-fg-muted">{t('metadataViewer.noPrompt')}</p>
                      )}
                    </section>

                    {fields?.map((field, idx) => (
                      <section key={idx} className="overflow-hidden rounded-xl border border-line bg-card">
                        <h2 className="break-words border-b border-line px-4 py-3 text-sm font-semibold">{field.name}</h2>
                        <pre className="whitespace-pre-wrap break-words px-4 py-3 text-xs leading-relaxed text-fg-body">{field.value}</pre>
                      </section>
                    ))}
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="p-4 sm:p-6">
              {error && <p role="alert" className="mb-4 rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400">{t(`metadataViewer.${error}`)}</p>}
              <button
                type="button"
                className={`flex w-full flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-6 py-9 text-center transition sm:py-12 ${
                  isDragging ? 'border-blue-500 bg-tint-blue' : 'border-line bg-sunken hover:border-blue-400 hover:bg-tint-blue'
                }`}
                onClick={() => inputRef.current?.click()}
              >
                <span className="grid h-14 w-14 place-items-center rounded-2xl bg-tint-blue text-tone-blue" aria-hidden="true">
                  <ImageIcon className="h-7 w-7" />
                </span>
                <span className="font-medium">{t('metadataViewer.dropImage')}</span>
                <span className="rounded-lg bg-blue-500 px-4 py-2 text-sm font-medium text-white">{t('metadataViewer.chooseImage')}</span>
              </button>
            </div>
          )}
        </div>
      </section>
    </div>,
    layer,
  )
}
