import { diffLines } from "diff"

const ADJACENT_THRESHOLD = 6

export type DiffRange = {
  start: number
  end: number
  byteStart?: number
  byteEnd?: number
}

export const DiffRange = {
  create(char: number, charLen: number, byte: number, byteLen: number): DiffRange {
    return { start: char, end: char + charLen, byteStart: byte, byteEnd: byte + byteLen }
  },

  from(data: { start: number; end: number; byteOffset?: number; byteLength?: number }): DiffRange {
    return {
      start: data.start,
      end: data.end,
      byteStart: data.byteOffset != null && data.byteLength != null ? data.byteOffset : undefined,
      byteEnd: data.byteOffset != null && data.byteLength != null ? data.byteOffset + data.byteLength : undefined,
    }
  },

  toJSON(r: DiffRange) {
    return {
      start: r.start,
      end: r.end,
      byteOffset: r.byteStart,
      byteLength: r.byteEnd != null && r.byteStart != null ? r.byteEnd - r.byteStart : undefined,
    }
  },

  merge(a: DiffRange, b: DiffRange): DiffRange {
    return a.byteStart != null && a.byteEnd != null && b.byteStart != null && b.byteEnd != null
      ? {
          start: Math.min(a.start, b.start),
          end: Math.max(a.end, b.end),
          byteStart: Math.min(a.byteStart, b.byteStart),
          byteEnd: Math.max(a.byteEnd, b.byteEnd),
        }
      : {
          start: Math.min(a.start, b.start),
          end: Math.max(a.end, b.end),
        }
  },

  adjacent(a: DiffRange, b: DiffRange): boolean {
    return b.start - a.end <= ADJACENT_THRESHOLD
  },
}

const encoder = new TextEncoder()

function mapping(content: string): { map: number[]; bytes: number[] } {
  const map: number[] = []
  const bytes: number[] = []
  let char = 0
  let byte = 0
  const codepoints = Array.from(content)

  for (let i = 0; i < codepoints.length; i++) {
    const cp = codepoints[i]!
    map.push(char)
    bytes.push(byte)
    if (cp === "\r" && codepoints[i + 1] === "\n") {
      byte += 2
      char += 2
      i++
    } else {
      byte += encoder.encode(cp).length
      char++
    }
  }
  map.push(char)
  bytes.push(byte)

  return { map, bytes }
}

export function calculateRanges(oldContent: string, newContent: string): DiffRange[] {
  const offsets = mapping(newContent)
  const changes = diffLines(oldContent.replace(/\r\n/g, "\n"), newContent.replace(/\r\n/g, "\n"))
  const result: DiffRange[] = []
  let pos = 0

  for (const change of changes) {
    const len = Array.from(change.value).length
    if (change.added) {
      const start = offsets.map[pos] ?? newContent.length
      const idx = pos + len
      const end = idx < offsets.map.length ? offsets.map[idx]! : newContent.length
      const bStart = offsets.bytes[pos] ?? offsets.bytes[offsets.bytes.length - 1] ?? 0
      const bEnd = idx < offsets.bytes.length ? offsets.bytes[idx]! : (offsets.bytes[offsets.bytes.length - 1] ?? 0)
      result.push(DiffRange.create(start, end - start, bStart, bEnd - bStart))
      pos += len
    } else if (change.removed) {
      const start = offsets.map[pos] ?? newContent.length
      result.push(DiffRange.create(start, 0, offsets.bytes[pos] ?? offsets.bytes[offsets.bytes.length - 1] ?? 0, 0))
    } else {
      pos += len
    }
  }

  return merge(result)
}

function merge(ranges: DiffRange[]): DiffRange[] {
  if (!ranges.length) return ranges
  return ranges.reduce((acc, r) => {
    const last = acc[acc.length - 1]
    last && DiffRange.adjacent(last, r) ? (acc[acc.length - 1] = DiffRange.merge(last, r)) : acc.push(r)
    return acc
  }, [] as DiffRange[])
}
