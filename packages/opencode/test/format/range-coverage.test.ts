import { describe, expect, test } from "bun:test"
import fs from "fs"
import path from "path"

const SRC_DIR = path.resolve(__dirname, "../../src")

async function scan(dir: string): Promise<string[]> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) return scan(full)
      if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) return [full]
      return []
    }),
  )
  return nested.flat()
}

describe("File.Event.Edited range coverage", () => {
  test("every Bus.publish(File.Event.Edited) in files that calculate ranges includes ranges", async () => {
    const files = await scan(SRC_DIR)
    const missing: string[] = []

    for (const file of files) {
      const content = await fs.promises.readFile(file, "utf-8")
      // Only check files that use calculateRanges — those are expected to
      // propagate ranges through both Format.file and the event payload.
      if (!content.includes("calculateRanges")) continue

      const lines = content.split("\n")

      for (let i = 0; i < lines.length; i++) {
        if (!lines[i]!.includes("Bus.publish(File.Event.Edited")) continue

        // Collect lines from the publish call to the closing })
        // to check for the ranges property in the event payload
        const block = lines.slice(i, Math.min(i + 8, lines.length)).join("\n")
        if (!block.includes("ranges:") && !block.includes("ranges :")) {
          const rel = path.relative(SRC_DIR, file)
          missing.push(`${rel}:${i + 1}`)
        }
      }
    }

    expect(missing).toEqual([])
  })

  test("every Format.file() call in files that calculate ranges passes ranges", async () => {
    const files = await scan(SRC_DIR)
    const missing: string[] = []

    for (const file of files) {
      const content = await fs.promises.readFile(file, "utf-8")
      if (!content.includes("calculateRanges")) continue

      const lines = content.split("\n")

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!
        if (!line.includes("Format.file(")) continue
        // Format.file(filePath, ranges) — second arg must be present
        if (!line.includes(",")) {
          const rel = path.relative(SRC_DIR, file)
          missing.push(`${rel}:${i + 1}`)
        }
      }
    }

    expect(missing).toEqual([])
  })
})
