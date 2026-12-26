import { describe, expect, it } from 'vitest'
import { readImageMetadata, writePngPrompt } from './imageMetadata'

const crc32 = (bytes: Uint8Array) => {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

const chunk = (type: string, data: Uint8Array) => {
  const output = new Uint8Array(data.length + 12)
  const view = new DataView(output.buffer)
  view.setUint32(0, data.length)
  output.set(new TextEncoder().encode(type), 4)
  output.set(data, 8)
  view.setUint32(output.length - 4, crc32(output.subarray(4, output.length - 4)))
  return output
}

const emptyPng = () => {
  const header = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, 1)
  view.setUint32(4, 1)
  ihdr[8] = 8
  ihdr[9] = 6
  const idat = chunk('IDAT', new Uint8Array())
  const iend = chunk('IEND', new Uint8Array())
  const output = new Uint8Array(header.length + 25 + idat.length + iend.length)
  output.set(header)
  output.set(chunk('IHDR', ihdr), header.length)
  output.set(idat, header.length + 25)
  output.set(iend, header.length + 25 + idat.length)
  return output
}

describe('image metadata', () => {
  it('把完整中文 Prompt 以 UTF-8 XMP 写入并读回 PNG', () => {
    const prompt = '长提示词：' + '中文描述、细节与参数。'.repeat(3000)
    const metadata = readImageMetadata(writePngPrompt(emptyPng(), prompt), 'image/png')
    expect(metadata.format).toBe('PNG')
    expect(metadata.width).toBe(1)
    expect(metadata.height).toBe(1)
    expect(metadata.prompt).toBe(prompt)
  })
})
