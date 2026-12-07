import { describe, expect, it, vi } from 'vitest'
import { notifyGalleryTaskViewed, subscribeToGalleryTaskViewed } from './galleryTaskViewed'

describe('gallery task viewed subscriptions', () => {
  it('notifies mounted cards and releases the subscriber after cleanup', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeToGalleryTaskViewed('task-a', listener)

    notifyGalleryTaskViewed('task-a')
    expect(listener).toHaveBeenCalledOnce()

    unsubscribe()
    notifyGalleryTaskViewed('task-a')
    expect(listener).toHaveBeenCalledOnce()
  })
})
