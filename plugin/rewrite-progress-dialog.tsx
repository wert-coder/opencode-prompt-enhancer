/**
 * Modal shown while the stateless model rewrite request is in flight.
 * Escape closes it through the host dialog layer; the plugin aborts the
 * request from the dialog's onClose callback.
 */

import type { Context } from "@opencode/plugin/tui/context"

export type RewriteProgressDialogProps = {
  readonly context: Context
  readonly modelLabel: string
}

export function RewriteProgressDialog(props: RewriteProgressDialogProps) {
  const theme = () => props.context.theme
  return (
    <box paddingLeft={3} paddingRight={3} paddingBottom={1} gap={1}>
      <box flexDirection="row" justifyContent="space-between">
        <text fg={theme().text.base}>
          <b>Enhancer · rewriting</b>
        </text>
        <text fg={theme().text.muted}>esc</text>
      </box>
      <text fg={theme().text.base} wrapMode="word">
        Model: {props.modelLabel}
      </text>
      <text fg={theme().text.muted} wrapMode="word">
        Gathering context and rewriting your draft. Nothing is sent to the session.
      </text>
      <text fg={theme().text.base}>Rewriting…</text>
    </box>
  )
}
