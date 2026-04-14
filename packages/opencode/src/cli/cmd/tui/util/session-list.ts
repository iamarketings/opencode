import type { Session } from "@opencode-ai/sdk/v2"

export function sessionList(input: Session[], limit: number, current: string | undefined, searching: boolean) {
  const list = input.filter((x) => x.parentID === undefined).toSorted((a, b) => b.time.updated - a.time.updated)
  if (searching) return list

  const slice = list.slice(0, limit)
  if (!current) return slice
  if (slice.some((x) => x.id === current)) return slice

  const item = list.find((x) => x.id === current)
  if (!item) return slice

  const trimmed = list.filter((x) => x.id !== current).slice(0, Math.max(0, limit - 1))
  const index = trimmed.findIndex((x) => x.time.updated <= item.time.updated)
  if (index === -1) return [...trimmed, item]
  return [...trimmed.slice(0, index), item, ...trimmed.slice(index)]
}
