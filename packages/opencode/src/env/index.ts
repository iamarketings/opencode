import { Context, Effect, Layer } from "effect"
import { makeRuntime } from "@/effect/run-service"

export namespace Env {
  type State = Record<string, string | undefined>

  export interface Interface {
    readonly get: (key: string) => Effect.Effect<string | undefined>
    readonly all: () => Effect.Effect<State>
    readonly set: (key: string, value: string) => Effect.Effect<void>
    readonly remove: (key: string) => Effect.Effect<void>
  }

  export class Service extends Context.Service<Service, Interface>()("@opencode/Env") {}

  export const layer = Layer.succeed(
    Service,
    Service.of({
      get: Effect.fn("Env.get")((key: string) => Effect.succeed(process.env[key])),
      all: Effect.fn("Env.all")(() => Effect.succeed(process.env as State)),
      set: Effect.fn("Env.set")((key: string, value: string) =>
        Effect.sync(() => {
          process.env[key] = value
        }),
      ),
      remove: Effect.fn("Env.remove")((key: string) =>
        Effect.sync(() => {
          delete process.env[key]
        }),
      ),
    }),
  )

  export const defaultLayer = layer

  export function test(initial: State = {}) {
    const state = { ...initial }
    return Layer.succeed(
      Service,
      Service.of({
        get: Effect.fn("Env.get")((key: string) => Effect.succeed(state[key])),
        all: Effect.fn("Env.all")(() => Effect.succeed(state)),
        set: Effect.fn("Env.set")((key: string, value: string) =>
          Effect.sync(() => {
            state[key] = value
          }),
        ),
        remove: Effect.fn("Env.remove")((key: string) =>
          Effect.sync(() => {
            delete state[key]
          }),
        ),
      }),
    )
  }

  const rt = makeRuntime(Service, defaultLayer)

  export function get(key: string) {
    return rt.runSync((svc) => svc.get(key))
  }

  export function all() {
    return rt.runSync((svc) => svc.all())
  }

  export function set(key: string, value: string) {
    return rt.runSync((svc) => svc.set(key, value))
  }

  export function remove(key: string) {
    return rt.runSync((svc) => svc.remove(key))
  }
}
