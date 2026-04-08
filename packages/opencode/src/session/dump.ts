import fs from "fs/promises"
import path from "path"
import { GitLabWorkflowLanguageModel } from "gitlab-ai-provider"
import { type ModelMessage, type Tool as AITool, jsonSchema, tool } from "ai"
import { mergeDeep, pipe } from "remeda"
import type { Agent } from "@/agent/agent"
import { Auth } from "@/auth"
import { Config } from "@/config/config"
import { Flag } from "@/flag/flag"
import { Identifier } from "@/id/id"
import { Installation } from "@/installation"
import { Plugin } from "@/plugin"
import { Instance } from "@/project/instance"
import { Provider } from "@/provider/provider"
import { ProviderTransform } from "@/provider/transform"
import { Session } from "@/session"
import { LLM } from "@/session/llm"
import { MessageV2 } from "@/session/message-v2"
import { SessionProcessor } from "@/session/processor"
import { SessionPrompt, STRUCTURED_OUTPUT_SYSTEM_PROMPT } from "@/session/prompt"
import { Instruction } from "@/session/instruction"
import { MessageID, SessionID } from "@/session/schema"
import { SystemPrompt } from "@/session/system"

export namespace ContextDump {
  export async function assemble(input: {
    sessionID: SessionID
    model: Provider.Model
    agent: Agent.Info
    toolChoice?: "auto" | "required" | "none"
    retries?: number
    small?: boolean
    abort?: AbortSignal
  }) {
    let msgs = await MessageV2.filterCompacted(MessageV2.stream(input.sessionID))
    const session = await Session.get(input.sessionID)
    msgs = await SessionPrompt.insertReminders({
      messages: msgs,
      agent: input.agent,
      session,
    })

    const user = msgs.findLast((msg) => msg.info.role === "user")
    if (!user || user.info.role !== "user") throw new Error("No user message found for context dump")
    const info: MessageV2.User = user.info

    await Plugin.trigger("experimental.chat.messages.transform", {}, { messages: msgs })

    const [cfg, provider, auth, language, skills, env, instructions, raw] = await Promise.all([
      Config.get(),
      Provider.getProvider(input.model.providerID),
      Auth.get(input.model.providerID),
      Provider.getLanguage(input.model),
      SystemPrompt.skills(input.agent),
      SystemPrompt.environment(input.model),
      Instruction.system(),
      MessageV2.toModelMessages(msgs, input.model),
    ])

    const isOpenaiOauth = provider.id === "openai" && auth?.type === "oauth"
    const isWorkflow = language instanceof GitLabWorkflowLanguageModel

    const system = LLM.transformSystem
        ? await LLM.transformSystem({
          sessionID: input.sessionID,
          model: input.model,
          system: LLM.buildSystem({
            model: input.model,
            agent: input.agent,
            user: info,
            system: [
              ...env,
              ...(skills ? [skills] : []),
              ...instructions,
              ...(info.format?.type === "json_schema" ? [STRUCTURED_OUTPUT_SYSTEM_PROMPT] : []),
            ],
          }),
        })
      : await (async () => {
          const system = [
            [
              ...(input.agent.prompt ? [input.agent.prompt] : SystemPrompt.provider(input.model)),
              ...env,
              ...(skills ? [skills] : []),
              ...instructions,
              ...(info.format?.type === "json_schema" ? [STRUCTURED_OUTPUT_SYSTEM_PROMPT] : []),
              ...(info.system ? [info.system] : []),
            ]
              .filter((x) => x)
              .join("\n"),
          ]
          const header = system[0]
          await Plugin.trigger(
            "experimental.chat.system.transform",
            { sessionID: input.sessionID, model: input.model },
            { system },
          )
          if (system.length > 2 && system[0] === header) {
            const rest = system.slice(1)
            system.length = 0
            system.push(header, rest.join("\n"))
          }
          return system
        })()

    const variant =
      !input.small && input.model.variants && user.info.variant ? input.model.variants[user.info.variant] : {}
    const base = input.small
      ? ProviderTransform.smallOptions(input.model)
      : ProviderTransform.options({
          model: input.model,
          sessionID: input.sessionID,
          providerOptions: provider.options,
        })
    const options = pipe(base, mergeDeep(input.model.options), mergeDeep(input.agent.options), mergeDeep(variant))
    if (isOpenaiOauth) options.instructions = system.join("\n")

    const params = await Plugin.trigger(
      "chat.params",
      {
        sessionID: input.sessionID,
        agent: input.agent.name,
        model: input.model,
        provider,
        message: info,
      },
      {
        temperature: input.model.capabilities.temperature
          ? (input.agent.temperature ?? ProviderTransform.temperature(input.model))
          : undefined,
        topP: input.agent.topP ?? ProviderTransform.topP(input.model),
        topK: ProviderTransform.topK(input.model),
        options,
      },
    )

    const { headers: pluginHeaders } = await Plugin.trigger(
      "chat.headers",
      {
        sessionID: input.sessionID,
        agent: input.agent.name,
        model: input.model,
        provider,
        message: info,
      },
      {
        headers: {},
      },
    )

    const maxOutputTokens =
      isOpenaiOauth || provider.id.includes("github-copilot") ? undefined : ProviderTransform.maxOutputTokens(input.model)

    const handle = await SessionProcessor.create({
      assistantMessage: {
        id: MessageID.make(Identifier.ascending("message")),
        role: "assistant",
        parentID: user.info.id,
        mode: input.agent.name,
        agent: input.agent.name,
        path: {
          cwd: Instance.directory,
          root: Instance.worktree,
        },
        cost: 0,
        tokens: {
          input: 0,
          output: 0,
          reasoning: 0,
          cache: { read: 0, write: 0 },
        },
        modelID: input.model.id,
        providerID: input.model.providerID,
        time: {
          created: Date.now(),
        },
        sessionID: input.sessionID,
        variant: user.info.variant,
      },
      sessionID: input.sessionID,
      model: input.model,
    })

    const all = await SessionPrompt.resolveTools({
      agent: input.agent,
      model: input.model,
      session,
      tools: info.tools,
      processor: handle,
      bypassAgentCheck: user.parts.some((part) => part.type === "agent"),
      messages: msgs,
    })
    if (info.format?.type === "json_schema") {
      all.StructuredOutput = SessionPrompt.createStructuredOutputTool({
        schema: info.format.schema,
        onSuccess() {},
      })
    }

    const tools = LLM.resolveTools({
      tools: all,
      agent: input.agent,
      permission: session.permission,
      user: info,
    })

    const isLite =
      provider.options?.litellmProxy === true ||
      input.model.providerID.toLowerCase().includes("litellm") ||
      input.model.api.id.toLowerCase().includes("litellm")
    if (isLite && Object.keys(tools).length === 0 && LLM.hasToolCalls(raw)) {
      tools._noop = tool({
        description: "Do not call this tool. It exists only for API compatibility and must never be invoked.",
        inputSchema: jsonSchema({
          type: "object",
          properties: {
            reason: { type: "string", description: "Unused" },
          },
        }),
        execute: async () => ({ output: "", title: "", metadata: {} }),
      })
    }

    const prompt =
      isOpenaiOauth || isWorkflow
        ? raw
        : [
            ...system.map(
              (item): ModelMessage => ({
                role: "system",
                content: item,
              }),
            ),
            ...raw,
          ]
    const messages = ProviderTransform.message(prompt, input.model, options)

    const toolset = Object.fromEntries(
      Object.entries(tools).map(([k, v]) => {
        const item = v as AITool & { inputSchema?: unknown }
        return [
          k,
          {
            description: item.description,
            inputSchema: item.inputSchema,
          },
        ]
      }),
    )

    return {
      system,
      messages,
      options: {
        temperature: params.temperature,
        topP: params.topP,
        topK: params.topK,
        maxOutputTokens,
        providerOptions: ProviderTransform.providerOptions(input.model, params.options),
      },
      request: {
        tools: toolset,
        activeTools: Object.keys(tools).filter((x) => x !== "invalid"),
        toolChoice: input.toolChoice ?? (info.format?.type === "json_schema" ? "required" : undefined),
        headers: {
          ...(input.model.providerID.startsWith("opencode")
            ? {
                "x-opencode-project": Instance.project.id,
                "x-opencode-session": input.sessionID,
                "x-opencode-request": info.id,
                "x-opencode-client": Flag.OPENCODE_CLIENT,
              }
            : {
                "User-Agent": `opencode/${Installation.VERSION}`,
              }),
          ...input.model.headers,
          ...pluginHeaders,
        },
        maxRetries: input.retries ?? 0,
        abort: {
          present: !!input.abort,
          aborted: input.abort?.aborted ?? false,
        },
        experimentalTelemetry: {
          isEnabled: cfg.experimental?.openTelemetry,
          metadata: {
            userId: cfg.username ?? "unknown",
            sessionId: input.sessionID,
          },
        },
      },
    }
  }

