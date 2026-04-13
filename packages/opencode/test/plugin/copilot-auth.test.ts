import { describe, expect, test } from "bun:test"
import { CopilotAuthPlugin } from "../../src/plugin/github-copilot/copilot"
import type { PluginInput } from "@opencode-ai/plugin"

const CLIENT_ID = "Ov23li8tweQw6odWQebz"
const USAGE_CLIENT_ID = "Iv1.b507a08c87ecfe98"

function createInput(): PluginInput {
  return {
    client: {
      session: {
        get: async () => ({ data: { parentID: null } }),
      },
    } as unknown as PluginInput["client"],
    project: {} as PluginInput["project"],
    directory: "/",
    worktree: "/",
    serverUrl: new URL("http://localhost"),
    $: Bun.$,
  }
}

function mockCopilotDeviceFlow(options: {
  usageToken?: string | null
  usageNetworkError?: boolean
  usagePending?: boolean
  usageInterval?: number
  mainToken?: string | null
  serviceAccessToken?: string
  serviceRefreshToken?: string
  onUsagePoll?: () => void
}) {
  const originalFetch = globalThis.fetch

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input.toString()
    const body = init?.body ? JSON.parse(init.body.toString()) : {}

    if (url.endsWith("/login/device/code")) {
      if (body.client_id === CLIENT_ID) {
        return new Response(
          JSON.stringify({
            verification_uri: "https://github.com/login/device",
            user_code: "MAIN-CODE",
            device_code: "main-device",
            interval: 1,
            expires_in: 600,
          }),
          { status: 200 },
        )
      }
      if (body.client_id === USAGE_CLIENT_ID) {
        return new Response(
          JSON.stringify({
            verification_uri: "https://github.com/login/device",
            user_code: "USAGE-CODE",
            device_code: "usage-device",
            interval: options.usageInterval ?? 1,
            expires_in: 600,
          }),
          { status: 200 },
        )
      }
    }

    if (url.endsWith("/login/oauth/access_token")) {
      if (body.client_id === CLIENT_ID) {
        if (options.mainToken === null) {
          return new Response(JSON.stringify({ error: "expired_token" }), { status: 200 })
        }
        return new Response(JSON.stringify({ access_token: options.mainToken ?? "device-token" }), { status: 200 })
      }
      if (body.client_id === USAGE_CLIENT_ID) {
        options.onUsagePoll?.()
        if (options.usageNetworkError) {
          throw new Error("usage poll network failure")
        }
        if (options.usagePending) {
          return new Response(JSON.stringify({ error: "authorization_pending" }), { status: 200 })
        }
        if (options.usageToken) {
          return new Response(JSON.stringify({ access_token: options.usageToken }), { status: 200 })
        }
        return new Response(JSON.stringify({ error: "expired_token" }), { status: 200 })
      }
    }

    if (url.endsWith("/copilot_internal/v2/token")) {
      if (options.serviceAccessToken || options.serviceRefreshToken) {
        return new Response(
          JSON.stringify({
            access_token: options.serviceAccessToken ?? "service-token",
            refresh_token: options.serviceRefreshToken,
            expires_at: 1_700_000_000,
          }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ token: "service-token" }), { status: 200 })
    }

    return new Response("", { status: 404 })
  }) as typeof fetch

  return () => {
    globalThis.fetch = originalFetch
  }
}

