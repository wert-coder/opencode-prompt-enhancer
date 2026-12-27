/**
 * Review dialog: shows the full rewrite, scrollable when long, with
 * Send / Copy / Cancel. Cancel is selected by default so a stray Enter
 * cannot send the prompt. On the home screen only Copy / Cancel are offered.
 */

import type { ScrollBoxRenderable } from "@opentui/core"
import type { Context } from "@opencode/plugin/tui/context"
import { useTerminalDimensions } from "@opentui/solid"
import { createSignal, For, onCleanup, Show } from "solid-js"
import {
  ACTION_LABELS,
  approvalActions,
  cycleAction,
  DEFAULT_ACTION,
  textViewport,
  type ApprovalAction,
} from "./draft"
import { shortError } from "./errors"

/** `large` dialog width in OpenCode 2.3.2 (see packages/tui/src/ui/dialog.tsx). */
const LARGE_DIALOG_COLUMNS = 88
/** Dialog side padding plus a little slack for wrapping estimates. */
const TEXT_INSET_COLUMNS = 8

type Notice = {
  readonly tone: "warning" | "error"
  readonly message: string
}

export type ApprovalDialogProps = {
  readonly context: Context
  readonly text: string
  /** Present on a session route; absent on the home screen (Copy / Cancel only). */
  readonly sessionID?: string
}

