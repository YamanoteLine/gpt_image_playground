const viewedListeners = new Map<string, Set<() => void>>()

export function subscribeToGalleryTaskViewed(taskId: string, listener: () => void) {
  let listeners = viewedListeners.get(taskId)
  if (!listeners) {
    listeners = new Set()
    viewedListeners.set(taskId, listeners)
  }
  listeners.add(listener)
  return () => {
    listeners?.delete(listener)
    if (listeners?.size === 0 && viewedListeners.get(taskId) === listeners) viewedListeners.delete(taskId)
  }
}

export function notifyGalleryTaskViewed(taskId: string) {
  viewedListeners.get(taskId)?.forEach((listener) => listener())
}
