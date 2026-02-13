import { describe, expect, test } from "bun:test"
import * as Formatter from "../../src/format/formatter"
import { calculateRanges, DiffRange } from "../../src/format/diff-range"

const range = (start: number, end: number, byteStart?: number, byteEnd?: number): DiffRange => ({
  start,
  end,
  byteStart,
  byteEnd,
})

function cmdFor(f: Formatter.Info): string[] {
  if (f.name === "prettier") return ["/usr/local/bin/prettier", "--write", "test.xyz"]
  if (f.name === "clang-format") return ["clang-format", "-i", "test.xyz"]
  return ["unknown", "test.xyz"]
}

// Collect formatter objects exported from the module
const formatters = Object.values(Formatter).filter(
  (v): v is Formatter.Info => typeof v === "object" && v !== null && "name" in v && "extensions" in v,
)

// ------------------------------------------------------------------
// Ensure we know exactly which formatters support range formatting.
// If someone adds buildRangeCommand to a new formatter, this set must
// be updated — forcing them to also add dedicated tests below.
// ------------------------------------------------------------------
const EXPECTED_RANGE_FORMATTERS = new Set(["prettier", "clang-format"])

describe("formatter range coverage", () => {
  test("all formatters are discovered", () => {
    expect(formatters.length).toBeGreaterThanOrEqual(26)
  })

  test("set of formatters with buildRangeCommand matches expected list", () => {
    const actual = new Set(formatters.filter((f) => f.buildRangeCommand).map((f) => f.name))
    expect(actual).toEqual(EXPECTED_RANGE_FORMATTERS)
  })

  test("every buildRangeCommand returns string[][] (array of commands)", () => {
    for (const f of formatters) {
      if (!f.buildRangeCommand) continue
      const cmds = f.buildRangeCommand("test.xyz", [range(10, 50, 10, 50)], cmdFor(f))
      expect(Array.isArray(cmds)).toBe(true)
      expect(cmds.length).toBeGreaterThanOrEqual(1)
      for (const cmd of cmds) {
        expect(Array.isArray(cmd)).toBe(true)
        expect(cmd.at(-1)).toBe("test.xyz")
      }
    }
  })

  test("every buildRangeCommand handles empty ranges without crashing", () => {
    for (const f of formatters) {
      if (!f.buildRangeCommand) continue
      const cmds = f.buildRangeCommand("test.xyz", [], cmdFor(f))
      expect(cmds).toHaveLength(1)
      expect(cmds[0]!.at(-1)).toBe("test.xyz")
    }
  })

  test("every buildRangeCommand handles multiple ranges without NaN", () => {
    for (const f of formatters) {
      if (!f.buildRangeCommand) continue
      const cmds = f.buildRangeCommand("test.xyz", [range(0, 10, 0, 10), range(50, 80, 70, 120)], cmdFor(f))
      for (const cmd of cmds) {
        for (const arg of cmd) {
          expect(arg).not.toContain("NaN")
          expect(arg).not.toContain("undefined")
        }
      }
    }
  })

  test("every buildRangeCommand uses the resolved binary from cmd", () => {
    for (const f of formatters) {
      if (!f.buildRangeCommand) continue
      const stub = cmdFor(f)
      const cmds = f.buildRangeCommand("test.xyz", [range(0, 10, 0, 10)], stub)
      for (const cmd of cmds) {
        expect(cmd[0]).toBe(stub[0])
      }
    }
  })

  test("every buildRangeCommand actually emits range-specific args (not whole-file)", () => {
    // Guards against a buildRangeCommand that silently ignores ranges and
    // returns the same whole-file command. Every implementation must produce
    // at least one arg that differs from the base command when given ranges.
    for (const f of formatters) {
      if (!f.buildRangeCommand) continue
      const stub = cmdFor(f)
      const wholefile = f.buildRangeCommand("test.xyz", [], stub)
      const ranged = f.buildRangeCommand("test.xyz", [range(10, 50, 10, 50)], stub)
      expect(JSON.stringify(ranged)).not.toBe(JSON.stringify(wholefile))
    }
  })
})

// ------------------------------------------------------------------
// Prettier: only supports one range per invocation → apply backwards
// ------------------------------------------------------------------
const pBin = "/resolved/prettier"
const pCmd = [pBin, "--write", "test.ts"]

