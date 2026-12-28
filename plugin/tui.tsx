/**
 * Enhancer — OpenCode 2.3.2 TUI plugin.
 *
 *   /enhance <draft>    rewrite the argument with the model and review it
 *   /enhance            open the draft dialog (prefilled with the last draft)
 *   <leader>h           open the draft dialog (prefilled with the last draft)
 *   /enhance-context    turn bounded session context on or off
 *
 * The rewrite uses a stateless `generate.text` request (no session, no tools),
 * retrying once on the same model if the text is empty, with a timeout and
 * cancellation when the progress dialog is closed.
 * When context is on and a session is open, recent messages, the current
 * session diff, the latest todo list, and AGENTS.md are packed into a labeled
 * block capped at roughly 4000 tokens and sent as information with the draft.
 * The prompt footer shows ready / rewriting / failed status. The review dialog
 * offers Send / Copy / Cancel (Copy / Cancel on the home screen) and never
 * sends without confirmation.
 */

import { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import { ApprovalDialog } from "./approval-dialog"
import { collectSessionContext, loadLocalAgentsFiles } from "./context"
import { draftFromArgument } from "./draft"
import { shortError } from "./errors"
import { EnhancerFooterStatus } from "./footer-status"
import {
  createRunGuard,
  formatRewriteModelLabel,
  resolveRewriteModel,
  rewriteDraft,
  type RewriteModel,
} from "./rewrite"
import { RewriteProgressDialog } from "./rewrite-progress-dialog"
import { isContextEnabled, toggleContextEnabled, type EnhanceStatus } from "./status"

type EnhancerState = {
  lastDraft: string
  contextEnabled: boolean
}

export default Plugin.define({
  id: "enhancer",
  setup(context) {
    const [state, update] = context.storage.store<EnhancerState>("state", {
      initial: { lastDraft: "", contextEnabled: true },
    })
    const guard = createRunGuard()
    const [status, setStatus] = createSignal<EnhanceStatus>("ready")
    const contextEnabled = () => isContextEnabled(state.contextEnabled)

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
        setStatus("failed")
        context.ui.toast.show({
          title: "Enhancer",
          message: resolution.message,
          variant: "error",
          duration: 8000,
        })
        return
      }
      const controller = new AbortController()
      setStatus("rewriting")
      const progress = showProgress(controller, modelLabel(resolution.model))
      let sessionContext = ""
      if (contextEnabled()) {
        try {
          sessionContext = await gatherContext(sessionID, controller.signal)
        } catch {
          sessionContext = ""
        }
      }
      if (!progress.isPresent()) {
        setStatus("ready")
        return
      }
      const outcome = await rewriteDraft({
        draft,
        context: sessionContext,
        model: resolution.model,
        signal: controller.signal,
        generate: (input, options) => context.client.experimental.generate.text(input, options),
      })
      if (!progress.isPresent()) {
        setStatus("ready")
        return
      }
      progress.close()
      if (!outcome.ok) {
        if (outcome.kind === "cancelled") {
          setStatus("ready")
          return
        }
        setStatus("failed")
        context.ui.toast.show({
          title: "Enhancer",
          message: outcome.message,
          variant: "error",
          duration: 8000,
        })
        return
      }
      setStatus("ready")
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
        setStatus("failed")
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

    async function toggleContext() {
      const enabled = toggleContextEnabled(state.contextEnabled)
      try {
        await update((current) => {
          current.contextEnabled = enabled
        })
        context.ui.toast.show({
          title: "Enhancer",
          message: enabled ? "Session context is on." : "Session context is off.",
          variant: "info",
        })
      } catch (error) {
        context.ui.toast.show({
          title: "Enhancer",
          message: `Could not save context setting: ${shortError(error)}`,
          variant: "warning",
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
        {
          id: "enhancer.context",
          title: "Enhancer: Toggle session context",
          description: "Turn session context (recent messages, diff, todo list, AGENTS.md) on or off for rewrites.",
          group: "Enhancer",
          slash: { name: "enhance-context" },
          enabled: () => true,
          run: () => toggleContext(),
        },
      ],
    }))

    const disposeFooter = context.ui.slot({
      append: "prompt.footer.status",
      render: () => (
        <EnhancerFooterStatus
          context={context}
          status={status}
          contextEnabled={contextEnabled}
        />
      ),
    })

    return () => {
      disposeFooter()
    }
  },
})
