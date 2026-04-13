import type { TuiPlugin, TuiPluginApi, TuiPluginModule } from "@opencode-ai/plugin/tui"
import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js"
import { useTuiConfig } from "../../context/tui-config"
import { useUsageResource } from "../../component/usage-client"
import {
  formatCreditsLabel,
  formatPlanType,
  formatUsageResetShort,
  formatUsageWindowLabel,
  usageBarColor,
  usageBarString,
  usageDisplay,
} from "../../component/usage-format"

const id = "internal:sidebar-usage"

function View(props: { api: TuiPluginApi; session_id: string }) {
  const [open, setOpen] = createSignal(true)
  const tuiConfig = useTuiConfig()
  const usage = useUsageResource()
  const theme = () => props.api.theme.current
  const status = createMemo(() => props.api.state.session.status(props.session_id) ?? { type: "idle" })
  const [previousStatus, setPreviousStatus] = createSignal("idle")

  createEffect(
    on(
      () => status().type,
      (current) => {
        const previous = previousStatus()
        setPreviousStatus(current)
        if (previous === "idle") return
        if (current !== "idle") return
        usage.refetch()
      },
    ),
  )

  const entries = createMemo(() => {
    const all = usage.data()?.entries ?? []
    return all.filter(
      (entry) =>
        entry.snapshot.primary || entry.snapshot.secondary || entry.snapshot.tertiary || entry.snapshot.credits,
    )
  })
  const errors = createMemo(() => usage.data()?.errors ?? [])
  const mode = createMemo(() => tuiConfig.show_usage_value_mode ?? "used")

  return (
    <Show when={entries().length > 0}>
      <box>
        <box flexDirection="row" gap={1} onMouseDown={() => setOpen((value) => !value)}>
          <text fg={theme().text}>{open() ? "▼" : "▶"}</text>
          <text fg={theme().text}>
            <b>Usage</b>
            <Show when={mode() === "remaining"}>
              <span style={{ fg: theme().textMuted }}> (remaining)</span>
            </Show>
          </text>
        </box>
        <Show when={open()}>
          <For each={entries()}>
            {(entry, index) => {
              const planType = formatPlanType(entry.snapshot.planType)
              const entryErrors = errors()
                .filter((error) => error.provider === entry.provider)
                .map((error) => error.message)
              return (
                <box flexDirection="column" gap={0} marginTop={index() === 0 ? 0 : 1}>
                  <text fg={theme().text}>
                    <b>{entry.displayName}</b>
                    <Show when={planType}>
                      <span style={{ fg: theme().textMuted }}>{` (${planType})`}</span>
                    </Show>
                  </text>
                  <Show when={entry.snapshot.primary}>
                    {(window) => {
                      const usedPercent = usageDisplay(window().usedPercent, "used").percent
                      const displayPercent = usageDisplay(window().usedPercent, mode()).percent
                      return (
                        <text fg={theme().textMuted}>
                          {formatUsageWindowLabel(entry.provider, "primary", window().windowMinutes)}{" "}
                          <span style={{ fg: usageBarColor(usedPercent, theme()) }}>
                            {usageBarString(displayPercent, 10)}
                          </span>{" "}
                          {Math.round(displayPercent)}%{" "}
                          <Show when={window().resetsAt !== null}>({formatUsageResetShort(window().resetsAt)})</Show>
                        </text>
                      )
                    }}
                  </Show>
                  <Show when={entry.snapshot.secondary}>
                    {(window) => {
                      const usedPercent = usageDisplay(window().usedPercent, "used").percent
                      const displayPercent = usageDisplay(window().usedPercent, mode()).percent
                      return (
                        <text fg={theme().textMuted}>
                          {formatUsageWindowLabel(entry.provider, "secondary", window().windowMinutes)}{" "}
                          <span style={{ fg: usageBarColor(usedPercent, theme()) }}>
                            {usageBarString(displayPercent, 10)}
                          </span>{" "}
                          {Math.round(displayPercent)}%{" "}
                          <Show when={window().resetsAt !== null}>({formatUsageResetShort(window().resetsAt)})</Show>
                        </text>
                      )
                    }}
                  </Show>
                  <Show when={entry.snapshot.tertiary}>
                    {(window) => {
                      const usedPercent = usageDisplay(window().usedPercent, "used").percent
                      const displayPercent = usageDisplay(window().usedPercent, mode()).percent
                      return (
                        <text fg={theme().textMuted}>
                          {formatUsageWindowLabel(entry.provider, "tertiary", window().windowMinutes)}{" "}
                          <span style={{ fg: usageBarColor(usedPercent, theme()) }}>
                            {usageBarString(displayPercent, 10)}
                          </span>{" "}
                          {Math.round(displayPercent)}%{" "}
                          <Show when={window().resetsAt !== null}>({formatUsageResetShort(window().resetsAt)})</Show>
                        </text>
                      )
                    }}
                  </Show>
                  <Show when={entry.snapshot.credits}>
                    {(credits) => (
                      <text fg={theme().textMuted}>
                        {formatCreditsLabel(entry.provider, credits(), {
                          mode: mode(),
                          slot: "secondary",
                        })}
                      </text>
                    )}
                  </Show>
                  <Show when={entryErrors.length > 0}>
                    <text fg={theme().error}>{entryErrors.join(" • ")}</text>
                  </Show>
                </box>
              )
            }}
          </For>
        </Show>
      </box>
    </Show>
  )
}

const tui: TuiPlugin = async (api) => {
  api.slots.register({
    order: 150,
    slots: {
      sidebar_content(_ctx, props) {
        return <View api={api} session_id={props.session_id} />
      },
    },
  })
}

const plugin: TuiPluginModule & { id: string } = {
  id,
  tui,
}

export default plugin
