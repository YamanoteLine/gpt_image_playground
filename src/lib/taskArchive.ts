import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from 'fflate'

import type { TaskRecord } from '../types'
import { dataUrlToBytes, getImageExtension } from './dataUrl'
import { getImageFile } from './dbTauri'
import { getStoredImageRecord } from './imageBlob'
import { isTauri } from './platform'
import { throwIfAborted } from './serverSentEvents'

const PREVIEW_MAX_EDGE = 768
const PREVIEW_QUALITY = 0.82

type ArchiveImageAsset = {
  path: string | null
  mimeType?: string
  width?: number
  height?: number
  originalWidth?: number
  originalHeight?: number
  missing?: boolean
  note?: string
}

type ArchiveTimestamp = { unixMs: number; iso: string } | null

type ArchiveTask = {
  id: string
  prompt: string
  status: TaskRecord['status']
  currentFailure: boolean
  retryFailureCount: number
  retrySuccessCount: number
  sourceMode: string
  apiProvider?: string
  apiProfileName?: string
  apiModel?: string
  times: {
    createdAt: ArchiveTimestamp
    startedAt: ArchiveTimestamp
    finishedAt: ArchiveTimestamp
    elapsedMs: number | null
  }
  referenceImages: Array<{ role: string; imageId: string; path: string | null; missing?: boolean; width?: number; height?: number }>
  outputs: Array<{ outputIndex?: number; requestIndex?: number; imageId?: string; path: string | null; mimeType?: string; previewWidth?: number; previewHeight?: number; originalWidth?: number; originalHeight?: number; missing?: boolean; note?: string }>
}

export interface TaskArchiveManifest {
  format: 'gpt-image-playground-task-archive'
  version: 1
  exportedAt: string
  exportedAtMs: number
  preview: { format: 'webp'; maxEdge: number; quality: number; lossy: true; includesFullSizeOutputs: false }
  references: Record<string, ArchiveImageAsset>
  tasks: ArchiveTask[]
}

type ImageFile = { blob: Blob; mimeType: string; ext: string; width?: number; height?: number }

export interface TaskArchiveOptions {
  exportedAt?: number
  signal?: AbortSignal
  onProgress?: (stage: string, done: number, total: number) => void
}

function getTaskReferenceRoles(task: TaskRecord) {
  const refs: Array<{ role: string; imageId: string }> = []
  task.inputImageIds.forEach((imageId, index) => refs.push({ role: 'reference ' + (index + 1), imageId }))
  if (task.maskTargetImageId) refs.push({ role: 'mask target', imageId: task.maskTargetImageId })
  if (task.maskImageId) refs.push({ role: 'mask', imageId: task.maskImageId })
  if (task.markupImageId) refs.push({ role: 'markup', imageId: task.markupImageId })
  return refs
}

function toTimestamp(value: number | null | undefined): ArchiveTimestamp {
  if (value == null || !Number.isFinite(value)) return null
  return { unixMs: value, iso: new Date(value).toISOString() }
}

async function readImageFile(imageId: string): Promise<ImageFile | undefined> {
  if (isTauri) {
    const file = await getImageFile(imageId)
    if (!file) return undefined
    const mimeType = file.meta.mime || 'image/png'
    return {
      blob: new Blob([file.bytes as BlobPart], { type: mimeType }),
      mimeType,
      ext: getImageExtension(mimeType) ?? 'png',
      width: file.meta.width ?? undefined,
      height: file.meta.height ?? undefined,
    }
  }

  const record = await getStoredImageRecord(imageId)
  if (!record) return undefined
  const mimeType = record.blob?.type || (record.dataUrl ? record.dataUrl.slice(5, record.dataUrl.indexOf(',')).split(';', 1)[0] : 'image/png')
  if (record.blob) {
    return {
      blob: record.blob,
      mimeType,
      ext: getImageExtension(mimeType) ?? 'png',
      width: record.width,
      height: record.height,
    }
  }
  if (!record.dataUrl) return undefined
  const decoded = await dataUrlToBytes(record.dataUrl)
  return {
    blob: new Blob([decoded.bytes as BlobPart], { type: mimeType }),
    mimeType,
    ext: decoded.ext,
    width: record.width,
    height: record.height,
  }
}

async function getContentHash(bytes: Uint8Array) {
  if (!globalThis.crypto?.subtle) return null
  try {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource)
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}

async function decodeImage(blob: Blob) {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob)
    return { source: bitmap as CanvasImageSource, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() }
  }

  const url = URL.createObjectURL(blob)
  const image = new Image()
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('无法解码图像'))
      image.src = url
    })
    return { source: image as CanvasImageSource, width: image.naturalWidth, height: image.naturalHeight, release: () => URL.revokeObjectURL(url) }
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}

async function makePreview(image: ImageFile) {
  const decoded = await decodeImage(image.blob)
  const originalWidth = decoded.width
  const originalHeight = decoded.height
  const scale = Math.min(1, PREVIEW_MAX_EDGE / Math.max(originalWidth, originalHeight))
  const width = Math.max(1, Math.round(originalWidth * scale))
  const height = Math.max(1, Math.round(originalHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    const context = canvas.getContext('2d', { alpha: true })
    if (!context) throw new Error('无法创建图像预览')
    context.drawImage(decoded.source, 0, 0, width, height)
  } finally {
    decoded.release()
  }
  try {
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => result ? resolve(result) : reject(new Error('图像预览编码失败')), 'image/webp', PREVIEW_QUALITY)
    })
    const mimeType = blob.type || 'image/png'
    return { blob, mimeType, ext: getImageExtension(mimeType) ?? 'png', width, height, originalWidth, originalHeight }
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

