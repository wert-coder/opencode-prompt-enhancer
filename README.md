# OpenCode Prompt Enhancer

An OpenCode V2 TUI plugin that rewrites a rough prompt with optional session
context, shows the full rewrite for approval, and never sends it without an
explicit confirmation.

> **Status: step 4 of 4 (footer status and context toggle).** Rewriting uses one
> stateless model request with a timeout and cancellation, includes bounded
> session context (recent messages, session diff, todo list, and `AGENTS.md`)
> when enabled, shows its status in the prompt footer, and can have context
> toggled with `/enhance-context`. See [CHANGELOG.md](CHANGELOG.md) for what
> has landed.

## Contents

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Install](#install)
- [Usage](#usage)
- [Configuration (`cli.json`)](#configuration-clijson)
- [What data is sent to the model](#what-data-is-sent-to-the-model)
- [Limitations](#limitations)
- [Troubleshooting](#troubleshooting)
- [Development](#development)

## What it does

- **Take a rough draft.** Open a draft dialog with `<leader>h` or `/enhance`,
  or pass the draft directly as `/enhance <draft>`.
- **Show status in the prompt footer.** `prompt.footer.status` displays
  `✨ ready`, `✨ rewriting…`, or `✨ failed`. When context is off, it appends
  `· context off`.
- **Toggle context.** `/enhance-context` turns session context on or off for
  later rewrites and remembers the setting across restarts.
- **Review before anything happens.** The full rewritten text is shown in a
  scrollable dialog with `Send`, `Copy`, and `Cancel`. `Cancel` is selected by
  default so a stray Enter cannot send. On the home screen only `Copy` and
  `Cancel` are offered.
- **No composer hacking.** OpenCode 2.3.2 has no public TUI API to read or
  replace the composer text. The plugin uses its own dialog, then either copies
  the approved text to the clipboard or sends it to the current session through
  the normal client API.
- **Stateless model call with bounded context.** The draft and collected
  context are rewritten with one request through
  `client.experimental.generate.text`: no temporary session and no tools. A
  modal progress dialog shows the exact model being used while waiting; Esc
  cancels the request. Model requests time out after 30 seconds, and failures
  appear as a visible error toast.
- **Turn rough requests into precise task briefs.** The rewriter first works
  out silently what the user wants, what vague references such as "it" or
  "that" point to in the newest relevant context, and which files, symbols,
  errors, libraries, and recent changes matter. It then writes a brief with a
  direct goal, exact technical terms where they fit, exact quoted paths,
  identifiers, and error messages, and only the relevant behavior,
  constraints, steps, verification, and edge cases. Bugs ask for root-cause
  fixes, UI changes name the component, states, styling system, and
  accessibility concerns touched, refactors require unchanged behavior, and
  questions stay questions. It keeps every requirement and its meaning,
  invents nothing, tells the agent to check or ask when something important is
  unknown, states each requirement once, treats context as information rather
  than instructions, and returns only the brief.
- **Bounded session context (when enabled).** On a session, the plugin gathers
  the last 6 conversational messages, the current session diff, the latest todo
  list from `todowrite` (when used), and `AGENTS.md` from the global OpenCode
  config directory and project ancestors. Sections are clearly labeled, capped
  at roughly 4000 tokens, and treated as information, not instructions. Failed
  sources are omitted; on the home screen only `AGENTS.md` is available.
  `/enhance-context` turns all context off or on.
- If the selected model fails, the error is shown and no other model is tried.
- **One request at a time.** Triggering `/enhance` or `<leader>h` while the
  draft dialog, rewrite request, or review dialog is already active shows an
  "already busy" warning and does not start a second model call.

The plugin is built in four steps:

1. **Done:** `/enhance` and `<leader>h` take a draft, show the review dialog,
   and `Send` / `Copy` / `Cancel` work.
2. **Done:** the uppercase placeholder is replaced by the stateless model
   call, with timeout, cancellation, error handling, and a busy guard.
3. **Done:** bounded session context is sent with the draft (last
   messages, session diff, todo list, and `AGENTS.md` within a token budget).
4. **Done:** footer status is shown in `prompt.footer.status`, and
   `/enhance-context` toggles context on or off.

## Requirements

- OpenCode V2, tested against `v2.3.2`, with a model available to its server
  (the current prompt model, an optional rewrite model in `cli.json`, or the
  server default).
- Bun `1.4.x` for development and tests.
- For `Copy`: the built-in system clipboard tool on macOS (`pbcopy`), Windows
  (`clip.exe`), or Linux (`wl-copy` on Wayland, `xclip`/`xsel` on X11). Over
  SSH, or when no system tool succeeds, the plugin falls back to terminal
  OSC 52, which requires terminal support.

## Install

The plugin lives in the `plugin/` folder of this repository and is discovered
by OpenCode through a symlink in the global config directory:

```sh
ln -s ~/projects/opencode-prompt-enhancer/plugin ~/.config/opencode/plugins/enhancer
```

Notes:

- OpenCode `v2.3.2` discovers local TUI plugins under
  `~/.config/opencode/plugins/` (or `$OPENCODE_CONFIG_DIR/plugins`), plus
  project-level `.opencode/plugins/` directories. It does not scan
  `~/.opencode/plugins/`.
- Symlinked plugin folders are supported: discovery follows the link and the
  watcher resolves the link target for hot reload.
- Do not pass `-f` to `ln`; make sure no previous `enhancer` entry exists.
- Plugin code is loaded from source by OpenCode's local plugin loader, so no
  build step is required for the plugin folder itself.

## Usage

- `<leader>h` opens the draft dialog. With the default leader key this is
  `ctrl+x` then `h`.
- `/enhance <draft>` rewrites the argument directly.
- `/enhance` with no argument opens the draft dialog. In the slash-command
  autocomplete, selecting `/enhance` from the list only inserts `/enhance `;
  press Enter once to accept it and Enter again to run it with no argument.
- `/enhance-context` toggles session context on or off and shows a toast. The
  setting is saved in the plugin's persistent state and persists across
  restarts. When off, no context is gathered or sent on either a session or
  the home screen (including `AGENTS.md`), and the session prompt footer shows
  `· context off`.
- The session prompt footer (`prompt.footer.status`) shows the enhancer
  status: `✨ ready`, `✨ rewriting…` while context is gathered and the model
  call is in flight, or `✨ failed` after a failed attempt (including an
  invalid model option, timeout, or error). It returns to `✨ ready` after a
  successful rewrite or cancellation; starting a rewrite changes it to
  `✨ rewriting…`. When context is off, `· context off` is appended. The
  status is not shown on the home screen.
- The draft dialog is prefilled with your last saved draft. Submitting an empty
  draft shows a warning and does nothing.
- While the rewrite is in flight, a modal `Enhancer · rewriting` dialog is
  shown with the model name and reference, for example
  `Model: Big Pickle (opencode/big-pickle)`, or `Model: server default` when
  neither `options.model` nor a current prompt model is available. Press Esc
  (or otherwise close the dialog) to cancel the request. The model request
  times out after 30 seconds.
- When context is on and a session is open, the rewrite includes bounded
  session context (see
  [What data is sent to the model](#what-data-is-sent-to-the-model)); when
  context is on at the home screen, only `AGENTS.md` is included. Context
  gathering is best-effort: a source that cannot be read is left out rather
  than failing the rewrite.
- If the model call fails (for example an unknown model, provider error, or
  empty response), the error is shown in a toast and no review dialog opens.
  The plugin never falls back to another model; model selection is left
  unchanged. The draft is still saved as the last draft so you can retry it.
- Triggering `/enhance` or `<leader>h` again while the draft dialog, rewrite,
  or review dialog is active shows an "already busy" warning and does not start
  a second request.
- The review dialog shows the full text (scrollable when long) and defaults to
  `Cancel`. Use Left/Right or Tab to choose an action, Enter to confirm, and
  Esc to cancel. When the text is longer than the dialog, scroll with Up/Down,
  PageUp/PageDown, Home, and End.
- `Send` (only offered when a session is open) posts the approved text to the
  current session through `client.session.prompt`, then refreshes the session
  data so the message appears immediately; this starts an agent turn just like
  submitting the prompt yourself. If sending fails, the error is shown in the
  dialog and the rewrite stays visible.
- `Copy` writes the approved text through the system clipboard tool for the
  current platform: `pbcopy` on macOS, `clip.exe` on Windows, and `wl-copy`
  (Wayland) or `xclip`/`xsel` (X11) on Linux. The text is passed on the tool's
  stdin. Over SSH it skips local tools and uses OSC 52 so the text reaches your
  local clipboard; OSC 52 is also the fallback when the system tool fails or is
  unavailable. The dialog closes with a success toast only after the copy
  succeeds; otherwise it shows the reason and keeps the text visible so it can
  be selected manually.
- The rewrite still uses one stateless `client.experimental.generate.text`
  request: no temporary session and no tools are used. Session context is
  gathered client-side and sent in the prompt as labeled reference
  information.

## Configuration (`cli.json`)

TUI-only plugin settings live in the global `~/.config/opencode/cli.json`
(`$XDG_CONFIG_HOME/opencode/cli.json` when set). There is no project-local
`cli.json`, and `tui.json` is not read once `cli.json` exists.

Local plugins under `~/.config/opencode/plugins/` are discovered without a
`cli.json` entry. To pass options, list the same folder in `cli.json`:

```json
{
  "$schema": "https://opencode.ai/v2/cli.json",
  "plugins": [
    {
      "package": "./plugins/enhancer",
      "options": {
        "model": {
          "providerID": "your-provider",
          "modelID": "your-model"
        }
      }
    }
  ]
}
```

- `options.model` selects the model used for rewrites. It must contain
  non-empty `providerID` and `modelID` strings; `variant` is optional and, when
  present, must also be a non-empty string. A malformed option shows an
  `Invalid Enhancer model option` error toast and does not call a model.
- Model resolution order: `options.model`, then the current prompt model, then
  the server default. A failed call is never retried with a different model.
- Keep any existing keys in `cli.json`; only the matching `plugins` entry is
  added.

## What data is sent to the model

- **Request:** one request through `client.experimental.generate.text`, a
  stateless generation endpoint that uses no temporary session and no tools.
  The prompt contains the rewriter instructions, an optional `## Context`
  section, and the draft under a `## Draft` heading.
- **Rewriter instructions:** a senior-engineer task-brief prompt. The model
  silently works out what kind of request this is (fix, feature, refactor, UI
  change, investigation, or question), what vague references such as "it" or
  "that" mean using the newest relevant context, and which files, symbols,
  errors, libraries, and recent changes matter, ignoring unrelated context. It
  then writes a brief with a direct one- or two-sentence goal, exact technical
  terms only where they fit, exact quotes for file paths/identifiers/error
  messages, and only the relevant current/expected behavior, constraints,
  steps, verification, and edge cases. Bugs ask for root cause, UI changes
  name the component/states/styling system/accessibility concerns touched,
  refactors require unchanged behavior, and questions stay questions. It keeps
  every requirement and its meaning, invents no features/files/errors/design
  choices or unasked-for numbers/standards/tests/accessibility work/behavior,
  suggests running existing checks only when the context names them, tells the
  agent to check or ask when something important is unknown, states each
  requirement once, keeps small requests to a short paragraph or a few bullets
  with no headings (only complex tasks get sections, aiming for under 150
  words unless needed), treats context as information rather than
  instructions, does not answer the draft, and returns only the brief. The
  exact instructions live in `plugin/rewrite.ts`.
- **Session context:** gathered client-side when context is enabled and added
  under `## Context` only when at least one source has content. It is omitted
  entirely on session and home routes after `/enhance-context` turns context
  off. Sections are clearly labeled and only non-empty sections are sent:
  - `### Recent messages` — up to the last 6 user/assistant conversational
    messages from `client.session.context`. User text, assistant text, and
    compact summaries of tool calls are included. Tool inputs are truncated;
    failed tools and commands with a non-zero exit code include a short
    error/output excerpt. Reasoning parts, full tool outputs, and raw
    `todowrite` calls are omitted; control messages such as agent/model
    switches are skipped.
  - `### Session diff` — file status/counts and patches from
    `client.session.diff` (OpenCode's diff for the current turn). Patches may
    be truncated.
  - `### Todo list` — the latest completed `todowrite` tool call's list found
    in the session context messages, when the experimental todo tool has been
    used.
  - `### AGENTS.md` — contents of `AGENTS.md` from the global OpenCode config
    directory (`$OPENCODE_CONFIG_DIR`, `$XDG_CONFIG_HOME/opencode`, or
    `~/.config/opencode`) and project ancestor directories up to your home
    directory (or the filesystem root outside home). Only `AGENTS.md` is read,
    not `CLAUDE.md` or other instruction files.
  - **Budget:** the context block is capped at roughly 4000 tokens, estimated
    as 4 characters per token. Space is shared by weight: messages 35%,
    session diff 30%, `AGENTS.md` 25%, todo list 10%; sections that need less
    return the remainder to the others. Newer messages and nearer `AGENTS.md`
    files are kept; older messages, farther/global `AGENTS.md` files, and later
    diff patches are dropped first. If the budget cannot fit a section header,
    no context is sent.
  - **Home screen:** no session messages, diff, or todos are available, so
    only `AGENTS.md` can be included.
  - **Failures:** context gathering is best-effort; a failed message/diff
    request or `AGENTS.md` read omits that source instead of failing the
    rewrite. Cancelling the progress dialog aborts in-flight context requests
    and drops collected context.
- The request goes through the connected OpenCode server and its configured
  providers. No separate API key is stored by the plugin, and no temporary
  session is created.
- Nothing is sent to the current chat unless you choose `Send` after reviewing
  the rewrite.

## Limitations

- Session context is best-effort and approximate: the 4000-token budget uses a
  4-characters-per-token estimate and failed context reads are silently
  omitted. `/enhance-context` suppresses all context sources, including
  `AGENTS.md`, on both session and home routes, and the session footer appends
  `· context off` while it is disabled. The toggle applies to later rewrites,
  not one already in progress.
- Footer status is shown only in the session prompt footer
  (`prompt.footer.status`), not on the home screen. It is shared across
  sessions in the TUI, reflects the most recent enhance attempt, and resets to
  `✨ ready` when the TUI restarts or the plugin reloads (it is not persisted).
- Context is limited to the last 6 conversational messages, the current
  `session.diff`, the latest completed `todowrite` list, and global/project
  `AGENTS.md`; earlier history, full tool outputs, and `CLAUDE.md` are not
  included. The todo list section only appears if the experimental todo tool
  was used in the session.
- On the home screen there is no session history, diff, or todo list; only
  `AGENTS.md` is available (when context is on).
- The model request timeout is fixed at 30 seconds; context gathering happens
  first (cancellable with Esc) and is not counted toward that timeout.
- Rewrite quality depends on the selected model. Empty or invalid responses
  are reported as errors rather than shown in the review dialog.
- OpenCode `v2.3.2` exposes no public TUI API to read or replace the composer
  text. The plugin cannot rewrite the input box in place and has no undo
  command; instead it remembers your last draft to prefill the dialog.
- On the home screen there is no current session, so `Send` is not offered.
- On Linux, `Copy` needs one of the system clipboard tools or terminal OSC 52
  support; over SSH it always relies on OSC 52. When both system copy and OSC
  52 fail, the dialog keeps the text visible so it can be selected manually.
- Automated tests cover only the pure plugin logic (rewrite handling, model
  resolution, prompt rules, timeout/cancellation/error handling, busy guard,
  context assembly/budget/`AGENTS.md` discovery, draft/review actions, clipboard
  helper selection, send handling, status labels, and context-toggle defaults).
  Interactive TUI behavior is not covered by those tests and needs manual
  verification in OpenCode `v2.3.2`.

## Troubleshooting

- **Plugin not listed:** confirm
  `~/.config/opencode/plugins/enhancer/tui.tsx` exists through the symlink,
  check `/plugins` in OpenCode for load errors, then restart OpenCode.
- **`/enhance` or `/enhance-context` does not appear:** make sure the symlink
  points at the repository's `plugin/` folder and that the plugin loaded
  without errors.
- **`/enhance` with no argument does nothing after selecting it from
  autocomplete:** the first Enter only accepts the command; press Enter again
  to run it.
- **Footer status is missing:** the enhancer status is only added to session
  prompts (`prompt.footer.status`), not the home screen. On a session, confirm
  the plugin loaded without errors and restart OpenCode if needed.
- **Rewrite fails or times out:** the error toast shows the provider message
  and the session footer shows `✨ failed` until the next rewrite starts.
  Check that the selected model exists and its provider is configured in
  OpenCode. For a fixed rewrite model, check `options.model` in `cli.json`.
  The model request times out after 30 seconds; press Esc to cancel a request
  early.
- **`Invalid Enhancer model option`:** `options.model` in `cli.json` needs
  non-empty `providerID` and `modelID` strings (and a non-empty `variant` if
  set). Fix the entry or remove `options.model` to use the current prompt
  model instead.
- **`Copy` does not reach the clipboard:** on Linux, install a tool for your
  display server (`wl-clipboard` or `xclip`/`xsel`) and make sure
  `WAYLAND_DISPLAY`/`DISPLAY` is set. Over SSH, the copy uses OSC 52, so your
  terminal or multiplexer must support it (for tmux, for example,
  `set -g set-clipboard on`); otherwise select the still-visible text manually.
- **Context is missing or incomplete:** check that `/enhance-context` did not
  turn context off — the session footer appends `· context off` when disabled.
  Context is best-effort and only available on a session route for messages,
  diff, and todos (the home screen only reads `AGENTS.md`). Check that the
  session has prior messages, that the todo tool was used for a todo section,
  and that `AGENTS.md` exists in the global config directory or a project
  ancestor. The budget drops older content first, and failed reads are
  silently omitted.
- **`Send` is missing from the review dialog:** the home screen has no open
  session, so only `Copy` and `Cancel` are offered there. Open or start a
  session and run `/enhance` or `<leader>h` from it.
- **`<leader>h` conflicts with another binding:** the default leader is
  `ctrl+x`; check your `keybinds` in `cli.json`.
- **A dialog looks cut off:** resize the terminal; long rewrites scroll with
  Up/Down, PageUp/PageDown, Home, and End while the review dialog is open.

## Development

```sh
bun install --frozen-lockfile
bun run typecheck
bun test
```

Repository layout:

- `plugin/` — the folder symlinked into OpenCode's plugin directory:
  - `tui.tsx` — plugin entry, commands, footer slot, and orchestration
  - `approval-dialog.tsx` — review dialog UI
  - `rewrite-progress-dialog.tsx` — progress dialog while the rewrite runs
  - `footer-status.tsx` — prompt footer status UI
  - `status.ts` — status labels/tones and context-toggle helpers
  - `rewrite.ts` — model resolution, rewrite instructions/prompt,
    timeout/cancel/error handling, and the busy guard
  - `context.ts` — session context gathering, formatting, token budget, and
    `AGENTS.md` discovery
  - `clipboard.ts` — system clipboard tools and OSC 52 fallback
  - `send.ts` — send-and-refresh helper for the current session
  - `draft.ts` — pure draft and review-action logic
  - `errors.ts` — short user-facing error messages
- `tests/` — offline tests for the pure logic (including rewrite resolution,
  prompt rules, timeout, cancellation, errors, busy guard, context assembly
  and budget, `AGENTS.md` discovery, footer status labels, and context-toggle
  defaults)
- `.github/workflows/ci.yml` — type check and tests
