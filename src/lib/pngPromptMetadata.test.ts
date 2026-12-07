import { describe, expect, it } from 'vitest'
import { embedPromptInPng } from './pngPromptMetadata'

const pngSignature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
const encoder = new TextEncoder()
const decoder = new TextDecoder()

function createChunk(type: string, data = new Uint8Array()) {
  const chunk = new Uint8Array(12 + data.length)
  new DataView(chunk.buffer).setUint32(0, data.length)
  chunk.set(encoder.encode(type), 4)
  chunk.set(data, 8)
  return chunk
}

function createPng(...chunks: Uint8Array[]) {
  return new Blob([pngSignature, ...chunks], { type: 'image/png' })
}

function getCrc(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

async function getXmpPackets(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const packets: Array<{ text: string; crc: number; expectedCrc: number }> = []
  let offset = pngSignature.length
  while (offset + 12 <= bytes.length) {
    const length = new DataView(bytes.buffer, bytes.byteOffset + offset, 8).getUint32(0)
    const type = decoder.decode(bytes.subarray(offset + 4, offset + 8))
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    if (type === 'iTXt') {
      const keywordEnd = data.indexOf(0)
      if (decoder.decode(data.subarray(0, keywordEnd)) === 'XML:com.adobe.xmp') {
        const crcStart = offset + 4
        packets.push({
          text: decoder.decode(data.subarray(keywordEnd + 5)),
          crc: getCrc(bytes.subarray(crcStart, crcStart + 4 + length)),
          expectedCrc: new DataView(bytes.buffer, bytes.byteOffset + crcStart + 4 + length, 4).getUint32(0),
        })
      }
    }
    offset += length + 12
    if (type === 'IEND') break
  }
  return { packets, bytes }
}

describe('PNG prompt XMP 元数据', () => {
  it('用 UTF-8 XMP 记录完整中文 prompt，保留原始图像数据', async () => {
    const imageData = encoder.encode('original-pixel-data')
    const source = createPng(createChunk('IHDR'), createChunk('IDAT', imageData), createChunk('IEND'))
    const prompt = `一只熊猫 & 一只猫 <${'中文'.repeat(5_000)}>`

    const result = await embedPromptInPng(source, prompt)
    const parsed = await getXmpPackets(result)

    expect(parsed.packets).toHaveLength(1)
    expect(parsed.packets[0].text).toContain('一只熊猫 &amp; 一只猫 &lt;')
    expect(parsed.packets[0].text).toContain(`${'中文'.repeat(5_000)}&gt;`)
    expect(parsed.packets[0].crc).toBe(parsed.packets[0].expectedCrc)
    expect(decoder.decode(parsed.bytes)).toContain('original-pixel-data')
  })

  it('重新下载时替换旧 prompt 元数据，不累积多个 XMP 块', async () => {
    const source = createPng(createChunk('IHDR'), createChunk('IDAT'), createChunk('IEND'))
    const first = await embedPromptInPng(source, '旧 prompt')
    const second = await embedPromptInPng(first, '新的中文 prompt')
    const parsed = await getXmpPackets(second)

    expect(parsed.packets).toHaveLength(1)
    expect(parsed.packets[0].text).toContain('新的中文 prompt')
    expect(parsed.packets[0].text).not.toContain('旧 prompt')
  })

  it('非 PNG 文件原样返回', async () => {
    const jpeg = new Blob([encoder.encode('not a png')], { type: 'image/jpeg' })
    expect(await embedPromptInPng(jpeg, 'prompt')).toBe(jpeg)
  })
})