describe("prettier.buildRangeCommand", () => {
  test("empty ranges returns single whole-file command", () => {
    const cmds = Formatter.prettier.buildRangeCommand!("test.ts", [], pCmd)
    expect(cmds).toHaveLength(1)
    expect(cmds[0]![0]).toBe(pBin)
    expect(cmds[0]!.at(-1)).toBe("test.ts")
    expect(cmds[0]).toContain("--write")
    expect(cmds[0]!.join(" ")).not.toContain("--range-start")
  })

  test("single range produces one command with correct flags", () => {
    const cmds = Formatter.prettier.buildRangeCommand!("test.ts", [range(10, 50)], pCmd)
    expect(cmds).toHaveLength(1)
    expect(cmds[0]![0]).toBe(pBin)
    expect(cmds[0]).toContain("--range-start=10")
    expect(cmds[0]).toContain("--range-end=50")
    expect(cmds[0]!.at(-1)).toBe("test.ts")
  })

  test("multiple ranges produce one command per range", () => {
    const cmds = Formatter.prettier.buildRangeCommand!("test.ts", [range(10, 20), range(50, 80)], pCmd)
    expect(cmds).toHaveLength(2)
    for (const cmd of cmds) {
      expect(cmd[0]).toBe(pBin)
      expect(cmd.filter((f) => f.startsWith("--range-start"))).toHaveLength(1)
      expect(cmd.filter((f) => f.startsWith("--range-end"))).toHaveLength(1)
      expect(cmd.at(-1)).toBe("test.ts")
    }
  })

  test("multiple ranges are applied backwards (highest offset first)", () => {
    const cmds = Formatter.prettier.buildRangeCommand!("test.ts", [range(10, 20), range(200, 300), range(50, 80)], pCmd)
    expect(cmds).toHaveLength(3)
    expect(cmds[0]).toContain("--range-start=200")
    expect(cmds[0]).toContain("--range-end=300")
    expect(cmds[1]).toContain("--range-start=50")
    expect(cmds[1]).toContain("--range-end=80")
    expect(cmds[2]).toContain("--range-start=10")
    expect(cmds[2]).toContain("--range-end=20")
  })

  test("backwards ordering prevents offset invalidation", () => {
    const cmds = Formatter.prettier.buildRangeCommand!("test.ts", [range(10, 20), range(100, 110)], pCmd)
    expect(cmds).toHaveLength(2)
    expect(cmds[0]).toContain("--range-start=100")
    expect(cmds[1]).toContain("--range-start=10")
  })

  test("N ranges → N separate sequential commands (one range per invocation)", () => {
    // prettier only supports a single --range-start/--range-end per invocation,
    // so N ranges must produce N commands that are executed sequentially.
    const ranges = [range(5, 15), range(30, 40), range(60, 70), range(100, 120)]
    const cmds = Formatter.prettier.buildRangeCommand!("test.ts", ranges, pCmd)
    expect(cmds).toHaveLength(ranges.length)
    // Each command has exactly one --range-start and one --range-end
    for (const cmd of cmds) {
      expect(cmd.filter((a) => a.startsWith("--range-start="))).toHaveLength(1)
      expect(cmd.filter((a) => a.startsWith("--range-end="))).toHaveLength(1)
    }
    // Commands are in reverse order (highest offset first) so earlier
    // offsets remain valid after formatting changes content length
    for (let i = 1; i < cmds.length; i++) {
      expect(Number(cmds[i - 1]!.find((a) => a.startsWith("--range-start="))!.split("=")[1])).toBeGreaterThan(
        Number(cmds[i]!.find((a) => a.startsWith("--range-start="))!.split("=")[1]),
      )
    }
  })
})

// ------------------------------------------------------------------
// Clang: supports multiple --offset/--length pairs in a single call
// ------------------------------------------------------------------
const cBin = "/usr/bin/clang-format"
const cCmd = [cBin, "-i", "test.c"]

describe("clang.buildRangeCommand", () => {
  test("single range with byte offsets produces one command", () => {
    const cmds = Formatter.clang.buildRangeCommand!("test.c", [range(0, 10, 0, 10)], cCmd)
    expect(cmds).toHaveLength(1)
    expect(cmds[0]![0]).toBe(cBin)
    expect(cmds[0]).toContain("--offset=0")
    expect(cmds[0]).toContain("--length=10")
    expect(cmds[0]!.at(-1)).toBe("test.c")
  })

  test("multiple ranges produce single command with all offset/length pairs", () => {
    const cmds = Formatter.clang.buildRangeCommand!("test.c", [range(0, 10, 0, 10), range(20, 40, 30, 60)], cCmd)
    expect(cmds).toHaveLength(1)
    expect(cmds[0]![0]).toBe(cBin)
    expect(cmds[0]).toContain("--offset=0")
    expect(cmds[0]).toContain("--length=10")
    expect(cmds[0]).toContain("--offset=30")
    expect(cmds[0]).toContain("--length=30")
    expect(cmds[0]!.at(-1)).toBe("test.c")
  })

  test("missing byte offsets falls back to whole-file", () => {
    const cmds = Formatter.clang.buildRangeCommand!("test.c", [range(10, 20)], cCmd)
    expect(cmds).toEqual([[cBin, "-i", "test.c"]])
  })

  test("partial byte offsets falls back to whole-file", () => {
    const cmds = Formatter.clang.buildRangeCommand!("test.c", [range(0, 10, 0, 10), range(20, 40)], cCmd)
    expect(cmds).toEqual([[cBin, "-i", "test.c"]])
  })

  test("N ranges → single command with all offset/length pairs", () => {
    // clang-format supports multiple --offset/--length pairs in a single invocation
    const ranges = [range(0, 10, 0, 10), range(20, 30, 25, 40), range(50, 60, 70, 90)]
    const cmds = Formatter.clang.buildRangeCommand!("test.c", ranges, cCmd)
    expect(cmds).toHaveLength(1)
    const cmd = cmds[0]!
    expect(cmd[0]).toBe(cBin)
    expect(cmd.at(-1)).toBe("test.c")
    // All ranges present as offset/length pairs
    expect(cmd.filter((a) => a.startsWith("--offset="))).toHaveLength(ranges.length)
    expect(cmd.filter((a) => a.startsWith("--length="))).toHaveLength(ranges.length)
    expect(cmd).toContain("--offset=0")
    expect(cmd).toContain("--offset=25")
    expect(cmd).toContain("--offset=70")
  })

  test("all offset/length pairs in single invocation", () => {
    const cmds = Formatter.clang.buildRangeCommand!("test.c", [range(0, 10, 0, 10), range(50, 60, 80, 100)], cCmd)
    expect(cmds).toHaveLength(1)
    expect(cmds[0]).toContain("--offset=0")
    expect(cmds[0]).toContain("--length=10")
    expect(cmds[0]).toContain("--offset=80")
    expect(cmds[0]).toContain("--length=20")
  })
})

