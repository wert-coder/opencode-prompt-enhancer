/**
 * Review dialog: shows the full rewrite, scrollable when long, with
 * Send / Copy / Cancel. Cancel is selected by default so a stray Enter
 * cannot send the prompt. On the home screen only Copy / Cancel are offered.
 */

import process from "node:process"
import type { ScrollBoxRenderable } from "@opentui/core"
import type { Context } from "@opencode/plugin/tui/context"
import { useTerminalDimensions } from "@opentui/solid"
import { createSignal, For, onCleanup, Show } from "solid-js"
import {
  copyToClipboard,
  isSshSession,
  runClipboardCommand,
  systemClipboardCommands,
} from "./clipboard"
import {
  ACTION_LABELS,
  approvalActions,
  cycleAction,
  DEFAULT_ACTION,
  textViewport,
  type ApprovalAction,
} from "./draft"
import { shortError } from "./errors"
import { sendRewrite } from "./send"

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
  const [copying, setCopying] = createSignal(false)
  const [notice, setNotice] = createSignal<Notice | undefined>()
  const locked = () => busy() || copying()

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

  function systemClipboardAvailable() {
    if (isSshSession(process.env)) return false
    return systemClipboardCommands(process.platform, process.env).length > 0
  }

  function move(step: number) {
    if (locked()) return
    setActive((current) => cycleAction(actions(), current, step))
  }

  async function copyText() {
    if (locked()) return
    setCopying(true)
    setNotice(undefined)
    try {
      const result = await copyToClipboard(props.text, {
        platform: process.platform,
        env: process.env,
        run: runClipboardCommand,
        osc52Supported: clipboardSupported,
        copyOsc52: (text) => props.context.renderer.copyToClipboardOSC52(text),
      })
      if (!alive) return
      setCopying(false)
      if (!result.ok) {
        setNotice({ tone: "warning", message: result.message })
        return
      }
      props.context.ui.toast.show({ title: "Enhancer", message: "Copied rewrite to clipboard", variant: "success" })
      props.context.ui.dialog.clear()
    } catch (error) {
      if (!alive) return
      setCopying(false)
      setNotice({
        tone: "warning",
        message: `Copy failed: ${shortError(error)}. The text stays here — select it manually, or press Esc.`,
      })
    }
  }

  async function sendText() {
    if (!sessionID || locked()) return
    setBusy(true)
    setNotice(undefined)
    try {
      const outcome = await sendRewrite({
        sessionID,
        text: props.text,
        prompt: (input) => props.context.client.session.prompt(input),
        refresh: async () => {
          // The public client call does not admit the message optimistically,
          // so read the accepted session back explicitly; SSE updates continue
          // streaming normally after this.
          await Promise.allSettled([
            props.context.data.session.message.sync(sessionID),
            props.context.data.session.pending.sync(sessionID),
            props.context.data.session.sync(sessionID),
          ])
        },
      })
      if (!alive) return
      if (!outcome.ok) {
        setBusy(false)
        setNotice({ tone: "error", message: outcome.message })
        return
      }
      props.context.ui.toast.show({ title: "Enhancer", message: "Sent rewrite to the session", variant: "success" })
      props.context.ui.dialog.clear()
    } catch (error) {
      if (!alive) return
      setBusy(false)
      setNotice({ tone: "error", message: `Send failed: ${shortError(error)}` })
    }
  }

  function trigger(action: ApprovalAction) {
    if (locked()) return
    if (action === "cancel") {
      props.context.ui.dialog.clear()
      return
    }
    if (action === "copy") {
      void copyText()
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
    enabled: () => !locked(),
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
      <Show when={!clipboardSupported() && !systemClipboardAvailable() && !notice()}>
        <text fg={theme().text.feedback.warning.base} wrapMode="word">
          Clipboard copy is unavailable here (no system clipboard tool and OSC 52 unsupported). The text stays visible here.
        </text>
      </Show>
      <box flexDirection="row" justifyContent="space-between" gap={2}>
        <text fg={theme().text.faint} wrapMode="none">
          {busy()
            ? "Sending…"
            : copying()
              ? "Copying…"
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
                  active() === action && !locked() ? theme().background.action.primary.focused : undefined
                }
                onMouseOver={() => {
                  if (!locked()) setActive(action)
                }}
                onMouseUp={() => trigger(action)}
              >
                <text
                  fg={
                    locked()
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
