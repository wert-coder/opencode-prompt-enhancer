# OpenCode Prompt Enhancer

An OpenCode V2 TUI plugin that rewrites a rough prompt with optional session
context, shows the full rewrite for approval, and never sends it without an
explicit confirmation.

> **Status: step 1 of 4 (capitals spike).** The plugin currently uses a local
> uppercase placeholder instead of a model call. The review flow, approval
> actions, and draft handling are implemented and tested. The model rewrite,
> session context, `cli.json` model option, and footer status are planned for
> later steps. See [CHANGELOG.md](CHANGELOG.md) for what has landed.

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
- **Stateless model call (planned, step 2).** Rewriting will use one stateless
  model request with no temporary session and no tools.

The plugin is built in four steps:

1. **Current:** `/enhance` and `<leader>h` take a draft, show it in capitals,
   and `Send` / `Copy` / `Cancel` work.
2. The capitals placeholder is replaced by the model call, with timeout and
   error handling.
3. Session context is added (last messages, session diff, todo list, and
   `AGENTS.md` within a token budget).
4. Status text and the context toggle are added to `prompt.footer.status`.

## Requirements

- OpenCode V2, tested against `v2.3.2`.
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
- In step 1 the "rewrite" is just the draft converted to uppercase. No model is
  called and no network request is made.

## Configuration (`cli.json`)

This section describes the planned configuration; **nothing reads `cli.json`
in step 1**, and you do not need to create it yet.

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

- `options.model` is planned for step 2. When unset, the rewrite will use the
  current prompt model, then the server default.
- Keep any existing keys in `cli.json`; only the matching `plugins` entry is
  added.

## What data is sent to the model

- **Step 1 (current):** no model call is made and no draft, prompt, or session
  data leaves your machine. The review dialog shows a local uppercase
  placeholder.
- **From step 2 onward (planned):** the plugin will send one request through
  `client.experimental.generate.text`, a stateless generation endpoint that
  uses no session history and no tools. The request will contain the rewriter
  instructions followed by clearly labeled sections for the collected context
  and the draft.
- The context will be bounded: the last 6 session messages, the session diff,
  the todo list, and `AGENTS.md` trimmed to roughly 4000 tokens (oldest content
  dropped first).
- The request will go through the connected OpenCode server and its configured
  providers. No separate API key is stored by the plugin, and no temporary
  session is created.
- Nothing is sent to the current chat unless you choose `Send` after reviewing
  the rewrite.

## Limitations

- The current rewrite is an uppercase placeholder; real rewriting arrives in
  step 2.
- OpenCode `v2.3.2` exposes no public TUI API to read or replace the composer
  text. The plugin cannot rewrite the input box in place and has no undo
  command; instead it remembers your last draft to prefill the dialog.
- On the home screen there is no current session, so `Send` is not offered.
- On Linux, `Copy` needs one of the system clipboard tools or terminal OSC 52
  support; over SSH it always relies on OSC 52. When both system copy and OSC
  52 fail, the dialog keeps the text visible so it can be selected manually.
- Only plugin logic (including clipboard helper selection and send handling) is
  covered by automated tests. Interactive TUI behavior is verified manually
  against OpenCode `v2.3.2`.

## Troubleshooting

- **Plugin not listed:** confirm
  `~/.config/opencode/plugins/enhancer/tui.tsx` exists through the symlink,
  check `/plugins` in OpenCode for load errors, then restart OpenCode.
- **`/enhance` does not appear:** make sure the symlink points at the
  repository's `plugin/` folder and that the plugin loaded without errors.
- **`/enhance` with no argument does nothing after selecting it from
  autocomplete:** the first Enter only accepts the command; press Enter again
  to run it.
- **`Copy` does not reach the clipboard:** on Linux, install a tool for your
  display server (`wl-clipboard` or `xclip`/`xsel`) and make sure
  `WAYLAND_DISPLAY`/`DISPLAY` is set. Over SSH, the copy uses OSC 52, so your
  terminal or multiplexer must support it (for tmux, for example,
  `set -g set-clipboard on`); otherwise select the still-visible text manually.
- **`Send` is missing from the review dialog:** the home screen has no open
  session, so only `Copy` and `Cancel` are offered there. Open or start a
  session and run `/enhance` or `<leader>h` from it.
- **`<leader>h` conflicts with another binding:** the default leader is
  `ctrl+x`; check your `keybinds` in `cli.json` once the plugin reads it in
  step 2.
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
  - `clipboard.ts` — system clipboard tools and OSC 52 fallback
  - `send.ts` — send-and-refresh helper for the current session
  - `draft.ts` — pure draft and review-action logic
  - `errors.ts` — short user-facing error messages
- `tests/` — offline tests for the pure logic
- `.github/workflows/ci.yml` — type check and tests
