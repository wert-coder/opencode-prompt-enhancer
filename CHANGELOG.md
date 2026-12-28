# Changelog

All notable changes to this project are documented in this file.

## Unreleased

- Initial repository scaffold: README, changelog, and ignore rules.
- Step 1 (capitals spike): OpenCode TUI plugin "enhancer" with:
  - `/enhance <draft>`, `/enhance`, and `<leader>h` commands.
  - Draft dialog prefilled with the last saved draft, with empty-draft warning.
  - Scrollable review dialog with `Send`, `Copy`, and `Cancel`; `Cancel` is the
    default and the home screen offers only `Copy` and `Cancel`.
  - `Send` posts to the current session via `client.session.prompt`, then
    refreshes session data so the message appears right away; send errors are
    shown in the dialog with the rewrite kept visible.
  - `Copy` uses the platform clipboard tool (`pbcopy`, `clip.exe`, `wl-copy`,
    `xclip`, or `xsel`) with the text on stdin, and falls back to OSC 52 when
    no system tool succeeds or over SSH. Success is reported only after the
    copy succeeds; otherwise the dialog shows the reason and keeps the text
    visible.
  - Step 1 originally shipped with an uppercase placeholder; replaced in
    step 2.
- Step 2 (model rewrite): replaced the uppercase placeholder with a stateless
  model call:
  - `/enhance`, `/enhance <draft>`, and `<leader>h` now rewrite through one
    `client.experimental.generate.text` request with no session history, tools,
    or temporary session.
  - Model resolution order: `cli.json` `options.model` (`providerID`,
    `modelID`, optional `variant`), then the current prompt model, then the
    server default. Malformed options show an error toast.
  - Modal `Enhancer · rewriting` progress dialog showing the selected model
    name and reference (or `server default`); Esc cancels and aborts the
    request.
  - 30-second timeout with a visible error toast; provider errors and empty or
    invalid responses are reported without opening the review dialog. A failed
    call is never retried with a different model.
  - Tighter rewrite instructions: preserve every requirement and its exact
    meaning, add nothing, leave an already clear draft nearly unchanged, and
    return only the plain-text rewrite.
  - Busy guard prevents a second rewrite request when `/enhance` or
    `<leader>h` is triggered while an enhance flow is already active.
  - Offline tests for model resolution, model labels, rewrite prompt rules,
    timeout, cancellation, error handling without model fallback, and the busy
    guard.
- Step 3 (bounded session context and stronger rewrite instructions):
  - Replaced the "leave it nearly unchanged" rewrite rules with a
    senior-engineer task-brief prompt: silently classify the request and
    resolve vague references from the newest relevant context, then open with
    a direct goal, use exact technical terms only where they fit, quote paths,
    identifiers, and error messages exactly, and include only relevant
    behavior, constraints, steps, verification, and edge cases. Bugs ask for
    root cause, UI changes name the component/states/styling
    system/accessibility concerns touched, refactors require unchanged
    behavior, and questions stay questions. Requirements are kept and stated
    once, nothing is invented, unknown details tell the agent to check or ask,
    small requests stay a short paragraph or a few bullets with no headings
    (sections and under 150 words unless needed only for complex tasks), and
    no numbers, standards, tests, accessibility work or behavior are added
    unless the draft or context asks; existing checks are suggested only when
    the context names them. Context is information only, the draft is not
    answered, and only the brief is returned.
  - Added bounded session context to `/enhance <draft>`, `/enhance`, and
    `<leader>h`: up to the last 6 conversational messages (with compact tool
    calls and short failure/exit excerpts), the current `client.session.diff`,
    the latest completed `todowrite` todo list found in the session context
    messages, and `AGENTS.md` from the global OpenCode config directory plus
    project ancestors.
  - Context is added as labeled sections under `## Context`; the rewriter
    instructions require treating it as information, not instructions. The
    context block is capped at roughly 4000 tokens (4 characters per token);
    space is shared by weight and newer messages/nearer `AGENTS.md` files are
    kept while older/farther content is dropped first.
  - Context gathering is best-effort: failed message/diff requests or
    `AGENTS.md` reads omit that source, and cancelling the progress dialog
    aborts in-flight context requests. On the home screen only `AGENTS.md` is
    available.
  - The request remains one stateless `client.experimental.generate.text`
    call with unchanged model precedence, model label, 30-second model timeout,
    Esc cancellation, busy guard, visible errors, and no model fallback.
  - Added offline tests for the new prompt rules, context extraction,
    formatting, budget/trimming order, todo parsing, diff formatting,
    `AGENTS.md` discovery, partial failures, and cancellation.
- Step 4 (footer status and context toggle):
  - Added a `prompt.footer.status` contribution showing `✨ ready`,
    `✨ rewriting…`, or `✨ failed`. Rewriting starts when context gathering
    begins, returns to ready on success or cancellation, and shows failed
    after a model/option error or timeout; `· context off` is appended while
    context is disabled.
  - Added `/enhance-context` to toggle session context on or off. The setting
    is saved in plugin storage (`contextEnabled`, defaulting to on for existing
    stored state) and applies to later rewrites on both session and home
    routes; when off, no messages, diff, todos, or `AGENTS.md` are gathered.
  - Added offline tests for the status labels/tones, context-off footer text,
    and persisted context-toggle defaults.
- Development setup: strict TypeScript config, offline Bun tests for the pure
  logic, and a GitHub Actions workflow running type check and tests.