function addZipFile(zip: Zip, path: string, bytes: Uint8Array, compress: boolean) {
  const file = compress ? new ZipDeflate(path, { level: 6 }) : new ZipPassThrough(path)
  zip.add(file)
  file.push(bytes, true)
}

function renderArchiveHtml(manifest: TaskArchiveManifest) {
  const data = JSON.stringify(manifest).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="dark">
  <title>图像任务档案</title>
  <style>
    :root{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;color:#1f2937;background:#f3f5f9;font-synthesis:none;text-rendering:optimizeLegibility;font-optical-sizing:auto;font-size:14px}
    *{box-sizing:border-box}body{margin:0;min-width:320px;background:radial-gradient(ellipse at 50% -15%,#e7efff 0,transparent 48%),#f3f5f9;color:#1f2937;line-height:1.55}button,input{font:inherit}button{cursor:pointer}
    .topbar{position:sticky;top:0;z-index:5;border-bottom:1px solid #e4e8f0;background:#ffffffeb;backdrop-filter:blur(18px)}.topbar-inner{width:min(100% - 40px,1760px);margin:0 auto;padding:20px 0 16px}.title-row{display:flex;align-items:flex-start;justify-content:space-between;gap:20px}.title{margin:0;font-size:22px;letter-spacing:-.025em}.subtitle{margin:4px 0 0;color:#687386;font-size:12px}.summary{flex:none;margin:5px 0 0;color:#2563eb;font-size:12px;font-weight:650;text-align:right}
    main{width:min(100% - 40px,1760px);margin:20px auto 48px}.toolbar{position:sticky;top:90px;z-index:4;display:flex;align-items:center;gap:10px;margin-bottom:14px;padding:10px;border:1px solid #e2e7ef;border-radius:16px;background:#ffffffed;box-shadow:0 10px 32px #1e293b0a;backdrop-filter:blur(14px)}.search-wrap{position:relative;flex:1;min-width:180px}.search-icon{position:absolute;left:13px;top:50%;width:16px;height:16px;transform:translateY(-50%);color:#8994a5;pointer-events:none}.search{width:100%;height:42px;padding:0 14px 0 38px;border:1px solid #d9dfe9;border-radius:11px;outline:none;background:#fff;color:#111827}.search:focus{border-color:#6b9bfa;box-shadow:0 0 0 3px #3b82f61a}.result-count{flex:none;min-width:110px;color:#687386;font-size:12px;text-align:right;font-variant-numeric:tabular-nums}.view-switch{display:flex;gap:3px;padding:3px;border:1px solid #e5e9f0;border-radius:11px;background:#f5f7fa}.view-button{display:flex;align-items:center;gap:6px;height:34px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:#687386;font-size:12px}.view-button[aria-pressed="true"]{background:#fff;color:#2563eb;box-shadow:0 1px 4px #0f172a18}.view-button svg{width:15px;height:15px}
    .pager{display:flex;align-items:center;justify-content:center;gap:8px;min-height:44px;margin:14px 0;color:#657084;font-size:12px}.page-button{min-width:36px;height:34px;padding:0 10px;border:1px solid #dce2eb;border-radius:9px;background:#fff;color:#344054}.page-button:hover:not(:disabled){border-color:#a9c5fb;background:#f7faff;color:#1d4ed8}.page-button:disabled{cursor:default;opacity:.42}.page-indicator{display:flex;align-items:center;gap:6px}.page-input{width:58px;height:34px;padding:0 7px;border:1px solid #dce2eb;border-radius:8px;background:white;text-align:center;font-variant-numeric:tabular-nums}.page-size{color:#8a94a4}
    .archive-list{display:flex;flex-direction:column;gap:12px}.task{min-width:0;padding:18px 20px;border:1px solid #e1e6ee;border-radius:17px;background:#fff;box-shadow:0 5px 18px #18243a08;transition:border-color .16s,box-shadow .16s}.task:hover{border-color:#cbd8ee;box-shadow:0 9px 26px #18243a0d}.task-head{display:flex;align-items:center;flex-wrap:wrap;gap:7px 12px}.status{padding:3px 9px;border-radius:99px;background:#eff6ff;color:#2563eb;font-size:11px;font-weight:650}.status.done{background:#eafaf2;color:#07844d}.status.error{background:#fff0f0;color:#c92e36}.task-model{max-width:45%;overflow:hidden;color:#263246;font-size:13px;font-weight:650;text-overflow:ellipsis;white-space:nowrap}.task-time{color:#697589;font-size:12px}.task-time strong{color:#39465a;font-weight:550}.duration{margin-left:auto;color:#8993a2;font-size:11px;font-variant-numeric:tabular-nums}.task-section{margin-top:13px}.section-title{display:flex;align-items:center;gap:7px;margin-bottom:7px;color:#596579;font-size:11px;font-weight:650;letter-spacing:.02em}.section-count{color:#9aa3b1;font-weight:500}.images{display:flex;gap:12px;overflow-x:auto;padding:2px 2px 7px;scrollbar-width:thin;scrollbar-color:#cbd3df transparent}.image-card{display:flex;flex:none;flex-direction:column;width:260px;min-width:0;gap:5px}.image-button{display:flex;align-items:center;justify-content:center;width:100%;height:224px;padding:0;overflow:hidden;border:1px solid #e8ebf0;border-radius:12px;background:linear-gradient(145deg,#f6f7f9,#eceff4);transition:border-color .15s,transform .15s}.image-button:hover{transform:translateY(-1px);border-color:#8bb2fa}.image-button img{display:block;width:100%;height:100%;object-fit:contain}.image-missing{display:flex;align-items:center;justify-content:center;width:100%;height:100%;padding:10px;color:#8791a0;font-size:12px;text-align:center}.image-label{overflow:hidden;color:#657084;font-size:11px;text-overflow:ellipsis;white-space:nowrap}.image-dimensions{color:#9aa3b1;font-size:10px;font-variant-numeric:tabular-nums}.references .image-card{width:126px}.references .image-button{height:110px;border-radius:10px}.references .image-label{font-size:10px}
    .prompt{margin-top:14px;padding-top:11px;border-top:1px solid #edf0f4}.prompt summary{display:flex;align-items:center;justify-content:space-between;gap:12px;cursor:pointer;color:#445066;font-size:12px;font-weight:600;list-style:none}.prompt summary::-webkit-details-marker{display:none}.prompt summary:after{content:"展开";color:#3980ee;font-size:11px;font-weight:500}.prompt[open] summary:after{content:"收起"}.prompt-tools{display:flex;justify-content:flex-end;margin-top:8px}.copy-button{padding:6px 10px;border:1px solid #dce5f3;border-radius:8px;background:#f7faff;color:#2766c4;font-size:11px}.copy-button:hover{background:#edf4ff}.prompt-text{max-height:260px;margin:9px 0 0;padding:12px;overflow:auto;border:1px solid #edf0f4;border-radius:10px;background:#f8fafc;color:#374151;font:12px/1.65 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
    .archive-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,440px),1fr));align-items:start;gap:14px}.archive-grid .task{padding:15px}.archive-grid .image-card{width:174px}.archive-grid .image-button{height:146px}.archive-grid .references .image-card{width:94px}.archive-grid .references .image-button{height:82px}.archive-grid .duration{margin-left:0}.empty{padding:58px 18px;border:1px dashed #cbd3df;border-radius:18px;background:#ffffffa8;color:#748094;text-align:center}.empty-title{color:#475467;font-size:14px;font-weight:650}.empty-hint{margin-top:5px;font-size:12px}
    .lightbox[hidden]{display:none}.lightbox{position:fixed;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;padding:54px 74px;background:#08101ee8;backdrop-filter:blur(8px)}.lightbox-content{display:flex;flex-direction:column;align-items:center;max-width:100%;max-height:100%;gap:10px}.lightbox-image{display:block;max-width:min(88vw,1600px);max-height:calc(100vh - 120px);object-fit:contain;box-shadow:0 20px 70px #0008}.lightbox-caption{max-width:80vw;color:#e7ebf2;font-size:12px;text-align:center;overflow-wrap:anywhere}.lightbox-close,.lightbox-nav{position:absolute;display:flex;align-items:center;justify-content:center;width:42px;height:42px;border:1px solid #ffffff35;border-radius:50%;background:#ffffff16;color:#fff;font-size:23px;line-height:1}.lightbox-close{top:18px;right:20px}.lightbox-nav{top:50%;transform:translateY(-50%)}.lightbox-prev{left:18px}.lightbox-next{right:18px}.lightbox-close:hover,.lightbox-nav:hover{background:#ffffff30}.lightbox-nav:disabled{opacity:.24;cursor:default}
    @media(max-width:760px){.topbar-inner,main{width:calc(100% - 24px)}.topbar-inner{padding:15px 0 12px}.title{font-size:19px}.summary{max-width:38%;font-size:10px}.toolbar{top:72px;flex-wrap:wrap;padding:8px;gap:7px}.search-wrap{flex-basis:100%}.result-count{flex:1;text-align:left;padding-left:4px}.view-button{padding:0 8px}.task{padding:14px}.image-card{width:210px}.image-button{height:184px}.archive-grid{grid-template-columns:1fr}.lightbox{padding:50px 44px}.lightbox-nav{width:36px;height:36px}.lightbox-prev{left:5px}.lightbox-next{right:5px}}
    @media(prefers-reduced-motion:reduce){*,*:before,*:after{scroll-behavior:auto!important;transition:none!important}}
    :root{color-scheme:dark;color:#e5eaf3;background:#0b1020}body{background:radial-gradient(ellipse at 50% -15%,#172541 0,transparent 50%),#0b1020;color:#e5eaf3}
    .topbar{border-color:#26324a;background:#0d1421ed}.subtitle,.task-time,.result-count{color:#95a1b5}.summary{color:#7aa7ff}main{margin-top:16px}
    .toolbar{border-color:#29364e;background:#101827ed;box-shadow:0 10px 32px #0003}.search{border-color:#344158;background:#0b1220;color:#edf2fb}.search:focus{border-color:#5b8de8;box-shadow:0 0 0 3px #3b82f633}
    .view-switch{border-color:#2d394e;background:#0b1220}.view-button{color:#a0acc0}.view-button[aria-pressed="true"]{background:#253653;color:#a9c7ff;box-shadow:none}
    .page-button,.page-input{border-color:#344158;background:#141e2e;color:#e5eaf3}.page-button:hover:not(:disabled){border-color:#5578b4;background:#1a2940;color:#c8dbff}.page-size{color:#8895aa}
    .task{border-color:#27334a;background:#121a29;box-shadow:0 5px 18px #0002}.task:hover{border-color:#3d5275;box-shadow:0 9px 26px #0004}.task-model{color:#e2e8f0}.task-time strong{color:#c6d0df}.duration{color:#8592a6}
    .status{background:#172a45;color:#8db5ff}.status.done{background:#123728;color:#6ee7ae}.status.error{background:#411f29;color:#f7919b}.section-title{color:#b2bdd0}.section-count,.image-dimensions{color:#8290a6}
    .image-button{border-color:#29364c;background:linear-gradient(145deg,#182235,#101725)}.image-button:hover{border-color:#6b91d5}.image-label{color:#a4afc1}.image-missing{color:#96a2b5}
    .prompt{border-color:#27334a}.prompt summary{color:#d1d8e5}.prompt summary:after{color:#8ab4ff}.prompt-text{border-color:#29364c;background:#0c1421;color:#d5deeb}.copy-button,.prompt-open{border:1px solid #344a6b;background:#17263b;color:#a8c8ff}.copy-button:hover,.prompt-open:hover{background:#203551}
    .archive-grid{grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));gap:10px}.archive-grid .task{padding:11px}.archive-grid .task-section{margin-top:8px}.archive-grid .task-head{gap:4px 8px}.archive-grid .image-card{width:132px}.archive-grid .image-button{height:104px}.archive-grid .references .image-card{width:76px}.archive-grid .references .image-button{height:62px}.archive-grid .references .image-label{font-size:9px}
    .prompt-stats{display:flex;align-items:center;gap:7px;margin-top:8px;color:#9aa8bc;font-size:10px}.prompt-stats strong{color:#6ee7ae;font-size:11px}.prompt-open{margin-top:8px;padding:5px 9px;border-radius:8px;font-size:10px}
    .empty{border-color:#344158;background:#101827;color:#9aa8bc}.empty-title{color:#d1d8e5}.empty-hint{color:#95a1b5}
    .prompt-modal[hidden]{display:none}.prompt-modal{position:fixed;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;padding:18px;background:#030712c9;backdrop-filter:blur(8px)}.prompt-modal-card{display:flex;width:min(760px,100%);max-height:min(82vh,760px);flex-direction:column;overflow:hidden;border:1px solid #344158;border-radius:18px;background:#111a29;box-shadow:0 24px 80px #0009}.prompt-modal-head{display:flex;align-items:center;gap:12px;border-bottom:1px solid #27334a;padding:14px 16px}.prompt-modal-title{min-width:0;flex:1;color:#edf2fb;font-size:14px;font-weight:650}.prompt-modal-actions{display:flex;gap:7px}.prompt-modal-body{margin:0;overflow:auto;padding:16px;color:#d5deeb;font:12px/1.7 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere}.prompt-modal button{cursor:pointer}
    :root{font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-synthesis:none;text-rendering:optimizeLegibility}
    .topbar-inner{padding-top:24px;padding-bottom:20px}.title{font-size:25px;letter-spacing:-.035em}.subtitle{margin-top:6px;font-size:13px}.summary{padding:7px 11px;border:1px solid #344a6b;border-radius:10px;background:#17263b;color:#b9d2ff;font-size:11px}
    main{margin-top:22px}.toolbar{top:86px;padding:9px;border-radius:14px}.search{height:44px}.task{border-radius:18px;background:linear-gradient(145deg,#141e2e,#101827);box-shadow:0 8px 28px #0003}.task:hover{transform:translateY(-1px);border-color:#49638e;box-shadow:0 14px 34px #0005}.task-model{font-size:13px}.task-section{margin-top:15px}.section-title{text-transform:uppercase;letter-spacing:.08em}.image-button{border-color:#303e55;border-radius:13px;background:radial-gradient(ellipse at 50% 35%,#26334a,#101725 76%)}.image-button:focus-visible,.view-button:focus-visible,.page-button:focus-visible,.copy-button:focus-visible,.prompt-open:focus-visible{outline:2px solid #8ab4ff;outline-offset:2px}.image-button img{transition:transform .2s ease}.image-button:hover img{transform:scale(1.025)}.prompt{margin-top:16px;padding-top:13px}.prompt summary{font-size:12px}.prompt-text{background:#0b1320;border-radius:12px}.prompt-stats{padding:7px 9px;border:1px solid #273c35;border-radius:9px;background:#10231f}.prompt-open{margin-top:9px}.empty{margin:12px 0;border-radius:20px}
    @media(max-width:760px){.topbar-inner{padding-top:15px;padding-bottom:12px}.title{font-size:19px}.summary{padding:5px 7px}.toolbar{top:72px}.task:hover{transform:none}.image-button:hover img{transform:none}}
    @media(max-width:760px){.topbar-inner,main{width:calc(100% - 24px)}.archive-grid{grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr))}.archive-grid .image-card{width:118px}.archive-grid .image-button{height:94px}.archive-grid .references .image-card{width:68px}.archive-grid .references .image-button{height:56px}}
  </style>
</head>
<body>
  <header class="topbar"><div class="topbar-inner"><div class="title-row"><div><h1 class="title">图像任务档案</h1><p class="subtitle">离线浏览 · 完整 Prompt · 可复用参考图 · 轻量成品预览</p></div><p class="summary" id="summary"></p></div></div></header>
  <main>
    <div class="toolbar">
      <label class="search-wrap"><svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-4-4"></path></svg><input id="search" class="search" type="search" autocomplete="off" placeholder="搜索完整 Prompt、模型或任务状态" aria-label="搜索任务"></label>
      <span class="result-count" id="result-count"></span>
      <div class="view-switch" role="group" aria-label="任务视图">
        <button id="list-view" class="view-button" type="button" aria-pressed="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"></path></svg>列表</button>
        <button id="grid-view" class="view-button" type="button" aria-pressed="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="8" height="8" rx="1.5"></rect><rect x="13" y="3" width="8" height="8" rx="1.5"></rect><rect x="3" y="13" width="8" height="8" rx="1.5"></rect><rect x="13" y="13" width="8" height="8" rx="1.5"></rect></svg>网格</button>
      </div>
    </div>
    <nav class="pager" id="pager-top" aria-label="上方分页"></nav>
    <section id="tasks" class="archive-grid" aria-live="polite"></section>
    <nav class="pager" id="pager-bottom" aria-label="下方分页"></nav>
  </main>
  <div id="lightbox" class="lightbox" role="dialog" aria-modal="true" aria-label="图像预览" hidden>
    <button id="lightbox-close" class="lightbox-close" type="button" aria-label="关闭预览">×</button>
    <button id="lightbox-prev" class="lightbox-nav lightbox-prev" type="button" aria-label="上一张">‹</button>
    <div class="lightbox-content"><img id="lightbox-image" class="lightbox-image" alt=""><div id="lightbox-caption" class="lightbox-caption"></div></div>
    <button id="lightbox-next" class="lightbox-nav lightbox-next" type="button" aria-label="下一张">›</button>
  </div>
  <div id="prompt-modal" class="prompt-modal" role="dialog" aria-modal="true" aria-labelledby="prompt-modal-title" hidden>
    <div class="prompt-modal-card" onkeydown="if(event.key==='Tab'){const items=[...this.querySelectorAll('button:not(:disabled)')];if(items.length&&event.shiftKey&&document.activeElement===items[0]){event.preventDefault();items[items.length-1].focus()}else if(items.length&&!event.shiftKey&&document.activeElement===items[items.length-1]){event.preventDefault();items[0].focus()}}">
      <header class="prompt-modal-head">
        <div id="prompt-modal-title" class="prompt-modal-title">完整 Prompt</div>
        <div class="prompt-modal-actions"><button id="prompt-copy" class="copy-button" type="button">复制</button><button id="prompt-close" class="copy-button" type="button" aria-label="关闭 Prompt">关闭</button></div>
      </header>
      <pre id="prompt-modal-body" class="prompt-modal-body"></pre>
    </div>
  </div>
  <script>
    const DATA=${data};
    const PAGE_SIZE=30;
    let filtered=DATA.tasks;
    let currentPage=1;
    let promptTrigger=null;
    let promptToCopy='';
    let searchTimer=0;
    let previewIndex=0;
    let previewTrigger=null;
    let wasBodyOverflow='';
    const root=document.getElementById('tasks');
    const search=document.getElementById('search');
    let previewItems=[];
    const promptStats=new Map();
    for(const task of DATA.tasks){
      const stat=promptStats.get(task.prompt)||{successes:0,failures:0,attempts:0,successRate:null};
      stat.successes+=task.status==='done'?1:0;
      stat.successes+=Math.max(0,Number(task.retrySuccessCount)||0);
      stat.failures+=Math.max(0,Number(task.retryFailureCount)||0)+(task.currentFailure?1:0);
      stat.attempts=stat.successes+stat.failures;
      stat.successRate=stat.attempts?stat.successes/stat.attempts:null;
      promptStats.set(task.prompt,stat);
    }
    function el(tag,className,text){const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node}
    function formatTime(value){return value?new Date(value.unixMs).toLocaleString(): '—'}
    function makePager(nav,totalPages){
      nav.replaceChildren();
      if(totalPages<=1){nav.hidden=true;return}
      nav.hidden=false;
      const previous=el('button','page-button','上一页');previous.type='button';previous.disabled=currentPage<=1;previous.addEventListener('click',()=>goToPage(currentPage-1));nav.append(previous);
      const label=el('label','page-indicator','第 ');const input=el('input','page-input');input.type='number';input.min='1';input.max=String(totalPages);input.value=String(currentPage);input.setAttribute('aria-label','跳转到页码');input.addEventListener('change',()=>goToPage(Number(input.value)));label.append(input,document.createTextNode(' / '+totalPages+' 页'));nav.append(label);
      const next=el('button','page-button','下一页');next.type='button';next.disabled=currentPage>=totalPages;next.addEventListener('click',()=>goToPage(currentPage+1));nav.append(next);
      const size=el('span','page-size','每页 '+PAGE_SIZE+' 条');nav.append(size);
    }
    function goToPage(page){const totalPages=Math.max(1,Math.ceil(filtered.length/PAGE_SIZE));currentPage=Math.max(1,Math.min(totalPages,Number.isFinite(page)?Math.floor(page):1));render();const top=document.querySelector('.toolbar').getBoundingClientRect().top+window.scrollY-102;if(top<window.scrollY)window.scrollTo({top:Math.max(0,top),behavior:'smooth'})}
    function imageSection(parent,title,items,isOutput,taskPreviewItems){
      if(!items.length)return;
      const section=el('section','task-section'+(isOutput?'':' references'));
      const heading=el('div','section-title',title+' ');heading.append(el('span','section-count',String(items.length)));section.append(heading);
      const row=el('div','images');
      for(const item of items){
        const card=el('div','image-card');
        if(item.path){
          const button=el('button','image-button');button.type='button';button.setAttribute('aria-label','预览 '+(item.label||title));
          const image=el('img','');image.src=item.path;image.alt=item.label||title;image.loading='lazy';image.decoding='async';button.append(image);
          image.addEventListener('error',()=>{button.replaceChildren(el('span','image-missing','预览图读取失败'))});
          button.addEventListener('click',()=>openPreview(item.path,item.label||title,taskPreviewItems,button));card.append(button);
        }else{
          const missing=el('div','image-button');missing.append(el('span','image-missing',item.note||(item.missing?'图像文件不可用':'未生成本地预览')));card.append(missing);
        }
        card.append(el('div','image-label',item.label||item.imageId||title));
        if(item.dimensions)card.append(el('div','image-dimensions',item.dimensions));
        row.append(card);
      }
      section.append(row);parent.append(section);
    }
    function taskCard(task){
      const card=el('article','task');
      const head=el('div','task-head');
      const status=el('span','status '+task.status,task.status==='done'?'成功':task.status==='error'?'失败':'进行中');head.append(status);
      head.append(el('span','task-model',task.apiModel||task.apiProfileName||'图像任务'));
      function addTime(label,value){const time=el('span','task-time');time.append(document.createTextNode(label+' '),el('strong','',formatTime(value)));head.append(time)}
      addTime('请求',task.times.createdAt);
      if(task.times.startedAt)addTime('开始',task.times.startedAt);
      if(task.times.finishedAt)addTime('完成',task.times.finishedAt);
      if(task.times.elapsedMs!==null)head.append(el('span','duration','耗时 '+(task.times.elapsedMs/1000).toFixed(1)+' 秒'));
      card.append(head);
      const outputs=task.outputs.map(item=>({
        ...item,
        label:item.outputIndex?'成品 '+item.outputIndex:item.requestIndex?'请求 '+item.requestIndex:'成品预览',
        dimensions:item.previewWidth
          ? '预览 '+item.previewWidth+' × '+item.previewHeight+(item.originalWidth?' · 原图 '+item.originalWidth+' × '+item.originalHeight:'')
          : '',
      }));
      const references=task.referenceImages.map(item=>({...item,label:item.role,dimensions:item.width&&item.height?item.width+' × '+item.height:''}));
      const taskPreviewItems=[...outputs,...references].filter(item=>item.path).map(item=>({path:item.path,label:item.label||'图像'}));
      imageSection(card,'成品图',outputs,true,taskPreviewItems);
      imageSection(card,'参考图',references,false,taskPreviewItems);
      const stats=promptStats.get(task.prompt);
      if(stats?.attempts){
        const line=el('div','prompt-stats');line.append(el('span','','提示词成功率'),el('strong','',Math.round(stats.successRate*100)+'%'),el('span','','成功 '+stats.successes+' · 失败 '+stats.failures));card.append(line);
      }else card.append(el('div','prompt-stats','提示词暂无已结束请求'));
      const promptButton=el('button','prompt-open','查看完整 Prompt（'+task.prompt.length+' 字符）');promptButton.type='button';promptButton.addEventListener('click',()=>openPrompt(task.prompt,promptButton));card.append(promptButton);
      return card;
    }
    function render(){
      const totalPages=Math.max(1,Math.ceil(filtered.length/PAGE_SIZE));
      currentPage=Math.min(currentPage,totalPages);
      const start=(currentPage-1)*PAGE_SIZE;
      const pageTasks=filtered.slice(start,start+PAGE_SIZE);
      root.replaceChildren();
      root.className=document.getElementById('grid-view').getAttribute('aria-pressed')==='true'?'archive-grid':'archive-list';
      if(!filtered.length){
        const empty=el('div','empty');empty.append(el('div','empty-title',DATA.tasks.length?'没有匹配的任务':'档案中没有任务记录'));
        if(DATA.tasks.length)empty.append(el('div','empty-hint','尝试缩短搜索词或搜索模型名称'));root.append(empty);
      }else{
        for(const task of pageTasks)root.append(taskCard(task));
      }
      const end=Math.min(start+PAGE_SIZE,filtered.length);
      document.getElementById('result-count').textContent=filtered.length?String(start+1)+'–'+end+' / '+filtered.length+' 条':'0 条';
      makePager(document.getElementById('pager-top'),totalPages);makePager(document.getElementById('pager-bottom'),totalPages);
    }
    function applySearch(){
      const query=search.value.trim().toLocaleLowerCase();
      filtered=query?DATA.tasks.filter(task=>{
        const status=task.status==='done'?'成功':task.status==='error'?'失败':'进行中';
        return task.prompt.toLocaleLowerCase().includes(query)||(task.apiModel||'').toLocaleLowerCase().includes(query)
          ||(task.apiProfileName||'').toLocaleLowerCase().includes(query)||status.includes(query)||(task.sourceMode||'').toLocaleLowerCase().includes(query);
      }):DATA.tasks;
      currentPage=1;render();
    }
    function openPreview(path,label,items,trigger){
      previewItems=items;const found=previewItems.findIndex(item=>item.path===path);previewIndex=found<0?0:found;
      previewTrigger=trigger;
      document.getElementById('lightbox').hidden=false;wasBodyOverflow=document.body.style.overflow;document.body.style.overflow='hidden';updatePreview(label);
      document.getElementById('lightbox-close').focus();
    }
    function openPrompt(prompt,trigger){
      promptToCopy=prompt;promptTrigger=trigger;document.getElementById('prompt-modal-title').textContent='完整 Prompt · '+prompt.length+' 字符';document.getElementById('prompt-modal-body').textContent=prompt;document.getElementById('prompt-modal').hidden=false;document.getElementById('prompt-close').focus();
    }
    function closePrompt(){
      document.getElementById('prompt-modal').hidden=true;document.getElementById('prompt-modal-body').textContent='';promptToCopy='';if(promptTrigger&&promptTrigger.isConnected)promptTrigger.focus();promptTrigger=null;
    }
    function updatePreview(label){
      const item=previewItems[previewIndex];if(!item)return;
      const image=document.getElementById('lightbox-image');image.src=item.path;image.alt=label||item.label;
      document.getElementById('lightbox-caption').textContent=(label||item.label)+' · '+(previewIndex+1)+' / '+previewItems.length;
      document.getElementById('lightbox-prev').disabled=previewIndex<=0;document.getElementById('lightbox-next').disabled=previewIndex>=previewItems.length-1;
    }
    function closePreview(){document.getElementById('lightbox').hidden=true;document.getElementById('lightbox-image').removeAttribute('src');document.body.style.overflow=wasBodyOverflow;if(previewTrigger&&previewTrigger.isConnected)previewTrigger.focus();previewTrigger=null;previewItems=[]}
    document.getElementById('summary').textContent=DATA.tasks.length+' 个任务 · 导出于 '+new Date(DATA.exportedAtMs).toLocaleString()+' · 成品预览最长边 '+DATA.preview.maxEdge+' px';
    document.getElementById('list-view').addEventListener('click',event=>{event.currentTarget.setAttribute('aria-pressed','true');document.getElementById('grid-view').setAttribute('aria-pressed','false');render()});
    document.getElementById('grid-view').addEventListener('click',event=>{event.currentTarget.setAttribute('aria-pressed','true');document.getElementById('list-view').setAttribute('aria-pressed','false');render()});
    document.getElementById('prompt-close').addEventListener('click',closePrompt);
    document.getElementById('prompt-modal').addEventListener('click',event=>{if(event.target===event.currentTarget)closePrompt()});
    document.getElementById('prompt-modal').addEventListener('keydown',event=>{if(event.key==='Escape')closePrompt()});
    document.getElementById('prompt-copy').addEventListener('click',async event=>{
      const button=event.currentTarget;
      let copied=false;
      try{await navigator.clipboard.writeText(promptToCopy);copied=true}catch{
        const area=el('textarea','');area.value=promptToCopy;area.style.position='fixed';area.style.opacity='0';document.body.append(area);area.select();
        try{copied=document.execCommand('copy')}catch{copied=false}
        area.remove();button.focus();
      }
      button.textContent=copied?'已复制':'复制失败';setTimeout(()=>{if(button.isConnected)button.textContent='复制'},1200);
    });
    search.addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(applySearch,140)});
    document.getElementById('lightbox-close').addEventListener('click',closePreview);
    document.getElementById('lightbox-prev').addEventListener('click',()=>{if(previewIndex>0){previewIndex--;updatePreview()}});
    document.getElementById('lightbox-next').addEventListener('click',()=>{if(previewIndex<previewItems.length-1){previewIndex++;updatePreview()}});
    document.getElementById('lightbox').addEventListener('click',event=>{if(event.target===event.currentTarget)closePreview()});
    document.addEventListener('keydown',event=>{
      if(!document.getElementById('prompt-modal').hidden){if(event.key==='Escape')closePrompt();return}
      if(document.getElementById('lightbox').hidden)return;
      if(event.key==='Escape')closePreview();
      else if(event.key==='ArrowLeft'&&previewIndex>0){previewIndex--;updatePreview()}
      else if(event.key==='ArrowRight'&&previewIndex<previewItems.length-1){previewIndex++;updatePreview()}
    });
    render();
  </script>
</body>
</html>`
}

export async function buildTaskArchive(tasks: TaskRecord[], options: TaskArchiveOptions = {}) {
  const exportedAt = options.exportedAt ?? Date.now()
  const orderedTasks = tasks.slice().sort((a, b) => b.createdAt - a.createdAt)
  const referencesByTask = new Map(orderedTasks.map((task) => [task.id, getTaskReferenceRoles(task)]))
  const referenceIds = Array.from(new Set(Array.from(referencesByTask.values()).flatMap((refs) => refs.map((ref) => ref.imageId))))
  const outputIds = Array.from(new Set(orderedTasks.flatMap((task) => task.outputImages)))
  const totalImages = referenceIds.length + outputIds.length
  const referenceAssets = new Map<string, ArchiveImageAsset>()
  const outputAssets = new Map<string, ArchiveImageAsset>()
  const contentPaths = new Map<string, string>()
  const chunks: Uint8Array[] = []
  let zipError: Error | null = null
  let resolveZip: (blob: Blob) => void = () => {}
  let rejectZip: (error: Error) => void = () => {}
  const zipResult = new Promise<Blob>((resolve, reject) => {
    resolveZip = resolve
    rejectZip = reject
  })
  const zip = new Zip((error, chunk, final) => {
    if (error) {
      zipError = error
      rejectZip(error)
      return
    }
    chunks.push(chunk)
    if (final) resolveZip(new Blob(chunks as BlobPart[], { type: 'application/zip' }))
  })

  let done = 0
  for (const [index, imageId] of referenceIds.entries()) {
    throwIfAborted(options.signal)
    options.onProgress?.('整理参考图', done, totalImages)
    const image = await readImageFile(imageId)
    if (!image) {
      referenceAssets.set(imageId, { path: null, missing: true })
      done++
      continue
    }
    const bytes = new Uint8Array(await image.blob.arrayBuffer())
    const hash = await getContentHash(bytes)
    const contentKey = hash ?? 'reference-' + String(index + 1).padStart(6, '0')
    let path = contentPaths.get(contentKey)
    if (!path) {
      path = 'references/' + contentKey + '.' + image.ext
      contentPaths.set(contentKey, path)
      addZipFile(zip, path, bytes, false)
    }
    referenceAssets.set(imageId, { path, mimeType: image.mimeType, width: image.width, height: image.height })
    done++
    options.onProgress?.('整理参考图', done, totalImages)
  }

  for (const [index, imageId] of outputIds.entries()) {
    throwIfAborted(options.signal)
    options.onProgress?.('生成成品预览', done, totalImages)
    const image = await readImageFile(imageId)
    if (!image) {
      outputAssets.set(imageId, { path: null, missing: true })
      done++
      continue
    }
    try {
      const preview = await makePreview(image)
      const path = 'outputs/' + String(index + 1).padStart(6, '0') + '.' + preview.ext
      addZipFile(zip, path, new Uint8Array(await preview.blob.arrayBuffer()), false)
      outputAssets.set(imageId, {
        path,
        mimeType: preview.mimeType,
        width: preview.width,
        height: preview.height,
        originalWidth: preview.originalWidth,
        originalHeight: preview.originalHeight,
      })
    } catch (error) {
      console.warn('成品预览生成失败', imageId, error)
      outputAssets.set(imageId, { path: null, note: '无法生成预览图' })
    }
    done++
    options.onProgress?.('生成成品预览', done, totalImages)
  }

  const timestamp = (value: number | null | undefined) => toTimestamp(value)
  const manifest: TaskArchiveManifest = {
    format: 'gpt-image-playground-task-archive',
    version: 1,
    exportedAt: new Date(exportedAt).toISOString(),
    exportedAtMs: exportedAt,
    preview: { format: 'webp', maxEdge: PREVIEW_MAX_EDGE, quality: PREVIEW_QUALITY, lossy: true, includesFullSizeOutputs: false },
    references: Object.fromEntries(referenceAssets),
    tasks: orderedTasks.map((task) => ({
      id: task.id,
      prompt: task.prompt,
      status: task.status,
      currentFailure: task.status === 'error' && task.finishedAt != null && !task.autoRetryFailures,
      retryFailureCount: task.autoRetryFailures ?? 0,
      retrySuccessCount: 0,
      sourceMode: task.sourceMode ?? 'gallery',
      ...(task.apiProvider ? { apiProvider: task.apiProvider } : {}),
      ...(task.apiProfileName ? { apiProfileName: task.apiProfileName } : {}),
      ...(task.apiModel ? { apiModel: task.apiModel } : {}),
      times: {
        createdAt: timestamp(task.createdAt),
        startedAt: timestamp(task.startedAt),
        finishedAt: timestamp(task.finishedAt),
        elapsedMs: task.elapsed,
      },
      referenceImages: (referencesByTask.get(task.id) ?? []).map((reference) => {
        const asset = referenceAssets.get(reference.imageId)
        return {
          ...reference,
          path: asset?.path ?? null,
          ...(asset?.missing ? { missing: true } : {}),
          ...(asset?.width ? { width: asset.width } : {}),
          ...(asset?.height ? { height: asset.height } : {}),
        }
      }),
      outputs: [
        ...task.outputImages.map((imageId, outputIndex) => {
          const asset = outputAssets.get(imageId)
          return {
            outputIndex: outputIndex + 1,
            imageId,
            path: asset?.path ?? null,
            ...(asset?.mimeType ? { mimeType: asset.mimeType } : {}),
            ...(asset?.width ? { previewWidth: asset.width } : {}),
            ...(asset?.height ? { previewHeight: asset.height } : {}),
            ...(asset?.originalWidth ? { originalWidth: asset.originalWidth } : {}),
            ...(asset?.originalHeight ? { originalHeight: asset.originalHeight } : {}),
            ...(asset?.missing ? { missing: true } : {}),
            ...(asset?.note ? { note: asset.note } : {}),
          }
        }),
        ...(task.remoteOutputs ?? []).map((output) => ({ requestIndex: output.requestIndex, path: null, note: '成品尚未下载到本机' })),
      ],
    })),
  }

  throwIfAborted(options.signal)
  options.onProgress?.('写入任务清单', done, totalImages)
  addZipFile(zip, 'manifest.json', strToU8(JSON.stringify(manifest, null, 2)), true)
  addZipFile(zip, 'index.html', strToU8(renderArchiveHtml(manifest)), true)
  if (zipError) throw zipError
  zip.end()
  const blob = await zipResult
  throwIfAborted(options.signal)
  return { blob, manifest }
}