export function ApprovalDialog(props: ApprovalDialogProps) {
  const theme = () => props.context.theme
  const dimensions = useTerminalDimensions()
  const sessionID = props.sessionID
  const actions = () => approvalActions(sessionID !== undefined)
  const [active, setActive] = createSignal<ApprovalAction>(DEFAULT_ACTION)
  const [busy, setBusy] = createSignal(false)
  const [notice, setNotice] = createSignal<Notice | undefined>()

  let alive = true
  let scroll: ScrollBoxRenderable | undefined
  onCleanup(() => {
    alive = false
  })

  const columns = () =>
    Math.max(20, Math.min(LARGE_DIALOG_COLUMNS, dimensions().width - 2) - TEXT_INSET_COLUMNS)
  const maxRows = () => Math.max(3, Math.min(18, dimensions().height - 14))
  const view = () => textViewport(props.text, columns(), maxRows())

  function clipboardSupported() {
    try {
      return props.context.renderer.isOsc52Supported()
    } catch {
      return false
    }
  }

  function move(step: number) {
    if (busy()) return
    setActive((current) => cycleAction(actions(), current, step))
  }

  function copyText() {
    let copied = false
    try {
      if (!props.context.renderer.isOsc52Supported()) {
        setNotice({
          tone: "warning",
          message:
            "This terminal may not support clipboard copy (OSC 52). The text stays here — select it manually, or press Esc.",
        })
        return
      }
      copied = props.context.renderer.copyToClipboardOSC52(props.text)
    } catch (error) {
      setNotice({
        tone: "warning",
        message: `Copy failed: ${shortError(error)}. The text stays here — select it manually, or press Esc.`,
      })
      return
    }
    if (!copied) {
      setNotice({
        tone: "warning",
        message:
          "Copy failed — this terminal may not support OSC 52. The text stays here — select it manually, or press Esc.",
      })
      return
    }
    props.context.ui.toast.show({ title: "Enhancer", message: "Copied rewrite to clipboard", variant: "success" })
    props.context.ui.dialog.clear()
  }

  async function sendText() {
    if (!sessionID || busy()) return
    setBusy(true)
    setNotice(undefined)
    try {
      await props.context.client.session.prompt({ sessionID, text: props.text })
      if (!alive) return
      props.context.ui.toast.show({ title: "Enhancer", message: "Sent rewrite to the session", variant: "success" })
      props.context.ui.dialog.clear()
    } catch (error) {
      if (!alive) return
      setBusy(false)
      setNotice({ tone: "error", message: `Send failed: ${shortError(error)}` })
    }
  }

  function trigger(action: ApprovalAction) {
    if (busy()) return
    if (action === "cancel") {
      props.context.ui.dialog.clear()
      return
    }
    if (action === "copy") {
      copyText()
      return
    }
    void sendText()
  }

  // Modal layer while the dialog is mounted. Left/Right and Tab move between
  // actions, Enter activates the highlighted one, and Up/Down/PageUp/PageDown
  // scroll the rewrite (OpenTUI 0.8.4 does not scroll a ScrollBox from keys by
  // itself). Escape is handled by the host dialog layer, which closes the
  // dialog and settles it as Cancel.
  function scrollByRows(rows: number) {
    scroll?.scrollBy(rows)
  }

  function scrollToEnd() {
    if (scroll) scroll.scrollTo(scroll.scrollHeight)
  }

  props.context.keymap.layer(() => ({
    mode: "modal",
    priority: 1,
    enabled: () => !busy(),
    commands: [
      { bind: "up", title: "Scroll rewrite up", group: "Enhancer", run: () => scrollByRows(-1) },
      { bind: "down", title: "Scroll rewrite down", group: "Enhancer", run: () => scrollByRows(1) },
      { bind: "pageup", title: "Scroll rewrite up a page", group: "Enhancer", run: () => scrollByRows(-view().height) },
      { bind: "pagedown", title: "Scroll rewrite down a page", group: "Enhancer", run: () => scrollByRows(view().height) },
      { bind: "home", title: "Scroll to start of rewrite", group: "Enhancer", run: () => scroll?.scrollTo(0) },
      { bind: "end", title: "Scroll to end of rewrite", group: "Enhancer", run: scrollToEnd },
      { bind: "left", title: "Previous review action", group: "Enhancer", run: () => move(-1) },
      { bind: "shift+tab", title: "Previous review action", group: "Enhancer", run: () => move(-1) },
      { bind: "right", title: "Next review action", group: "Enhancer", run: () => move(1) },
      { bind: "tab", title: "Next review action", group: "Enhancer", run: () => move(1) },
      { bind: "return", title: "Choose review action", group: "Enhancer", run: () => trigger(active()) },
    ],
  }))

  return (
    <box paddingLeft={3} paddingRight={3} paddingBottom={1} gap={1}>
      <box flexDirection="row" justifyContent="space-between">
        <text fg={theme().text.base}>
          <b>Enhancer · review</b>
        </text>
        <text fg={theme().text.muted}>esc</text>
      </box>
      <text fg={theme().text.muted} wrapMode="word">
        {sessionID
          ? "Review the rewrite. Nothing is sent until you choose Send."
          : "Review the rewrite. Copy it to the clipboard, then paste it into the prompt."}
      </text>
      <scrollbox
        ref={(value: ScrollBoxRenderable) => {
          scroll = value
        }}
        height={view().height}
        scrollbarOptions={{ visible: false }}
      >
        <text fg={theme().text.base} wrapMode="word">
          {props.text}
        </text>
      </scrollbox>
      <Show when={notice()}>
        {(current) => (
          <text
            fg={
              current().tone === "error"
                ? theme().text.feedback.error.base
                : theme().text.feedback.warning.base
            }
            wrapMode="word"
          >
            {current().message}
          </text>
        )}
      </Show>
      <Show when={!clipboardSupported() && !notice()}>
        <text fg={theme().text.feedback.warning.base} wrapMode="word">
          Clipboard copy may not work in this terminal (OSC 52 unsupported). The text stays visible here.
        </text>
      </Show>
      <box flexDirection="row" justifyContent="space-between" gap={2}>
        <text fg={theme().text.faint} wrapMode="none">
          {busy()
            ? "Sending…"
            : view().scrollable
              ? "↑/↓ scroll · ←/→ choose · enter confirm"
              : "←/→ choose · enter confirm"}
        </text>
        <box flexDirection="row" gap={1} flexShrink={0}>
          <For each={actions()}>
            {(action) => (
              <box
                paddingLeft={1}
                paddingRight={1}
                backgroundColor={
                  active() === action && !busy() ? theme().background.action.primary.focused : undefined
                }
                onMouseOver={() => {
                  if (!busy()) setActive(action)
                }}
                onMouseUp={() => trigger(action)}
              >
                <text
                  fg={
                    busy()
                      ? theme().text.faint
                      : active() === action
                        ? theme().text.action.primary.focused
                        : theme().text.muted
                  }
                >
                  {ACTION_LABELS[action]}
                </text>
              </box>
            )}
          </For>
        </box>
      </box>
    </box>
  )
}
