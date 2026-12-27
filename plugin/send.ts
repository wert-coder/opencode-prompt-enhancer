/**
 * Send an approved rewrite to the current session through the public client
 * API, then refresh the local session data so the message is visible without
 * waiting for the event stream. Errors from the prompt call are returned for
 * the dialog to display; a refresh failure after a successful prompt does not
 * turn the send into an error (the server already accepted the message).
 */

import { shortError } from "./errors"

export type SendPromptInput = {
  readonly sessionID: string
  readonly text: string
  readonly delivery: "steer"
}

export type SendRewriteInput = {
  readonly sessionID: string
  readonly text: string
  readonly prompt: (input: SendPromptInput) => Promise<unknown>
  readonly refresh?: () => Promise<void>
}

export type SendOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string }

export async function sendRewrite(input: SendRewriteInput): Promise<SendOutcome> {
  try {
    await input.prompt({
      sessionID: input.sessionID,
      text: input.text,
      delivery: "steer",
    })
  } catch (error) {
    return { ok: false, message: `Send failed: ${shortError(error)}` }
  }

  if (input.refresh) {
    try {
      await input.refresh()
    } catch {
      // The prompt was delivered; let the normal event stream converge state.
    }
  }

  return { ok: true }
}
