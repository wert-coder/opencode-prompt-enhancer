/**
 * Enhancer — OpenCode 2.3.2 TUI plugin (step 1: capitals spike).
 *
 *   /enhance <draft>  rewrite the argument and open the review dialog
 *   /enhance          open the draft dialog (prefilled with the last draft)
 *   <leader>h         open the draft dialog (prefilled with the last draft)
 *
 * Step 1 uses an uppercase placeholder instead of a model call. The review
 * dialog offers Send / Copy / Cancel (Copy / Cancel on the home screen) and
 * never sends without confirmation.
 */

import { Plugin } from "@opencode/plugin/tui"
import { ApprovalDialog } from "./approval-dialog"
import { draftFromArgument, toCapitals } from "./draft"
import { shortError } from "./errors"

type EnhancerState = {
  lastDraft: string
}

export default Plugin.define({
  id: "enhancer",
  setup(context) {
    const [state, update] = context.storage.store<EnhancerState>("state", {
      initial: { lastDraft: "" },
    })

    async function rememberDraft(draft: string) {
      try {
        await update((current) => {
          current.lastDraft = draft
        })
      } catch (error) {
        context.ui.toast.show({
          title: "Enhancer",
          message: `Could not save last draft: ${shortError(error)}`,
          variant: "warning",
        })
      }
    }

    function showReview(text: string) {
      const route = context.ui.router.current()
      const sessionID = route.type === "session" ? route.sessionID : undefined
      return new Promise<void>((resolve) => {
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          resolve()
        }
        context.ui.dialog.show(
          () => <ApprovalDialog context={context} text={text} sessionID={sessionID} />,
          finish,
        )
        context.ui.dialog.set({ size: "large", centered: true })
      })
    }

    async function openDraftPrompt() {
      const previous = state.lastDraft.trim()
      const value = await context.ui.dialog.prompt({
        title: "Enhance prompt",
        description: "Write a rough draft. You will review the rewrite before anything is sent.",
        placeholder: "Describe what you want…",
        ...(previous ? { value: state.lastDraft } : {}),
      })
      if (value === undefined) return
      const draft = value.trim()
      if (!draft) {
        context.ui.toast.show({
          title: "Enhancer",
          message: "The draft is empty — nothing to rewrite.",
          variant: "warning",
        })
        return
      }
      await rememberDraft(draft)
      await showReview(toCapitals(draft))
    }

    async function enhance(input?: string) {
      try {
        const draft = draftFromArgument(input)
        if (draft === undefined) {
          await openDraftPrompt()
          return
        }
        await rememberDraft(draft)
        await showReview(toCapitals(draft))
      } catch (error) {
        context.ui.toast.show({
          title: "Enhancer",
          message: `Enhance failed: ${shortError(error)}`,
          variant: "error",
        })
      }
    }

    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "enhancer.enhance",
          title: "Enhancer: Rewrite prompt",
          description: "Rewrite a rough draft, then review it before sending or copying.",
          group: "Enhancer",
          bind: "<leader>h",
          slash: { name: "enhance", arguments: true },
          enabled: () => true,
          run: (input) => enhance(input),
        },
      ],
    }))
  },
})
