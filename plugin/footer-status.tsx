/**
 * Compact enhancer status shown in the prompt footer.
 * Ready / rewriting / failed; appends "· context off" when context is disabled.
 */

import type { Context } from "@opencode/plugin/tui/context"
import type { ResolvedTheme } from "@opencode/theme/tui"
import { footerStatusText, footerTone, type EnhanceStatus, type FooterTone } from "./status"

export type EnhancerFooterStatusProps = {
  readonly context: Context
  readonly status: () => EnhanceStatus
  readonly contextEnabled: () => boolean
}

function toneColor(theme: ResolvedTheme, tone: FooterTone) {
  if (tone === "info") return theme.text.feedback.info.base
  if (tone === "error") return theme.text.feedback.error.base
  return theme.text.muted
}

export function EnhancerFooterStatus(props: EnhancerFooterStatusProps) {
  const theme = () => props.context.theme
  return (
    <text fg={toneColor(theme(), footerTone(props.status()))}>
      {footerStatusText(props.status(), props.contextEnabled())}
    </text>
  )
}
