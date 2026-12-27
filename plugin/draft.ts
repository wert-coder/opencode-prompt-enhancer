/**
 * Pure draft and review-dialog logic. No Solid, OpenTUI, or client imports,
 * so this module can be tested offline.
 */

export type ApprovalAction = "send" | "copy" | "cancel"

export const DEFAULT_ACTION: ApprovalAction = "cancel"

export const ACTION_LABELS: Readonly<Record<ApprovalAction, string>> = {
  send: "Send",
  copy: "Copy",
  cancel: "Cancel",
}

/**
 * Turn a slash-command argument into a draft.
 * `undefined` (keybind) or a blank argument means "open the draft dialog".
 */
export function draftFromArgument(input: string | undefined): string | undefined {
  if (input === undefined) return undefined
  const trimmed = input.trim()
  return trimmed === "" ? undefined : trimmed
}

/**
 * Step 1 placeholder rewriter: uppercase the draft.
 * Replaced by the model call in step 2.
 */
export function toCapitals(draft: string): string {
  return draft.toUpperCase()
}

/**
 * Actions offered in the review dialog.
 * The home screen has no current session, so it cannot send.
 */
export function approvalActions(hasSession: boolean): readonly ApprovalAction[] {
  return hasSession ? ["send", "copy", "cancel"] : ["copy", "cancel"]
}

/**
 * Move the highlighted action by `step`, wrapping at both ends.
 * Returns the default action for an empty list or an unknown current action.
 */
export function cycleAction(
  actions: readonly ApprovalAction[],
  current: ApprovalAction,
  step: number,
): ApprovalAction {
  if (actions.length === 0) return DEFAULT_ACTION
  const index = actions.indexOf(current)
  if (index === -1) return DEFAULT_ACTION
  const next = (((index + step) % actions.length) + actions.length) % actions.length
  return actions[next] ?? DEFAULT_ACTION
}

/**
 * Approximate wrapped line count for a block of text in a fixed-width column.
 * Used only to size the scroll viewport; being off by a line never hides text
 * because the scroll box still scrolls its content.
 */
export function wrappedLineCount(text: string, columns: number): number {
  const width = Math.max(1, Math.floor(columns))
  let total = 0
  for (const paragraph of text.split("\n")) {
    const words = paragraph.split(/\s+/).filter((word) => word.length > 0)
    if (words.length === 0) {
      total += 1
      continue
    }
    let lines = 1
    let length = 0
    for (const word of words) {
      if (word.length > width) {
        if (length > 0) {
          lines += 1
          length = 0
        }
        const needed = Math.ceil(word.length / width)
        lines += needed - 1
        const rest = word.length % width
        length = rest === 0 ? width : rest
        continue
      }
      if (length === 0) {
        length = word.length
        continue
      }
      if (length + 1 + word.length <= width) {
        length += 1 + word.length
        continue
      }
      lines += 1
      length = word.length
    }
    total += lines
  }
  return Math.max(1, total)
}

export type TextViewport = {
  readonly height: number
  readonly scrollable: boolean
}

/** Fit a scroll viewport to the text, capped at `maxRows`. */
export function textViewport(text: string, columns: number, maxRows: number): TextViewport {
  const rows = Math.max(1, Math.floor(maxRows))
  const lines = wrappedLineCount(text, columns)
  return {
    height: Math.max(1, Math.min(rows, lines)),
    scrollable: lines > rows,
  }
}