describe("Copilot auth", () => {
  test("returns usage token when device flow completes", async () => {
    const restore = mockCopilotDeviceFlow({ usageToken: "usage-token" })
    try {
      const hooks = await CopilotAuthPlugin(createInput())
      const method = hooks.auth?.methods[0]
      const authorize = method?.authorize
      if (!authorize) throw new Error("Missing authorize handler")

      const authorizeResult = await authorize({})
      if (!("callback" in authorizeResult)) throw new Error("Expected oauth authorize result")
      if (authorizeResult.method !== "auto") throw new Error("Expected auto OAuth flow")
      expect(authorizeResult.instructions).toContain("To enable usage tracking")

      const result = await authorizeResult.callback()
      if (result.type !== "success") throw new Error("Expected success")
      if (!("access" in result)) throw new Error("Expected access token")

      expect(result.access).toBe("service-token")
      expect(result.usage).toBe("usage-token")
    } finally {
      restore()
    }
  })

  test("succeeds without usage token when device flow expires", async () => {
    const restore = mockCopilotDeviceFlow({ usageToken: null })
    try {
      const hooks = await CopilotAuthPlugin(createInput())
      const method = hooks.auth?.methods[0]
      const authorize = method?.authorize
      if (!authorize) throw new Error("Missing authorize handler")

      const authorizeResult = await authorize({})
      if (!("callback" in authorizeResult)) throw new Error("Expected oauth authorize result")
      if (authorizeResult.method !== "auto") throw new Error("Expected auto OAuth flow")
      expect(authorizeResult.instructions).toContain("To enable usage tracking")

      const result = await authorizeResult.callback()
      if (result.type !== "success") throw new Error("Expected success")
      if (!("access" in result)) throw new Error("Expected access token")

      expect(result.access).toBe("service-token")
      expect(result.usage).toBeUndefined()
    } finally {
      restore()
    }
  })

  test("succeeds when optional usage polling fails", async () => {
    const restore = mockCopilotDeviceFlow({ usageNetworkError: true })
    try {
      const hooks = await CopilotAuthPlugin(createInput())
      const method = hooks.auth?.methods[0]
      const authorize = method?.authorize
      if (!authorize) throw new Error("Missing authorize handler")

      const authorizeResult = await authorize({})
      if (!("callback" in authorizeResult)) throw new Error("Expected oauth authorize result")
      if (authorizeResult.method !== "auto") throw new Error("Expected auto OAuth flow")

      const result = await authorizeResult.callback()
      if (result.type !== "success") throw new Error("Expected success")
      if (!("access" in result)) throw new Error("Expected access token")

      expect(result.access).toBe("service-token")
      expect(result.usage).toBeUndefined()
    } finally {
      restore()
    }
  })

  test("stops optional usage polling when main auth fails", async () => {
    let polls = 0
    const restore = mockCopilotDeviceFlow({
      mainToken: null,
      usagePending: true,
      usageInterval: 0,
      onUsagePoll: () => {
        polls += 1
      },
    })
    try {
      const hooks = await CopilotAuthPlugin(createInput())
      const method = hooks.auth?.methods[0]
      const authorize = method?.authorize
      if (!authorize) throw new Error("Missing authorize handler")

      const authorizeResult = await authorize({})
      if (!("callback" in authorizeResult)) throw new Error("Expected oauth authorize result")
      if (authorizeResult.method !== "auto") throw new Error("Expected auto OAuth flow")

      const result = await authorizeResult.callback()
      expect(result.type).toBe("failed")

      const count = polls
      await Bun.sleep(3_500)
      expect(polls).toBe(count)
    } finally {
      restore()
    }
  })

  test("loader fetch uses access token when tokens diverge", async () => {
    const restore = mockCopilotDeviceFlow({
      serviceAccessToken: "service-access",
      serviceRefreshToken: "service-refresh",
    })
    try {
      const hooks = await CopilotAuthPlugin(createInput())
      const method = hooks.auth?.methods[0]
      const authorize = method?.authorize
      if (!authorize) throw new Error("Missing authorize handler")

      const authorizeResult = await authorize({})
      if (!("callback" in authorizeResult)) throw new Error("Expected oauth authorize result")
      if (authorizeResult.method !== "auto") throw new Error("Expected auto OAuth flow")

      const result = await authorizeResult.callback()
      if (result.type !== "success") throw new Error("Expected success")
      if (!("access" in result)) throw new Error("Expected access token")

      expect(result.access).toBe("service-access")
      expect(result.refresh).toBe("service-refresh")
      expect(result.expires).toBe(1_700_000_000_000)

      const loader = hooks.auth?.loader
      if (!loader) throw new Error("Missing auth loader")

      const loaded = await loader(
        async () => ({
          type: "oauth",
          access: result.access,
          refresh: result.refresh,
          expires: result.expires,
        }),
        { models: {} } as any,
      )
      if (!loaded.fetch) throw new Error("Missing loader fetch")

      const previousFetch = globalThis.fetch
      let authHeader = ""
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        authHeader = new Headers(init?.headers ?? {}).get("Authorization") ?? ""
        return new Response("{}", { status: 200 })
      }) as typeof fetch

      try {
        await loaded.fetch("https://api.githubcopilot.com/v1/completions", {
          body: JSON.stringify({
            messages: [
              {
                role: "user",
                content: "hello",
              },
            ],
          }),
        })
      } finally {
        globalThis.fetch = previousFetch
      }

      expect(authHeader).toBe("Bearer service-access")
    } finally {
      restore()
    }
  })

  test("models hook uses access token when tokens diverge", async () => {
    const restore = mockCopilotDeviceFlow({
      serviceAccessToken: "service-access",
      serviceRefreshToken: "service-refresh",
    })
    try {
      const hooks = await CopilotAuthPlugin(createInput())
      const provider = hooks.provider
      if (!provider?.models) throw new Error("Missing provider models hook")

      const previousFetch = globalThis.fetch
      let authHeader = ""
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        authHeader = new Headers(init?.headers ?? {}).get("Authorization") ?? ""
        return new Response(JSON.stringify({ data: [] }), { status: 200 })
      }) as typeof fetch

      try {
        await provider.models(
          {
            models: {},
          } as any,
          {
            auth: {
              type: "oauth",
              access: "service-access",
              refresh: "service-refresh",
              expires: 0,
            },
          } as any,
        )
      } finally {
        globalThis.fetch = previousFetch
      }

      expect(authHeader).toBe("Bearer service-access")
    } finally {
      restore()
    }
  })

  test("enterprise login keeps github-copilot provider and stores enterprise url", async () => {
    const restore = mockCopilotDeviceFlow({ usageToken: "usage-token" })
    try {
      const hooks = await CopilotAuthPlugin(createInput())
      const method = hooks.auth?.methods[0]
      const authorize = method?.authorize
      if (!authorize) throw new Error("Missing authorize handler")

      const authorizeResult = await authorize({
        deploymentType: "enterprise",
        enterpriseUrl: "https://company.ghe.com",
      })
      if (!("callback" in authorizeResult)) throw new Error("Expected oauth authorize result")
      if (authorizeResult.method !== "auto") throw new Error("Expected auto OAuth flow")

      const result = await authorizeResult.callback()
      if (result.type !== "success") throw new Error("Expected success")
      if (!("access" in result)) throw new Error("Expected access token")

      expect(result.provider).toBeUndefined()
      expect(result.enterpriseUrl).toBe("company.ghe.com")
      expect(result.usage).toBe("usage-token")
    } finally {
      restore()
    }
  })
})
