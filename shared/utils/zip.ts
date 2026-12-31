import { deflateRawSync, inflateRawSync } from 'node:zlib'

const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  CRC_TABLE[i] = c >>> 0
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export interface ZipEntryInput {
  name: string
  data: string | Uint8Array
}

export interface ExtractedJsonEntry {
  path: string
  content: string
  parsed: unknown
}

function readU16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! | (bytes[offset + 1]! << 8)) >>> 0
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  )
}

function writeU16(target: Uint8Array, offset: number, val: number): void {
  target[offset] = val & 0xff
  target[offset + 1] = (val >>> 8) & 0xff
}

function writeU32(target: Uint8Array, offset: number, val: number): void {
  target[offset] = val & 0xff
  target[offset + 1] = (val >>> 8) & 0xff
  target[offset + 2] = (val >>> 16) & 0xff
  target[offset + 3] = (val >>> 24) & 0xff
}

/**
 * Pure TypeScript ZIP creator using node:zlib (deflate method 8).
 */
export function createZipArchive(entries: ZipEntryInput[]): Uint8Array {
  const localChunks: Uint8Array[] = []
  const centralChunks: Uint8Array[] = []
  let offset = 0

  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, '').replaceAll('\\', '/')
    const nameBytes = encoder.encode(cleanName)
    const rawBytes = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data
    const checksum = crc32(rawBytes)
    const compressed = new Uint8Array(deflateRawSync(rawBytes))

    // Local file header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.length)
    writeU32(localHeader, 0, 0x04034b50)
    writeU16(localHeader, 4, 20)
    writeU16(localHeader, 6, 0x0800) // UTF-8
    writeU16(localHeader, 8, 8) // Deflate
    writeU16(localHeader, 10, 0)
    writeU16(localHeader, 12, 0x5421)
    writeU32(localHeader, 14, checksum)
    writeU32(localHeader, 18, compressed.length)
    writeU32(localHeader, 22, rawBytes.length)
    writeU16(localHeader, 26, nameBytes.length)
    writeU16(localHeader, 28, 0)
    localHeader.set(nameBytes, 30)

    localChunks.push(localHeader, compressed)

    // Central directory header (46 bytes + name)
    const centralHeader = new Uint8Array(46 + nameBytes.length)
    writeU32(centralHeader, 0, 0x02014b50)
    writeU16(centralHeader, 4, 20)
    writeU16(centralHeader, 6, 20)
    writeU16(centralHeader, 8, 0x0800) // UTF-8
    writeU16(centralHeader, 10, 8) // Deflate
    writeU16(centralHeader, 12, 0)
    writeU16(centralHeader, 14, 0x5421)
    writeU32(centralHeader, 16, checksum)
    writeU32(centralHeader, 20, compressed.length)
    writeU32(centralHeader, 24, rawBytes.length)
    writeU16(centralHeader, 28, nameBytes.length)
    writeU16(centralHeader, 30, 0)
    writeU16(centralHeader, 32, 0)
    writeU16(centralHeader, 34, 0)
    writeU16(centralHeader, 36, 0)
    writeU32(centralHeader, 38, 0)
    writeU32(centralHeader, 42, offset)
    centralHeader.set(nameBytes, 46)

    centralChunks.push(centralHeader)
    offset += localHeader.length + compressed.length
  }

  let centralSize = 0
  for (const chunk of centralChunks) centralSize += chunk.length

  const endRecord = new Uint8Array(22)
  writeU32(endRecord, 0, 0x06054b50)
  writeU16(endRecord, 4, 0)
  writeU16(endRecord, 6, 0)
  writeU16(endRecord, 8, entries.length)
  writeU16(endRecord, 10, entries.length)
  writeU32(endRecord, 12, centralSize)
  writeU32(endRecord, 16, offset)
  writeU16(endRecord, 20, 0)

  const totalLength = offset + centralSize + endRecord.length
  const out = new Uint8Array(totalLength)
  let pos = 0
  for (const chunk of localChunks) {
    out.set(chunk, pos)
    pos += chunk.length
  }
  for (const chunk of centralChunks) {
    out.set(chunk, pos)
    pos += chunk.length
  }
  out.set(endRecord, pos)
  return out
}

const MAX_EXTRACTED_ENTRY_BYTES = 10 * 1024 * 1024
const MAX_TOTAL_EXTRACTED_BYTES = 50 * 1024 * 1024
const MAX_TOTAL_ZIP_ENTRIES = 2_000
const DEFAULT_MAX_ZIP_DEPTH = 2

export interface ExtractZipOptions {
  maxDepth?: number
  maxEntries?: number
  maxEntryBytes?: number
  maxTotalBytes?: number
}

interface ZipExtractionState {
  totalEntries: number
  totalBytes: number
  maxDepth: number
  maxEntries: number
  maxEntryBytes: number
  maxTotalBytes: number
  results: ExtractedJsonEntry[]
}

