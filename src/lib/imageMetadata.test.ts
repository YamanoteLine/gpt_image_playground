/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest'
import { readImageMetadata } from './imageMetadata'
import { embedPromptInPng } from './pngPromptMetadata'

const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
const encoder = new TextEncoder()

function createChunk(type: string, data = new Uint8Array()) {
  const chunk = new Uint8Array(12 + data.length)
  new DataView(chunk.buffer).setUint32(0, data.length)
  chunk.set(encoder.encode(type), 4)
  chunk.set(data, 8)
  return chunk
}

function createHeader(width = 640, height = 480) {
  const data = new Uint8Array(13)
  const view = new DataView(data.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  data[8] = 8
  data[9] = 6
  return createChunk('IHDR', data)
}

function createPng(...chunks: Uint8Array[]) {
  return new Blob([signature, ...chunks], { type: 'image/png' })
}

describe('PNG 图像元数据读取', () => {
  it('读取尺寸并保留完整的 XMP 中文 Prompt（包括首尾空格和换行）', async () => {
    const source = createPng(createHeader(), createChunk('IDAT'), createChunk('IEND'))
    const prompt = '  一只熊猫在竹林中\n' + '完整中文描述 '.repeat(1_000) + '  '
    const withPrompt = await embedPromptInPng(source, prompt)

    const metadata = await readImageMetadata(withPrompt)

    expect(metadata.format).toBe('PNG')
    expect(metadata.width).toBe(640)
    expect(metadata.height).toBe(480)
    expect(metadata.bitDepth).toBe(8)
    expect(metadata.colorType).toBe(6)
    expect(metadata.prompt).toBe(prompt)
  })

  it('读取 PNG 文本块，并为没有元数据的非 PNG 返回空结果', async () => {
    const text = new Uint8Array([...encoder.encode('Comment'), 0, ...encoder.encode('测试注释')])
    const png = createPng(createHeader(12, 34), createChunk('tEXt', text), createChunk('IEND'))
    const metadata = await readImageMetadata(png)

    expect(metadata.textEntries).toEqual([{ keyword: 'Comment', value: '测试注释' }])
    expect(await readImageMetadata(new Blob(['not an image'], { type: 'image/jpeg' }))).toMatchObject({
      format: 'other',
      prompt: null,
      width: null,
      height: null,
    })
  })

  it('损坏或截断的 PNG 报告可读错误', async () => {
    const truncated = createPng(createHeader())
    await expect(readImageMetadata(truncated)).rejects.toThrow('PNG')
  })
})
