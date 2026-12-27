# OpenCode Prompt Enhancer

An OpenCode V2 TUI plugin that rewrites a rough prompt with optional session
context, shows the full rewrite for approval, and never sends it without an
explicit confirmation.

> **Status: step 2 of 4 (model rewrite).** Rewriting uses one stateless model
> request with a timeout and cancellation. The review flow, approval actions,
> and draft handling are implemented and tested. Session context (step 3) and
> the footer status / context toggle (step 4) are planned. See
> [CHANGELOG.md](CHANGELOG.md) for what has landed.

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
- **Review before anything happens.** The full rewritten text is shown in a
  scrollable dialog with `Send`, `Copy`, and `Cancel`. `Cancel` is selected by
  default so a stray Enter cannot send. On the home screen only `Copy` and
  `Cancel` are offered.
- **No composer hacking.** OpenCode 2.3.2 has no public TUI API to read or
  replace the composer text. The plugin uses its own dialog, then either copies
  the approved text to the clipboard or sends it to the current session through
  the normal client API.
- **Stateless model call.** The draft is rewritten with one request through
  `client.experimental.generate.text`: no temporary session, no tools, and no
  session history yet. A modal progress dialog shows the exact model being
  used while waiting; Esc cancels the request. Requests time out after 30
  seconds, and failures appear as a visible error toast.
- **Strict rewrite rules.** The rewriter must preserve every requirement and
  its exact meaning, add nothing, and leave an already clear draft nearly
  unchanged. If the selected model fails, the error is shown and no other
  model is tried.
- **One request at a time.** Triggering `/enhance` or `<leader>h` while the
  draft dialog, rewrite request, or review dialog is already active shows an
  "already busy" warning and does not start a second model call.

The plugin is built in four steps:

1. **Done:** `/enhance` and `<leader>h` take a draft, show the review dialog,
   and `Send` / `Copy` / `Cancel` work.
2. **Current:** the uppercase placeholder is replaced by the stateless model
   call, with timeout, cancellation, error handling, and a busy guard.
3. Session context is added (last messages, session diff, todo list, and
   `AGENTS.md` within a token budget).
4. Status text and the context toggle are added to `prompt.footer.status`.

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
- The draft dialog is prefilled with your last saved draft. Submitting an empty
  draft shows a warning and does nothing.
- While the rewrite is in flight, a modal `Enhancer · rewriting` dialog is
  shown with the model name and reference, for example
  `Model: Big Pickle (opencode/big-pickle)`, or `Model: server default` when
  neither `options.model` nor a current prompt model is available. Press Esc
  (or otherwise close the dialog) to cancel the request. Requests time out
  after 30 seconds.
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
- The rewrite uses one stateless `client.experimental.generate.text` request:
  no session history, tools, or temporary session are used in step 2 (session
  context is planned for step 3).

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

- **Step 2 (current):** the plugin sends one request through
  `client.experimental.generate.text`, a stateless generation endpoint that
  uses no session history and no tools. The request contains rewriter
  instructions followed by the draft under a `## Draft` heading. The
  instructions require preserving every requirement and its exact meaning,
  adding nothing, leaving an already clear draft nearly unchanged, and
  returning only the rewritten prompt as plain text.
- **Step 3 (planned):** session context will be added as clearly labeled
  sections, bounded to the last 6 session messages, the session diff, the todo
  list, and `AGENTS.md` trimmed to roughly 4000 tokens (oldest content dropped
  first).
- The request goes through the connected OpenCode server and its configured
  providers. No separate API key is stored by the plugin, and no temporary
  session is created.
- Nothing is sent to the current chat unless you choose `Send` after reviewing
  the rewrite.

## Limitations

- Step 2 is stateless: the rewrite does not see session history, session diff,
  todos, or `AGENTS.md` yet (planned for step 3).
- The rewrite timeout is fixed at 30 seconds.
- Rewrite quality depends on the selected model. Empty or invalid responses
  are reported as errors rather than shown in the review dialog.
- OpenCode `v2.3.2` exposes no public TUI API to read or replace the composer
  text. The plugin cannot rewrite the input box in place and has no undo
  command; instead it remembers your last draft to prefill the dialog.
- On the home screen there is no current session, so `Send` is not offered.
- On Linux, `Copy` needs one of the system clipboard tools or terminal OSC 52
  support; over SSH it always relies on OSC 52. When both system copy and OSC
  52 fail, the dialog keeps the text visible so it can be selected manually.
- Only plugin logic (including rewrite handling, clipboard helper selection,
  and send handling) is covered by automated tests. Interactive TUI behavior
  is verified manually against OpenCode `v2.3.2`.

## Troubleshooting

- **Plugin not listed:** confirm
  `~/.config/opencode/plugins/enhancer/tui.tsx` exists through the symlink,
  check `/plugins` in OpenCode for load errors, then restart OpenCode.
- **`/enhance` does not appear:** make sure the symlink points at the
  repository's `plugin/` folder and that the plugin loaded without errors.
- **`/enhance` with no argument does nothing after selecting it from
  autocomplete:** the first Enter only accepts the command; press Enter again
  to run it.
- **Rewrite fails or times out:** the error toast shows the provider message.
  Check that the selected model exists and its provider is configured in
  OpenCode. For a fixed rewrite model, check `options.model` in `cli.json`.
  Requests time out after 30 seconds; press Esc to cancel a request early.
- **`Invalid Enhancer model option`:** `options.model` in `cli.json` needs
  non-empty `providerID` and `modelID` strings (and a non-empty `variant` if
  set). Fix the entry or remove `options.model` to use the current prompt
  model instead.
- **`Copy` does not reach the clipboard:** on Linux, install a tool for your
  display server (`wl-clipboard` or `xclip`/`xsel`) and make sure
  `WAYLAND_DISPLAY`/`DISPLAY` is set. Over SSH, the copy uses OSC 52, so your
  terminal or multiplexer must support it (for tmux, for example,
  `set -g set-clipboard on`); otherwise select the still-visible text manually.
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
  - `tui.tsx` — plugin entry, commands, and orchestration
  - `approval-dialog.tsx` — review dialog UI
  - `rewrite-progress-dialog.tsx` — progress dialog while the rewrite runs
  - `rewrite.ts` — model resolution, rewrite prompt, timeout/cancel/error
    handling, and the busy guard
  - `clipboard.ts` — system clipboard tools and OSC 52 fallback
  - `send.ts` — send-and-refresh helper for the current session
  - `draft.ts` — pure draft and review-action logic
  - `errors.ts` — short user-facing error messages
- `tests/` — offline tests for the pure logic (including rewrite resolution,
  timeout, cancellation, errors, and the busy guard)
- `.github/workflows/ci.yml` — type check and tests
