import { describe, expect, test } from "bun:test"
import { Instance } from "../../src/project/instance"
import { Server } from "../../src/server/server"
import { Session } from "../../src/session"
import { MessageID, SessionID, type SessionID as SessionIDType } from "../../src/session/schema"
import { Log } from "../../src/util/log"
import { linkParam, parseLinkHeader } from "../../src/util/link-header"
import { tmpdir } from "../fixture/fixture"

Log.init({ print: false })

const password = process.env.OPENCODE_SERVER_PASSWORD
const username = process.env.OPENCODE_SERVER_USERNAME ?? "opencode"
const auth = password ? "Basic " + Buffer.from(`${username}:${password}`).toString("base64") : undefined

const request = (app: ReturnType<typeof Server.Default>, url: string) => {
  if (!auth) return app.app.request(url)
  return app.app.request(url, { headers: { Authorization: auth } })
}

const TEST_TIMEOUT_MS = 30_000

async function withTmp(fn: () => Promise<void>) {
  await using tmp = await tmpdir({ git: true })
  try {
    await Instance.provide({
      directory: tmp.path,
      fn,
    })
  } finally {
    await Instance.disposeAll()
  }
}

async function fill(sessionID: SessionIDType, count: number) {
  const ids = [] as Array<{ id: MessageID; time: number }>
  for (let i = 0; i < count; i++) {
    const id = MessageID.ascending()
    const time = Date.now() + i
    ids.push({ id, time })
    await Session.updateMessage({
      id,
      role: "user",
      sessionID,
      agent: "default",
      model: { providerID: "test", modelID: "test" },
      time: { created: time },
    } as any)
  }
  return ids
}

describe("session.messages API", () => {
  test(
    "returns 400 when both before and after specified",
    async () => {
      await withTmp(async () => {
        const app = Server.Default()
        const session = await Session.create({})
        await fill(session.id, 3)
        const first = await request(app, `/session/${session.id}/message?limit=1`)
        const cur = linkParam(parseLinkHeader(first.headers.get("Link") ?? "").prev, "before")

        const response = await request(app, `/session/${session.id}/message?before=${cur}&after=${cur}&limit=2`)

        expect(response.status).toBe(400)
        const body = (await response.json()) as { error: string }
        expect(body.error).toContain("Cannot specify both")
      })
    },
    TEST_TIMEOUT_MS,
  )

  test("includes Link header with rel=prev when more pages exist (latest page)", async () => {
    await withTmp(async () => {
      const app = Server.Default()
      const session = await Session.create({})
      await fill(session.id, 5)

      const response = await request(app, `/session/${session.id}/message?limit=2`)

      expect(response.status).toBe(200)
      const links = parseLinkHeader(response.headers.get("Link") ?? "")
      expect(links.prev).toBeDefined()
      expect(linkParam(links.prev, "before")).toBeTruthy()
      expect(links.next).toBeUndefined()
    })
  })

  test("before cursor returns older page and exposes rel=next", async () => {
    await withTmp(async () => {
      const app = Server.Default()
      const session = await Session.create({})
      const ids = await fill(session.id, 5)

      const latest = await request(app, `/session/${session.id}/message?limit=2`)
      const latestLinks = parseLinkHeader(latest.headers.get("Link") ?? "")
      const before = linkParam(latestLinks.prev, "before")

      const response = await request(app, `/session/${session.id}/message?before=${before}&limit=2`)
      expect(response.status).toBe(200)
      const body = (await response.json()) as Array<{ info: { id: string } }>
      expect(body.map((item) => item.info.id)).toEqual([ids[1].id, ids[2].id])

      const links = parseLinkHeader(response.headers.get("Link") ?? "")
      expect(links.prev).toBeDefined()
      expect(links.next).toBeDefined()
      expect(linkParam(links.prev, "before")).toBeTruthy()
      expect(linkParam(links.next, "after")).toBeTruthy()
    })
  })

  test("oldest=true returns messages in ascending order with rel=next Link", async () => {
    await withTmp(async () => {
      const app = Server.Default()
      const session = await Session.create({})
      const ids = await fill(session.id, 5)

      const response = await request(app, `/session/${session.id}/message?oldest=true&limit=2`)

      expect(response.status).toBe(200)
      const messages = (await response.json()) as Array<{ info: { id: string } }>
      expect(messages.map((item) => item.info.id)).toEqual([ids[0].id, ids[1].id])

      const links = parseLinkHeader(response.headers.get("Link") ?? "")
      expect(links.next).toBeDefined()
      expect(linkParam(links.next, "after")).toBeTruthy()
    })
  })

  test("after cursor returns newer page and exposes rel=prev", async () => {
    await withTmp(async () => {
      const app = Server.Default()
      const session = await Session.create({})
      const ids = await fill(session.id, 5)

      const oldest = await request(app, `/session/${session.id}/message?oldest=true&limit=2`)
      const oldestLinks = parseLinkHeader(oldest.headers.get("Link") ?? "")
      const after = linkParam(oldestLinks.next, "after")

      const response = await request(app, `/session/${session.id}/message?after=${after}&limit=2`)
      expect(response.status).toBe(200)
      const body = (await response.json()) as Array<{ info: { id: string } }>
      expect(body.map((item) => item.info.id)).toEqual([ids[2].id, ids[3].id])

      const links = parseLinkHeader(response.headers.get("Link") ?? "")
      expect(links.prev).toBeDefined()
      expect(links.next).toBeDefined()
      expect(linkParam(links.prev, "before")).toBeTruthy()
      expect(linkParam(links.next, "after")).toBeTruthy()
    })
  })

  test("returns 400 for invalid cursor", async () => {
    await withTmp(async () => {
      const app = Server.Default()
      const session = await Session.create({})

      const response = await request(app, `/session/${session.id}/message?before=invalid&limit=2`)
      expect(response.status).toBe(400)
    })
  })

  test("returns 400 when oldest used with before or after", async () => {
    await withTmp(async () => {
      const app = Server.Default()
      const session = await Session.create({})
      await fill(session.id, 3)
      const first = await request(app, `/session/${session.id}/message?limit=1`)
      const cur = linkParam(parseLinkHeader(first.headers.get("Link") ?? "").prev, "before")

      const response1 = await request(app, `/session/${session.id}/message?oldest=true&before=${cur}&limit=2`)
      expect(response1.status).toBe(400)
      const response2 = await request(app, `/session/${session.id}/message?oldest=true&after=${cur}&limit=2`)
      expect(response2.status).toBe(400)
    })
  })

  test("limit=0 returns empty results", async () => {
    await withTmp(async () => {
      const app = Server.Default()
      const session = await Session.create({})
      await fill(session.id, 3)

      const response = await request(app, `/session/${session.id}/message?limit=0`)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual([])
      expect(response.headers.get("Link")).toBeNull()
    })
  })

  test("limit=0 still validates session existence", async () => {
    await withTmp(async () => {
      const app = Server.Default()
      const response = await request(app, `/session/${SessionID.descending()}/message?limit=0`)
      expect(response.status).toBe(404)
    })
  })
})

describe("session.prompt_async error handling", () => {
  test("prompt_async route has error handler for detached prompt call", async () => {
    const src = await Bun.file(new URL("../../src/server/instance/session.ts", import.meta.url)).text()
    const start = src.indexOf('"/:sessionID/prompt_async"')
    const end = src.indexOf('"/:sessionID/command"', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const route = src.slice(start, end)
    expect(route).toContain(".catch(")
    expect(route).toContain("Bus.publish(Session.Event.Error")
  })
})
