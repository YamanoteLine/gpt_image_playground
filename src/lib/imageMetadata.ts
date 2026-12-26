import { unzlibSync } from 'fflate'

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
const XMP_KEYWORD = 'XML:com.adobe.xmp'
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export interface ImageMetadata {
  format: string
  width?: number
  height?: number
  prompt: string
  fields: { name: string; value: string }[]
}

export function isPng(bytes: Uint8Array) {
  return PNG_SIGNATURE.every((value, idx) => bytes[idx] === value)
}

function readPngChunks(bytes: Uint8Array) {
  if (!isPng(bytes)) throw new Error('Invalid PNG signature')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const chunks: { type: string; start: number; end: number; data: Uint8Array }[] = []
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset)
    const end = offset + length + 12
    if (end > bytes.length) throw new Error('Invalid PNG chunk length')
    const type = decoder.decode(bytes.subarray(offset + 4, offset + 8))
    chunks.push({ type, start: offset, end, data: bytes.subarray(offset + 8, offset + 8 + length) })
    offset = end
    if (type === 'IEND') return chunks
  }
  throw new Error('Missing PNG IEND chunk')
}

export function writePngPrompt(bytes: Uint8Array, prompt: string) {
  const chunks = readPngChunks(bytes)
  const escaped = prompt.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
  const xml = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:gip="https://gpt-image-playground.app/ns/1.0/"><gip:Prompt>' + escaped + '</gip:Prompt><dc:description><rdf:Alt><rdf:li xml:lang="x-default">' + escaped + '</rdf:li></rdf:Alt></dc:description></rdf:Description></rdf:RDF></x:xmpmeta>'
  const data = encoder.encode(XMP_KEYWORD + '\0\0\0\0\0' + xml)
  const chunk = new Uint8Array(data.length + 12)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, data.length)
  chunk.set(encoder.encode('iTXt'), 4)
  chunk.set(data, 8)
  let crc = 0xffffffff
  for (const byte of chunk.subarray(4, chunk.length - 4)) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  view.setUint32(chunk.length - 4, (crc ^ 0xffffffff) >>> 0)
  const retained = chunks.filter((item) => !(item.type === 'iTXt' && decoder.decode(item.data.subarray(0, item.data.indexOf(0))) === XMP_KEYWORD))
  const output = new Uint8Array(8 + chunk.length + retained.reduce((size, item) => size + item.end - item.start, 0))
  output.set(bytes.subarray(0, 8))
  let offset = 8
  for (const item of retained) {
    if (item.type === 'IEND') {
      output.set(chunk, offset)
      offset += chunk.length
    }
    output.set(bytes.subarray(item.start, item.end), offset)
    offset += item.end - item.start
  }
  return output
}

function readXmpPrompt(xml: string) {
  const decodeXml = (value: string) => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
  if (typeof DOMParser === 'undefined') {
    const match = xml.match(/<gip:Prompt(?:\s[^>]*)?>([\s\S]*?)<\/gip:Prompt>/)
      ?? xml.match(/<rdf:li(?:\s[^>]*)?>([\s\S]*?)<\/rdf:li>/)
    return match ? decodeXml(match[1]) : ''
  }
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) return ''
  const own = doc.getElementsByTagNameNS('https://gpt-image-playground.app/ns/1.0/', 'Prompt')[0]
  if (own) return own.textContent ?? ''
  const description = doc.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', 'description')[0]
  return description?.getElementsByTagNameNS('http://www.w3.org/1999/02/22-rdf-syntax-ns#', 'li')[0]?.textContent ?? description?.textContent ?? ''
}

export function readImageMetadata(bytes: Uint8Array, mime = ''): ImageMetadata {
  const result: ImageMetadata = { format: mime || 'Unknown', prompt: '', fields: [] }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const addXmp = (xml: string) => {
    result.fields.push({ name: 'XMP', value: xml })
    result.prompt = readXmpPrompt(xml) || result.prompt
  }
  if (isPng(bytes)) {
    result.format = 'PNG'
    for (const chunk of readPngChunks(bytes)) {
      if (chunk.type === 'IHDR' && chunk.data.length === 13) {
        result.width = view.getUint32(chunk.start + 8)
        result.height = view.getUint32(chunk.start + 12)
      }
      if (!['iTXt', 'tEXt', 'zTXt'].includes(chunk.type)) continue
      const end = chunk.data.indexOf(0)
      if (end < 1) continue
      const name = new TextDecoder('iso-8859-1').decode(chunk.data.subarray(0, end))
      try {
        let text: string
        if (chunk.type === 'iTXt') {
          const languageEnd = chunk.data.indexOf(0, end + 3)
          const translatedEnd = chunk.data.indexOf(0, languageEnd + 1)
          if (languageEnd < 0 || translatedEnd < 0) continue
          const data = chunk.data.subarray(translatedEnd + 1)
          text = decoder.decode(chunk.data[end + 1] === 1 ? unzlibSync(data) : data)
        } else {
          const data = chunk.data.subarray(end + (chunk.type === 'zTXt' ? 2 : 1))
          text = new TextDecoder('iso-8859-1').decode(chunk.type === 'zTXt' ? unzlibSync(data) : data)
        }
        if (name === XMP_KEYWORD) addXmp(text)
        else result.fields.push({ name, value: text })
      } catch (err) {
        console.warn('无法解码图像文本元数据', err)
      }
    }
    return result
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    result.format = 'JPEG'
    let offset = 2
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) break
      const marker = bytes[offset + 1]
      if (marker === 0xda || marker === 0xd9) break
      const length = view.getUint16(offset + 2)
      if (length < 2 || offset + length + 2 > bytes.length) break
      const data = bytes.subarray(offset + 4, offset + 2 + length)
      if (marker === 0xe1) {
        const prefix = decoder.decode(data.subarray(0, 29))
        if (prefix === 'http://ns.adobe.com/xap/1.0/\0') addXmp(decoder.decode(data.subarray(29)))
        else if (decoder.decode(data.subarray(0, 6)) === 'Exif\0\0') result.fields.push({ name: 'EXIF', value: decoder.decode(data).replace(/[\u0000-\u001f]/g, ' ').trim() })
      }
      if (marker === 0xfe) result.fields.push({ name: 'Comment', value: decoder.decode(data) })
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && data.length >= 5) {
        result.height = view.getUint16(offset + 5)
        result.width = view.getUint16(offset + 7)
      }
      offset += length + 2
    }
    return result
  }
  if (decoder.decode(bytes.subarray(0, 4)) === 'RIFF' && decoder.decode(bytes.subarray(8, 12)) === 'WEBP') {
    result.format = 'WebP'
    let offset = 12
    while (offset + 8 <= bytes.length) {
      const type = decoder.decode(bytes.subarray(offset, offset + 4))
      const length = view.getUint32(offset + 4, true)
      if (offset + 8 + length > bytes.length) break
      if (type === 'XMP ') addXmp(decoder.decode(bytes.subarray(offset + 8, offset + 8 + length)))
      offset += 8 + length + (length % 2)
    }
  }
  return result
}