// ------------------------------------------------------------------
// Integration: calculateRanges → buildRangeCommand roundtrip
// Verifies byte offsets survive the pipeline (catches the DiffRange.from bug)
// ------------------------------------------------------------------
describe("calculateRanges → buildRangeCommand roundtrip", () => {
  test("clang-format receives byte offsets from calculateRanges", () => {
    const ranges = calculateRanges("hello\nworld", "hello\n世界")
    expect(ranges.length).toBe(1)
    expect(ranges[0]!.byteStart).toBeDefined()
    expect(ranges[0]!.byteEnd).toBeDefined()

    // Pass directly — no DiffRange.from in between (as format/index.ts now does)
    const cmds = Formatter.clang.buildRangeCommand!("test.c", ranges, cCmd)
    expect(cmds).toHaveLength(1)
    expect(cmds[0]).toContain("--offset=6")
    expect(cmds[0]).toContain("--length=6")
    expect(cmds[0]![0]).toBe(cBin)
  })

  test("prettier receives char offsets from calculateRanges", () => {
    const ranges = calculateRanges("line1\nline2\nline3", "line1\nline2\nnew\nline3")
    expect(ranges.length).toBe(1)

    const cmds = Formatter.prettier.buildRangeCommand!("test.ts", ranges, pCmd)
    expect(cmds).toHaveLength(1)
    expect(cmds[0]).toContain(`--range-start=${ranges[0]!.start}`)
    expect(cmds[0]).toContain(`--range-end=${ranges[0]!.end}`)
  })

  test("clang-format with multi-byte content gets correct byte offsets", () => {
    const ranges = calculateRanges("abc\ndef\nghi", "abc\ndef\n日本語")
    expect(ranges.length).toBe(1)
    // "日本語" is 9 bytes in UTF-8 (3 bytes × 3 chars)
    expect(ranges[0]!.byteStart).toBe(8)
    expect(ranges[0]!.byteEnd).toBe(17)

    const cmds = Formatter.clang.buildRangeCommand!("test.c", ranges, cCmd)
    expect(cmds).toHaveLength(1)
    expect(cmds[0]).toContain("--offset=8")
    expect(cmds[0]).toContain("--length=9")
  })
})

// ------------------------------------------------------------------
// Regression: DiffRange.from on internal DiffRange drops byte info
//
// The old format/index.ts did: ranges?.map(DiffRange.from)
// DiffRange.from expects {byteOffset, byteLength} (JSON format) but
// calculateRanges returns {byteStart, byteEnd} (internal format).
// Passing internal objects through from() silently drops byte offsets,
// making clang-format fall back to whole-file every time.
// ------------------------------------------------------------------
describe("regression: DiffRange.from must not sit between calculateRanges and buildRangeCommand", () => {
  test("DiffRange.from on calculateRanges output drops byte offsets → clang falls back to whole-file", () => {
    const ranges = calculateRanges("hello\nworld", "hello\n世界")
    expect(ranges[0]!.byteStart).toBe(6)
    expect(ranges[0]!.byteEnd).toBe(12)

    // Simulate the OLD bug: pipe through DiffRange.from
    const corrupted = ranges.map(DiffRange.from)
    expect(corrupted[0]!.byteStart).toBeUndefined()
    expect(corrupted[0]!.byteEnd).toBeUndefined()

    // clang-format sees missing bytes → falls back to whole-file (broken)
    const cmds = Formatter.clang.buildRangeCommand!("test.c", corrupted, cCmd)
    expect(cmds).toEqual([[cBin, "-i", "test.c"]])
  })

  test("passing calculateRanges output directly preserves byte offsets → clang uses ranges", () => {
    const ranges = calculateRanges("hello\nworld", "hello\n世界")

    // The FIX: pass ranges directly, no DiffRange.from
    const cmds = Formatter.clang.buildRangeCommand!("test.c", ranges, cCmd)
    expect(cmds).toHaveLength(1)
    expect(cmds[0]).toContain("--offset=6")
    expect(cmds[0]).toContain("--length=6")
  })
})