  export async function write(input: {
    sessionID: SessionID
    content: Awaited<ReturnType<typeof assemble>>
    format: "text" | "json"
  }) {
    const dir = path.join(Instance.directory, ".opencode", "dumps")
    await fs.mkdir(dir, { recursive: true })

    const now = new Date()
    const stamp = [
      now.getFullYear().toString(),
      (now.getMonth() + 1).toString().padStart(2, "0"),
      now.getDate().toString().padStart(2, "0"),
      "-",
      now.getHours().toString().padStart(2, "0"),
      now.getMinutes().toString().padStart(2, "0"),
      now.getSeconds().toString().padStart(2, "0"),
    ].join("")
    const ext = input.format === "json" ? ".json" : ".txt"
    const file = path.join(dir, `${input.sessionID}-${stamp}${ext}`)
    await Bun.write(file, input.format === "json" ? JSON.stringify(input.content, null, 2) : format(input.content))
    return file
  }

  function format(content: Awaited<ReturnType<typeof assemble>>) {
    const out: string[] = []

    out.push("=== SYSTEM PROMPT ===\n")
    out.push(content.system.join("\n\n"))

    out.push("\n\n=== MESSAGES ===\n")
    for (const [i, msg] of content.messages.entries()) {
      out.push(`\n[Message ${i}] role: ${msg.role}`)
      out.push(typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content, null, 2))
    }

    out.push("\n\n=== PROVIDER OPTIONS ===\n")
    for (const [k, v] of Object.entries(content.options)) {
      if (v === undefined) continue
      out.push(`${k}: ${typeof v === "object" ? JSON.stringify(v, null, 2) : v}`)
    }

    out.push("\n\n=== REQUEST ENVELOPE ===\n")
    out.push(JSON.stringify(content.request, null, 2))
    return out.join("\n")
  }
}
