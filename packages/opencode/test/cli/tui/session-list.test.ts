import { describe, expect, test } from "bun:test"
import { sessionList } from "../../../src/cli/cmd/tui/util/session-list"
import type { Session } from "@opencode-ai/sdk/v2"

function session(id: string, updated: number, parentID?: string): Session {
  return {
    id,
    slug: id,
    projectID: "proj",
    directory: "/tmp",
    parentID,
    title: id,
    version: "1",
    time: {
      created: updated,
      updated,
    },
  }
}

describe("sessionList", () => {
  test("caps root sessions when not searching", () => {
    const result = sessionList(
      [session("old", 1), session("child", 3, "parent"), session("new", 2)],
      1,
      undefined,
      false,
    )
    expect(result.map((x) => x.id)).toEqual(["new"])
  })

  test("does not cap when searching", () => {
    const result = sessionList([session("a", 1), session("b", 2), session("c", 3)], 1, undefined, true)
    expect(result.map((x) => x.id)).toEqual(["c", "b", "a"])
  })

  test("keeps current session when capped", () => {
    const result = sessionList([session("a", 4), session("b", 3), session("c", 2)], 2, "c", false)
    expect(result.map((x) => x.id)).toEqual(["a", "c"])
  })

  test("inserts current before equal timestamps", () => {
    const result = sessionList(
      [session("a", 10), session("b", 9), session("c", 9), session("d", 9), session("e", 8)],
      3,
      "d",
      false,
    )
    expect(result.map((x) => x.id)).toEqual(["a", "d", "b"])
  })
})
