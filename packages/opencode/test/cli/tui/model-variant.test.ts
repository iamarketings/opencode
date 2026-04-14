import { describe, expect, test } from "bun:test"
import {
  cycleModelVariant,
  getConfiguredAgentVariant,
  resolveModelVariant,
} from "../../../src/cli/cmd/tui/context/model-variant"

describe("tui model variant", () => {
  test("resolves configured variant when active model matches", () => {
    const value = getConfiguredAgentVariant({
      agent: { model: { providerID: "openai", modelID: "gpt-5.2" }, variant: "high" },
      model: { providerID: "openai", modelID: "gpt-5.2", variants: { low: {}, high: {} } },
    })

    expect(value).toBe("high")
  })

  test("ignores configured variant when active model does not match", () => {
    const value = getConfiguredAgentVariant({
      agent: { model: { providerID: "openai", modelID: "gpt-5.2" }, variant: "high" },
      model: { providerID: "anthropic", modelID: "claude-sonnet-4", variants: { low: {}, high: {} } },
    })

    expect(value).toBeUndefined()
  })

  test("prefers selected variant over configured variant", () => {
    const value = resolveModelVariant({
      variants: ["low", "high", "xhigh"],
      selected: "xhigh",
      configured: "high",
    })

    expect(value).toBe("xhigh")
  })

  test("treats default sentinel as explicit default", () => {
    const value = resolveModelVariant({
      variants: ["low", "high", "xhigh"],
      selected: "default",
      configured: "high",
    })

    expect(value).toBeUndefined()
  })

  test("cycles from default sentinel to first variant", () => {
    const value = cycleModelVariant({
      variants: ["low", "high", "xhigh"],
      selected: "default",
      configured: "high",
    })

    expect(value).toBe("low")
  })

  test("cycles through all variants from explicit selection", () => {
    const variants = ["low", "high", "xhigh"]
    const first = cycleModelVariant({ variants, selected: undefined, configured: "high" })
    const second = cycleModelVariant({ variants, selected: first, configured: "high" })
    const third = cycleModelVariant({ variants, selected: second, configured: "high" })
    const fourth = cycleModelVariant({ variants, selected: third, configured: "high" })

    expect(first).toBe("low")
    expect(second).toBe("high")
    expect(third).toBe("xhigh")
    expect(fourth).toBeUndefined()
  })
})
