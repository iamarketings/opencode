import { describe, expect, test } from "bun:test"
import path from "path"
import type { ModelMessage } from "ai"
import { ContextDump } from "../../src/session/dump"
import { Instance } from "../../src/project/instance"
import { SessionID } from "../../src/session/schema"
import { tmpdir } from "../fixture/fixture"

type Dump = Awaited<ReturnType<typeof ContextDump.assemble>>

const request: Dump["request"] = {
  tools: {},
  activeTools: [],
  toolChoice: undefined,
  headers: {
    "User-Agent": "opencode/test",
  },
  maxRetries: 0,
  abort: {
    present: false,
    aborted: false,
  },
  experimentalTelemetry: {
    isEnabled: false,
    metadata: {
      userId: "unknown",
      sessionId: SessionID.make("test"),
    },
  },
}

describe("ContextDump.write", () => {
  test("writes a text dump with readable sections", async () => {
    await using tmp = await tmpdir()
    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const content = {
          system: ["You are helpful", "Today is Wednesday"],
          messages: [
            { role: "system", content: "You are helpful" },
            { role: "user", content: "Hello" },
          ] satisfies ModelMessage[],
          options: {
            temperature: 0.4,
            topP: 0.8,
            topK: 32,
            maxOutputTokens: 8192,
            providerOptions: { foo: { bar: true } },
          },
          request,
        } satisfies Dump
        const file = await ContextDump.write({
          sessionID: SessionID.make("sess-text"),
          content,
          format: "text",
        })
        const text = await Bun.file(file).text()
        expect(file).toEndWith(".txt")
        expect(text).toContain("=== SYSTEM PROMPT ===")
        expect(text).toContain("=== MESSAGES ===")
        expect(text).toContain("=== PROVIDER OPTIONS ===")
        expect(text).toContain("=== REQUEST ENVELOPE ===")
        expect(text).toContain("You are helpful")
        expect(text).toContain("temperature: 0.4")
      },
    })
  })

  test("writes a json dump", async () => {
    await using tmp = await tmpdir()
    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const content = {
          system: ["System"],
          messages: [{ role: "user", content: "Hi" }] satisfies ModelMessage[],
          options: {
            temperature: undefined,
            topP: 1,
            topK: undefined,
            maxOutputTokens: undefined,
            providerOptions: {},
          },
          request,
        } satisfies Dump
        const file = await ContextDump.write({
          sessionID: SessionID.make("sess-json"),
          content,
          format: "json",
        })
        expect(file).toEndWith(".json")
        const json = await Bun.file(file).json()
        expect(json.system).toEqual(["System"])
        expect(json.messages).toHaveLength(1)
        expect(json.request.activeTools).toEqual([])
      },
    })
  })

  test("creates the dumps directory when missing", async () => {
    await using tmp = await tmpdir()
    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const content = {
          system: ["System"],
          messages: [] satisfies ModelMessage[],
          options: {
            temperature: undefined,
            topP: undefined,
            topK: undefined,
            maxOutputTokens: undefined,
            providerOptions: {},
          },
          request,
        } satisfies Dump
        const file = await ContextDump.write({
          sessionID: SessionID.make("sess-dir"),
          content,
          format: "text",
        })
        expect(await Bun.file(file).exists()).toBe(true)
        expect(path.dirname(file)).toBe(path.join(tmp.path, ".opencode", "dumps"))
      },
    })
  })

  test("uses the expected filename pattern", async () => {
    await using tmp = await tmpdir()
    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const content = {
          system: ["System"],
          messages: [] satisfies ModelMessage[],
          options: {
            temperature: undefined,
            topP: undefined,
            topK: undefined,
            maxOutputTokens: undefined,
            providerOptions: {},
          },
          request,
        } satisfies Dump
        const file = await ContextDump.write({
          sessionID: SessionID.make("sess-abc"),
          content,
          format: "text",
        })
        expect(path.basename(file)).toMatch(/^sess-abc-\d{8}-\d{6}\.txt$/)
      },
    })
  })
})