function extractZipRecursive(
  zipBytes: Uint8Array,
  prefix: string,
  depth: number,
  state: ZipExtractionState,
): void {
  if (zipBytes.length < 22) {
    throw new Error('Invalid ZIP archive: file too small')
  }

  // Locate End of Central Directory (EOCD) signature scanning backwards
  const minEocdOffset = Math.max(0, zipBytes.length - 65557)
  let eocdOffset = -1
  for (let i = zipBytes.length - 22; i >= minEocdOffset; i--) {
    if (readU32(zipBytes, i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: missing end of central directory record')
  }

  const archiveEntries = readU16(zipBytes, eocdOffset + 10)
  const centralDirOffset = readU32(zipBytes, eocdOffset + 16)
  let cursor = centralDirOffset

  for (let i = 0; i < archiveEntries; i++) {
    state.totalEntries += 1
    if (state.totalEntries > state.maxEntries) {
      throw new Error(`ZIP archive exceeds maximum total entry count (${state.maxEntries})`)
    }

    if (cursor + 46 > zipBytes.length || readU32(zipBytes, cursor) !== 0x02014b50) {
      throw new Error('Invalid ZIP archive: corrupt central directory entry')
    }

    const compressionMethod = readU16(zipBytes, cursor + 10)
    const compressedSize = readU32(zipBytes, cursor + 20)
    const uncompressedSize = readU32(zipBytes, cursor + 24)
    const fileNameLength = readU16(zipBytes, cursor + 28)
    const extraLength = readU16(zipBytes, cursor + 30)
    const commentLength = readU16(zipBytes, cursor + 32)
    const localHeaderOffset = readU32(zipBytes, cursor + 42)

    const nextCursor = cursor + 46 + fileNameLength + extraLength + commentLength
    if (nextCursor > zipBytes.length) {
      throw new Error('Invalid ZIP archive: corrupt central directory entry')
    }

    const entryPath = decoder
      .decode(zipBytes.subarray(cursor + 46, cursor + 46 + fileNameLength))
      .replaceAll('\\', '/')
    cursor = nextCursor

    // Skip directories, __MACOSX metadata, dotfiles, and path-traversal entries
    const segments = entryPath.split('/')
    const basename = segments[segments.length - 1] || ''
    if (
      entryPath.endsWith('/') ||
      entryPath.startsWith('/') ||
      entryPath.startsWith('__MACOSX/') ||
      entryPath.includes('/__MACOSX/') ||
      segments.includes('..') ||
      entryPath.includes('..') ||
      basename.startsWith('.')
    ) {
      continue
    }

    const lowerPath = entryPath.toLowerCase()
    const isJson = lowerPath.endsWith('.json')
    const isNestedZip = lowerPath.endsWith('.zip') && depth < state.maxDepth
    if (!isJson && !isNestedZip) {
      continue
    }

    const displayPath = prefix ? `${prefix}::${entryPath}` : entryPath

    if (
      uncompressedSize > state.maxEntryBytes ||
      (compressionMethod === 0 && compressedSize > state.maxEntryBytes)
    ) {
      throw new Error(`ZIP entry ${displayPath} exceeds 10 MB limit`)
    }

    if (
      localHeaderOffset + 30 > zipBytes.length ||
      readU32(zipBytes, localHeaderOffset) !== 0x04034b50
    ) {
      throw new Error(`Invalid ZIP local header for ${displayPath}`)
    }

    const localNameLen = readU16(zipBytes, localHeaderOffset + 26)
    const localExtraLen = readU16(zipBytes, localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + compressedSize
    if (dataEnd > zipBytes.length) {
      throw new Error(`Truncated ZIP entry data for ${displayPath}`)
    }

    const compressedSlice = zipBytes.subarray(dataStart, dataEnd)
    let rawBytes: Uint8Array
    if (compressionMethod === 0) {
      rawBytes = compressedSlice
    } else if (compressionMethod === 8) {
      rawBytes = new Uint8Array(
        inflateRawSync(compressedSlice, { maxOutputLength: state.maxEntryBytes }),
      )
    } else {
      throw new Error(`Unsupported ZIP compression method ${compressionMethod} in ${displayPath}`)
    }

    if (rawBytes.length > state.maxEntryBytes) {
      throw new Error(`ZIP entry ${displayPath} exceeds 10 MB limit`)
    }

    state.totalBytes += rawBytes.length
    if (state.totalBytes > state.maxTotalBytes) {
      throw new Error('ZIP archive exceeds maximum total extracted size (50 MB)')
    }

    if (isNestedZip) {
      extractZipRecursive(rawBytes, displayPath, depth + 1, state)
    } else {
      const content = decoder.decode(rawBytes)
      const parsed = JSON.parse(content)
      state.results.push({ path: displayPath, content, parsed })
    }
  }
}

/**
 * Pure TypeScript ZIP reader supporting Stored (0) and Deflate (8) entries.
 * Extracts and JSON-parses all non-hidden .json files across directories and nested .zip archives
 * (bounded to maxDepth = 2 with shared cumulative entry-count and uncompressed-byte limits).
 */
export function extractJsonFilesFromZip(
  zipBytes: Uint8Array,
  options: ExtractZipOptions = {},
): ExtractedJsonEntry[] {
  const state: ZipExtractionState = {
    totalEntries: 0,
    totalBytes: 0,
    maxDepth: Math.max(0, options.maxDepth ?? DEFAULT_MAX_ZIP_DEPTH),
    maxEntries: Math.max(1, options.maxEntries ?? MAX_TOTAL_ZIP_ENTRIES),
    maxEntryBytes: Math.max(1, options.maxEntryBytes ?? MAX_EXTRACTED_ENTRY_BYTES),
    maxTotalBytes: Math.max(1, options.maxTotalBytes ?? MAX_TOTAL_EXTRACTED_BYTES),
    results: [],
  }
  extractZipRecursive(zipBytes, '', 0, state)
  return state.results
}
