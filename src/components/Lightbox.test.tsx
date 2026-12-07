// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store'
import Lightbox from './Lightbox'

vi.mock('../lib/imageCache', () => ({
  ensureImageCached: async (id: string) => `data:image/png;base64,${id}`,
  getCachedImage: (id: string) => `data:image/png;base64,${id}`,
  loadTemporaryImageThumbnail: async (id: string) => ({
    src: `data:image/png;base64,${id}`,
    release: vi.fn(),
  }),
}))

describe('Lightbox', () => {
  let root: ReturnType<typeof createRoot> | undefined

  afterEach(async () => {
    if (root) {
      await act(async () => root?.unmount())
      root = undefined
    }
    document.body.innerHTML = ''
    useStore.getState().setLightboxImageId(null)
    vi.unstubAllGlobals()
  })

  it('keeps image navigation and the thumbnail rail available above an open detail view', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    document.body.innerHTML = '<div id="app-layer"><div id="root"></div></div><div id="app-dialogs"></div><div id="confirm-dialogs"></div>'
    useStore.getState().setLightboxImageId('first', ['first', 'second'], null, {}, null, 0)
    root = createRoot(document.getElementById('root')!)

    await act(async () => root?.render(<Lightbox />))
    expect(document.querySelector('[aria-label="图像缩略图"]')).not.toBeNull()

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    })
    expect(useStore.getState().lightboxImageId).toBe('second')
    expect(document.querySelector('[aria-label="图像缩略图"]')).not.toBeNull()
  })
})
