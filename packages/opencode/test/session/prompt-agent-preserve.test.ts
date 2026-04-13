import { afterEach, expect, test } from "bun:test"
import path from "path"
import { Instance } from "../../src/project/instance"
import { Session } from "../../src/session"
import { SessionPrompt } from "../../src/session/prompt"
import { MessageID, PartID } from "../../src/session/schema"
import { MessageV2 } from "../../src/session/message-v2"
import { Log } from "../../src/util/log"
import { tmpdir } from "../fixture/fixture"

Log.init({ print: false })

afterEach(async () => {
  await Instance.disposeAll()
})

async function withoutWatcher<T>(fn: () => Promise<T>) {
  if (process.platform !== "win32") return fn()
  const prev = process.env.OPENCODE_EXPERIMENTAL_DISABLE_FILEWATCHER
  process.env.OPENCODE_EXPERIMENTAL_DISABLE_FILEWATCHER = "true"
  try {
    return await fn()
  } finally {
    if (prev === undefined) delete process.env.OPENCODE_EXPERIMENTAL_DISABLE_FILEWATCHER
    else process.env.OPENCODE_EXPERIMENTAL_DISABLE_FILEWATCHER = prev
  }
}

test("prompt without agent field preserves session's current agent", async () => {
  await using tmp = await tmpdir({
    git: true,
    config: {
      provider: {
        test: {
          name: "Test",
          id: "test",
          env: [],
          npm: "@ai-sdk/openai-compatible",
          models: {
            "test-model": {
              id: "test-model",
              name: "Test Model",
              attachment: false,
              reasoning: false,
              temperature: false,
              tool_call: true,
              release_date: "2025-01-01",
              limit: { context: 100000, output: 10000 },
              cost: { input: 0, output: 0 },
              options: {},
            },
          },
          options: {
            apiKey: "test-key",
            baseURL: "http://localhost:1/v1",
          },
        },
      },
    },
  })
  await withoutWatcher(() =>
    Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const session = await Session.create({
          permission: [{ permission: "*", pattern: "*", action: "allow" }],
        })

        // Seed a user message with agent "plan"
        const uid = MessageID.ascending()
        await Session.updateMessage({
          id: uid,
          sessionID: session.id,
          role: "user",
          agent: "plan",
          model: { providerID: "test", modelID: "test-model" },
          time: { created: Date.now() },
        } as MessageV2.Info)
        await Session.updatePart({
          id: PartID.ascending(),
          sessionID: session.id,
          messageID: uid,
          type: "text",
          text: "make a plan",
        })

        // Seed an assistant reply with agent "plan"
        const aid = MessageID.ascending()
        await Session.updateMessage({
          id: aid,
          sessionID: session.id,
          role: "assistant",
          parentID: uid,
          agent: "plan",
          mode: "plan",
          cost: 0,
          path: { cwd: "/tmp", root: "/tmp" },
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          modelID: "test-model",
          providerID: "test",
          time: { created: Date.now() },
          finish: "stop",
        } as unknown as MessageV2.Info)
        await Session.updatePart({
          id: PartID.ascending(),
          sessionID: session.id,
          messageID: aid,
          type: "text",
          text: "here is the plan",
        })

        // Now prompt WITHOUT agent field — simulates envoy notification injection
        const msg = await SessionPrompt.prompt({
          sessionID: session.id,
          noReply: true,
          parts: [{ type: "text", text: "notification: task completed" }],
        })

        // The new user message should preserve "plan" agent, NOT default to "build"
        expect(msg.info.role).toBe("user")
        if (msg.info.role === "user") {
          expect(msg.info.agent).toBe("plan")
        }
      },
    }),
  )
}, 15000)
