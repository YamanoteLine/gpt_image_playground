const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
const XMP_KEYWORD = new TextEncoder().encode('XML:com.adobe.xmp')
const CHUNK_TYPE = new TextEncoder().encode('iTXt')
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})

function escapeXml(value: string) {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/\r/g, '&#xD;')
}

function createXmpPacket(prompt: string) {
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/">\n <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">\n   <dc:description><rdf:Alt><rdf:li xml:lang="x-default" xml:space="preserve">${escapeXml(prompt)}</rdf:li></rdf:Alt></dc:description>\n  </rdf:Description>\n </rdf:RDF>\n</x:xmpmeta>\n<?xpacket end="w"?>`
}

function updateCrc(crc: number, bytes: Uint8Array) {
  let value = crc
  for (const byte of bytes) value = (value >>> 8) ^ crcTable[(value ^ byte) & 0xff]
  return value
}

function createXmpChunk(prompt: string) {
  const packet = new TextEncoder().encode(createXmpPacket(prompt))
  const keywordSeparator = new Uint8Array([0])
  const textMetadata = new Uint8Array([0, 0, 0, 0])
  const dataLength = XMP_KEYWORD.length + keywordSeparator.length + textMetadata.length + packet.length
  if (dataLength > 0x7fffffff) return null

  const lengthBytes = new Uint8Array(4)
  new DataView(lengthBytes.buffer).setUint32(0, dataLength)
  let crc = updateCrc(0xffffffff, CHUNK_TYPE)
  crc = updateCrc(crc, XMP_KEYWORD)
  crc = updateCrc(crc, keywordSeparator)
  crc = updateCrc(crc, textMetadata)
  crc = updateCrc(crc, packet)
  const crcBytes = new Uint8Array(4)
  new DataView(crcBytes.buffer).setUint32(0, (crc ^ 0xffffffff) >>> 0)

  return [lengthBytes, CHUNK_TYPE, XMP_KEYWORD, keywordSeparator, textMetadata, packet, crcBytes]
}

async function hasPngSignature(blob: Blob) {
  if (blob.size < PNG_SIGNATURE.length) return false
  const signature = new Uint8Array(await blob.slice(0, PNG_SIGNATURE.length).arrayBuffer())
  return PNG_SIGNATURE.every((byte, index) => signature[index] === byte)
}

async function isXmpITxtChunk(blob: Blob, dataStart: number, dataLength: number) {
  if (dataLength < XMP_KEYWORD.length + 1) return false
  const prefix = new Uint8Array(await blob.slice(dataStart, dataStart + XMP_KEYWORD.length + 1).arrayBuffer())
  return XMP_KEYWORD.every((byte, index) => prefix[index] === byte) && prefix[XMP_KEYWORD.length] === 0
}

async function addPngPromptMetadata(blob: Blob, prompt: string) {
  if (!(await hasPngSignature(blob))) return blob

  const removeChunks: Array<{ start: number; end: number }> = []
  let insertAt = -1
  let offset = PNG_SIGNATURE.length
  while (offset + 12 <= blob.size) {
    const header = new Uint8Array(await blob.slice(offset, offset + 8).arrayBuffer())
    const length = new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(0)
    const type = String.fromCharCode(...header.slice(4, 8))
    const dataStart = offset + 8
    const chunkEnd = dataStart + length + 4
    if (chunkEnd > blob.size) return blob

    if (type === 'iTXt' && await isXmpITxtChunk(blob, dataStart, length)) {
      removeChunks.push({ start: offset, end: chunkEnd })
    }
    if (type === 'IEND') {
      if (length !== 0) return blob
      insertAt = offset
      break
    }
    offset = chunkEnd
  }
  if (insertAt < 0) return blob

  const xmpChunk = createXmpChunk(prompt)
  if (!xmpChunk) return blob

  const parts: BlobPart[] = []
  let cursor = 0
  for (const chunk of removeChunks) {
    parts.push(blob.slice(cursor, chunk.start))
    cursor = chunk.end
  }
  parts.push(blob.slice(cursor, insertAt), ...xmpChunk, blob.slice(insertAt))
  return new Blob(parts, { type: 'image/png' })
}

/** 在 PNG 的 XMP 文本块中记录完整 prompt，不解码或重新编码像素。 */
export async function embedPromptInPng(blob: Blob, prompt: string) {
  try {
    return await addPngPromptMetadata(blob, prompt)
  } catch (err) {
    console.warn('写入 PNG prompt 元数据失败，保留原图下载', err)
    return blob
  }
}
