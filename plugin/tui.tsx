/**
 * Enhancer — OpenCode 2.3.2 TUI plugin (step 3: bounded session context).
 *
 *   /enhance <draft>  rewrite the argument with the model and review it
 *   /enhance          open the draft dialog (prefilled with the last draft)
 *   <leader>h         open the draft dialog (prefilled with the last draft)
 *
 * The rewrite uses one stateless `generate.text` request (no session, no
 * tools), with a timeout and cancellation when the progress dialog is closed.
 * When a session is open, recent messages, the current session diff, the
 * latest todo list, and AGENTS.md are packed into a labeled block capped at
 * roughly 4000 tokens and sent as information with the draft. The review
 * dialog offers Send / Copy / Cancel (Copy / Cancel on the home screen) and
 * never sends without confirmation.
 */

import { Plugin } from "@opencode/plugin/tui"
import { ApprovalDialog } from "./approval-dialog"
import { collectSessionContext, loadLocalAgentsFiles } from "./context"
import { draftFromArgument } from "./draft"
import { shortError } from "./errors"
import {
  createRunGuard,
  formatRewriteModelLabel,
  resolveRewriteModel,
  rewriteDraft,
  type RewriteModel,
} from "./rewrite"
import { RewriteProgressDialog } from "./rewrite-progress-dialog"

type EnhancerState = {
  lastDraft: string
}

export default Plugin.define({
  id: "enhancer",
  setup(context) {
    const [state, update] = context.storage.store<EnhancerState>("state", {
      initial: { lastDraft: "" },
    })
    const guard = createRunGuard()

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

    function modelLabel(model: RewriteModel | undefined) {
      if (!model) return formatRewriteModelLabel(model)
      const info = context.data.location.model
        .list(context.location)
        ?.find((item) => item.providerID === model.providerID && item.id === model.id)
      return formatRewriteModelLabel(model, info)
    }

    function showProgress(controller: AbortController, label: string) {
      let present = true
      context.ui.dialog.show(
        () => <RewriteProgressDialog context={context} modelLabel={label} />,
        () => {
          if (!present) return
          present = false
          controller.abort()
        },
      )
      context.ui.dialog.set({ size: "medium", centered: true })
      return {
        isPresent: () => present,
        close: () => {
          if (!present) return
          present = false
          context.ui.dialog.clear()
        },
      }
    }

    function showReview(text: string, sessionID: string | undefined) {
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

    async function gatherContext(sessionID: string | undefined, signal: AbortSignal): Promise<string> {
      const session = sessionID ? context.data.session.get(sessionID) : undefined
      const directory = session?.location.directory ?? context.location?.directory
      return collectSessionContext({
        sessionID,
        directory,
        signal,
        fetchMessages: (id) => context.client.session.context({ sessionID: id }, { signal }),
        fetchDiff: (id) => context.client.session.diff({ sessionID: id }, { signal }),
        loadAgentsFiles: loadLocalAgentsFiles,
      })
    }

    async function rewriteAndReview(draft: string) {
      const route = context.ui.router.current()
      const sessionID = route.type === "session" ? route.sessionID : undefined
      const resolution = resolveRewriteModel(context.options, context.ui.model.current())
      if (!resolution.ok) {
        context.ui.toast.show({
          title: "Enhancer",
          message: resolution.message,
          variant: "error",
          duration: 8000,
        })
        return
      }
      const controller = new AbortController()
      const progress = showProgress(controller, modelLabel(resolution.model))
      let sessionContext = ""
      try {
        sessionContext = await gatherContext(sessionID, controller.signal)
      } catch {
        sessionContext = ""
      }
      if (!progress.isPresent()) return
      const outcome = await rewriteDraft({
        draft,
        context: sessionContext,
        model: resolution.model,
        signal: controller.signal,
        generate: (input, options) => context.client.experimental.generate.text(input, options),
      })
      if (!progress.isPresent()) return
      progress.close()
      if (!outcome.ok) {
        if (outcome.kind === "cancelled") return
        context.ui.toast.show({
          title: "Enhancer",
          message: outcome.message,
          variant: "error",
          duration: 8000,
        })
        return
      }
      await showReview(outcome.text, sessionID)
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
      await rewriteAndReview(draft)
    }

    async function enhance(input?: string) {
      const release = guard.tryStart()
      if (!release) {
        context.ui.toast.show({
          title: "Enhancer",
          message: "Enhancer is already busy — finish or cancel the current dialog first.",
          variant: "warning",
        })
        return
      }
      try {
        const draft = draftFromArgument(input)
        if (draft === undefined) {
          await openDraftPrompt()
          return
        }
        await rememberDraft(draft)
        await rewriteAndReview(draft)
      } catch (error) {
        context.ui.toast.show({
          title: "Enhancer",
          message: `Enhance failed: ${shortError(error)}`,
          variant: "error",
          duration: 8000,
        })
      } finally {
        release()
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
