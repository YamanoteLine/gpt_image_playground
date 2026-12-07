// @vitest-environment jsdom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeMultipleTasks, useStore } from '../../store'
import ConfirmDialog from '../ConfirmDialog'
import InputBatchBars from './inputBatchBars'

vi.mock('../../store', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../store')>(),
  removeMultipleTasks: vi.fn(async () => undefined),
}))

describe('画廊 Delete 快捷键', () => {
  let root: Root
  let container: HTMLDivElement
  let dialogLayer: HTMLDivElement

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    useStore.setState({
      appMode: 'gallery',
      selectedTaskIds: ['task-a'],
      selectedFavoriteCollectionIds: [],
      filterFavorite: false,
      activeFavoriteCollectionId: null,
      confirmDialog: null,
      tasks: [],
    })
    container = document.createElement('div')
    dialogLayer = document.createElement('div')
    dialogLayer.id = 'confirm-dialogs'
    document.body.append(container, dialogLayer)
    root = createRoot(container)
    act(() => root.render(<><InputBatchBars /><ConfirmDialog /></>))
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    dialogLayer.remove()
    vi.mocked(removeMultipleTasks).mockClear()
    vi.unstubAllGlobals()
  })

  it('先打开删除确认框，再按 Delete 确认删除', () => {
    const firstPress = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })
    act(() => document.dispatchEvent(firstPress))

    expect(firstPress.defaultPrevented).toBe(true)
    expect(useStore.getState().confirmDialog).toMatchObject({ title: '批量删除', confirmOnDeleteKey: true })

    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })))

    expect(removeMultipleTasks).toHaveBeenCalledWith(['task-a'])
    expect(useStore.getState().confirmDialog).toBeNull()
  })

  it('焦点在文本输入框时不触发删除', () => {
    const input = document.createElement('input')
    document.body.appendChild(input)
    const event = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })

    act(() => input.dispatchEvent(event))

    expect(event.defaultPrevented).toBe(false)
    expect(useStore.getState().confirmDialog).toBeNull()
    input.remove()
  })
})
