// @vitest-environment jsdom

import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { addImageFromFile } from '../store'
import { useImageUpload } from './input/useImageUpload'
import MetadataViewer from './MetadataViewer'

vi.mock('../store', () => {
  const state = { addInputImage: vi.fn(), showToast: vi.fn() }
  return {
    addImageFromFile: vi.fn(),
    useStore: Object.assign((select: (value: typeof state) => unknown) => select(state), {
      getState: () => state,
    }),
  }
})

it('keeps image drops in the metadata viewer and resumes reference uploads after closing', async () => {
  function TestView() {
    const [open, setOpen] = useState(true)
    useImageUpload(open)
    return open ? <MetadataViewer onClose={() => setOpen(false)} /> : null
  }

  const container = document.createElement('div')
  container.id = 'app-dialogs'
  document.body.append(container)
  const root = createRoot(document.createElement('div'))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:preview'
    static revokeObjectURL = vi.fn()
  })
  const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='), (char) => char.charCodeAt(0))
  const file = new File([bytes], 'sample.png', { type: 'image/png' })
  const drop = (target: EventTarget) => {
    const event = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', { value: { files: [file] } })
    target.dispatchEvent(event)
  }

  try {
    await act(async () => root.render(<TestView />))
    await act(async () => {
      drop(document.body)
      drop(container.querySelector('[role="dialog"]')!)
    })
    expect(container.textContent).toContain('sample.png')
    expect(container.textContent).toContain('1 × 1')
    expect(addImageFromFile).not.toHaveBeenCalled()

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    await act(async () => drop(document.body))
    expect(addImageFromFile).toHaveBeenCalledExactlyOnceWith(file)
  } finally {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})
