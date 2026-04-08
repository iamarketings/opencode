import type { Config } from "@/config/config"
import type { Provider } from "@/provider/provider"
import { ProviderTransform } from "@/provider/transform"
import type { MessageV2 } from "./message-v2"

export function isOverflow(input: { cfg: Config.Info; tokens: MessageV2.Assistant["tokens"]; model: Provider.Model }) {
  if (input.cfg.compaction?.auto === false) return false
  const context = input.model.limit.context
  if (context === 0) return false

  const count =
    input.tokens.total || input.tokens.input + input.tokens.output + input.tokens.cache.read + input.tokens.cache.write

  // Reserve headroom so compaction triggers before the next turn overflows.
  // maxOutputTokens() is capped at 32K (OUTPUT_TOKEN_MAX) regardless of the
  // model's raw output limit, so this is never excessively aggressive.
  // Users can override via config.compaction.reserved if needed (#12924).
  const reserved = input.cfg.compaction?.reserved ?? ProviderTransform.maxOutputTokens(input.model)
  const usable = input.model.limit.input ? input.model.limit.input - reserved : context - reserved
  return count >= usable
}
