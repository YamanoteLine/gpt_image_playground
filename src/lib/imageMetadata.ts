const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
const XMP_KEYWORD = 'XML:com.adobe.xmp'
const DC_NAMESPACE = 'http://purl.org/dc/elements/1.1/'
const RDF_NAMESPACE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'
const XMP_NAMESPACE = 'http://ns.adobe.com/xap/1.0/'

export interface ImageTextMetadata {
  keyword: string
  value: string
}

export interface ImageMetadata {
  format: 'PNG' | 'other'
  width: number | null
  height: number | null
  bitDepth: number | null
  colorType: number | null
  prompt: string | null
  title: string | null
  creator: string | null
  createdAt: string | null
  creatorTool: string | null
  textEntries: ImageTextMetadata[]
}

function findNull(bytes: Uint8Array, start: number) {
  const end = bytes.indexOf(0, start)
  return end < 0 ? bytes.length : end
}

function decodeText(bytes: Uint8Array) {
  return new TextDecoder('utf-8').decode(bytes)
}

async function inflate(bytes: Uint8Array) {
  if (typeof DecompressionStream === 'undefined') return null
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  } catch {
    return null
  }
}

async function readPngText(type: string, data: Uint8Array) {
  const keywordEnd = findNull(data, 0)
  if (keywordEnd === data.length) return null
  const keyword = new TextDecoder('latin1').decode(data.subarray(0, keywordEnd))

  if (type === 'tEXt') {
    return { keyword, value: new TextDecoder('latin1').decode(data.subarray(keywordEnd + 1)) }
  }

  if (type === 'zTXt') {
    if (keywordEnd + 2 >= data.length || data[keywordEnd + 1] !== 0) return null
    const value = await inflate(data.subarray(keywordEnd + 2))
    return value ? { keyword, value: new TextDecoder('latin1').decode(value) } : null
  }

  let offset = keywordEnd + 1
  if (offset + 2 > data.length) return null
  const compressed = data[offset] === 1
  offset += 2
  const languageEnd = findNull(data, offset)
  if (languageEnd === data.length) return null
  offset = languageEnd + 1
  const translatedEnd = findNull(data, offset)
  if (translatedEnd === data.length) return null
  offset = translatedEnd + 1
  const text = compressed ? await inflate(data.subarray(offset)) : data.subarray(offset)
  if (!text) return null
  return { keyword, value: decodeText(text) }
}

function getXmpValue(xml: Document, namespace: string, name: string, preserveWhitespace = false) {
  const property = xml.getElementsByTagNameNS(namespace, name)[0]
  if (!property) return null
  const items = property.getElementsByTagNameNS(RDF_NAMESPACE, 'li')
  const readValue = (element: Element) => {
    const value = element.textContent ?? ''
    return value.trim() ? (preserveWhitespace ? value : value.trim()) : null
  }
  if (!items.length) return readValue(property)
  const values = Array.from(items)
  const defaultValue = values.find((item) => item.getAttributeNS('http://www.w3.org/XML/1998/namespace', 'lang') === 'x-default')
  return (defaultValue && readValue(defaultValue)) || readValue(values[0])
}

function parseXmp(packet: string) {
  try {
    const xml = new DOMParser().parseFromString(packet, 'application/xml')
    if (xml.getElementsByTagName('parsererror').length) return null
    return {
      // Prompt 可能包含有意义的首尾空格或换行，必须原样返回以便复制。
      prompt: getXmpValue(xml, DC_NAMESPACE, 'description', true),
      title: getXmpValue(xml, DC_NAMESPACE, 'title'),
      creator: getXmpValue(xml, DC_NAMESPACE, 'creator'),
      createdAt: getXmpValue(xml, XMP_NAMESPACE, 'CreateDate'),
      creatorTool: getXmpValue(xml, XMP_NAMESPACE, 'CreatorTool'),
    }
  } catch {
    return null
  }
}

/** 只读取 PNG 块头和文本块，跳过图像像素数据。 */
export async function readImageMetadata(file: Blob): Promise<ImageMetadata> {
  const empty: ImageMetadata = {
    format: 'other', width: null, height: null, bitDepth: null, colorType: null,
    prompt: null, title: null, creator: null, createdAt: null, creatorTool: null, textEntries: [],
  }
  if (file.size < PNG_SIGNATURE.length) return empty

  const signature = new Uint8Array(await file.slice(0, PNG_SIGNATURE.length).arrayBuffer())
  if (!PNG_SIGNATURE.every((byte, index) => signature[index] === byte)) return empty

  const metadata: ImageMetadata = { ...empty, format: 'PNG' }
  let offset = PNG_SIGNATURE.length
  let foundEnd = false
  while (offset + 12 <= file.size) {
    const header = new Uint8Array(await file.slice(offset, offset + 8).arrayBuffer())
    const length = new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(0)
    const type = String.fromCharCode(...header.subarray(4, 8))
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > file.size) throw new Error('PNG 文件数据不完整')

    if (type === 'IHDR') {
      if (length !== 13) throw new Error('PNG 图像头格式无效')
      const data = new Uint8Array(await file.slice(dataStart, dataEnd).arrayBuffer())
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
      metadata.width = view.getUint32(0)
      metadata.height = view.getUint32(4)
      metadata.bitDepth = data[8]
      metadata.colorType = data[9]
    } else if (type === 'iTXt' || type === 'tEXt' || type === 'zTXt') {
      const data = new Uint8Array(await file.slice(dataStart, dataEnd).arrayBuffer())
      const entry = await readPngText(type, data)
      if (entry?.keyword === XMP_KEYWORD) {
        const xmp = parseXmp(entry.value)
        if (xmp) Object.assign(metadata, xmp)
      } else if (entry) {
        metadata.textEntries.push(entry)
      }
    }

    offset = dataEnd + 4
    if (type === 'IEND') {
      foundEnd = true
      break
    }
  }

  if (!foundEnd) throw new Error('PNG 文件缺少结束标记')
  return metadata
}
