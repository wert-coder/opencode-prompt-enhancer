# OpenCode Prompt Enhancer

An OpenCode V2 TUI plugin that rewrites a rough prompt with optional session
context, shows the full rewrite for approval, and never sends it without an
explicit confirmation.

> **Status: early development.** The repository is being built in steps. This
> initial commit is the documentation scaffold; no runnable plugin is on `main`
> yet. See [CHANGELOG.md](CHANGELOG.md) for what has landed.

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

- **Rewrite a rough prompt.** Open a draft dialog with `<leader>h` or
  `/enhance`, or pass the draft directly as `/enhance <draft>`.
- **Review before anything happens.** The full rewritten text is shown in a
  scrollable dialog with `Send`, `Copy`, and `Cancel`. `Cancel` is selected by
  default so a stray Enter cannot send. On the home screen only `Copy` and
  `Cancel` are offered.
- **No composer hacking.** OpenCode 2.3.2 has no public TUI API to read or
  replace the composer text. The plugin uses its own dialog, then either copies
  the approved text to the clipboard or sends it to the current session through
  the normal client API.
- **Stateless model call.** Rewriting uses one stateless model request with no
  temporary session and no tools.

The plugin is built in four steps:

1. `/enhance` and `<leader>h` take a draft, show it in capitals, and
   `Send` / `Copy` / `Cancel` work.
2. The capitals placeholder is replaced by the model call, with timeout and
   error handling.
3. Session context is added (last messages, session diff, todo list, and
   `AGENTS.md` within a token budget).
4. Status text and the context toggle are added to `prompt.footer.status`.

## Requirements

- OpenCode V2, tested against `v2.3.2`.
- Bun `1.4.x` for development and tests.
- A terminal that supports OSC 52 if you want the `Copy` action to reach the
  system clipboard.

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
- `/enhance` with no argument opens the draft dialog.
- The draft dialog is prefilled with your last draft.
- The review dialog shows the full text (scrollable when long) and defaults to
  `Cancel`. Use Left/Right or Tab to choose an action, Enter to confirm, and
  Esc to cancel.
- `Send` posts the approved text to the current session through
  `client.session.prompt`; this starts an agent turn just like submitting the
  prompt yourself. It is not available on the home screen.
- `Copy` writes the approved text to the terminal clipboard with OSC 52. If the
  terminal does not support it, the dialog says so and keeps the text visible.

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

- `options.model` is planned for step 2. When unset, the rewrite uses the
  current prompt model, then the server default.
- Keep any existing keys in `cli.json`; only the matching `plugins` entry is
  added.

## What data is sent to the model

- **Step 1 (current):** no model call is made. The review dialog shows a local
  uppercase placeholder.
- **From step 2 onward:** the plugin sends one request through
  `client.experimental.generate.text`, a stateless generation endpoint that
  uses no session history and no tools. The request contains the rewriter
  instructions followed by clearly labeled sections for the collected context
  and the draft.
- The context is bounded: the last 6 session messages, the session diff, the
  todo list, and `AGENTS.md` trimmed to roughly 4000 tokens (oldest content
  dropped first).
- The request goes through the connected OpenCode server and its configured
  providers. No separate API key is stored by the plugin, and no temporary
  session is created.
- Nothing is sent to the current chat unless you choose `Send` after reviewing
  the rewrite.

## Limitations

- OpenCode `v2.3.2` exposes no public TUI API to read or replace the composer
  text. The plugin cannot rewrite the input box in place and has no undo
  command; instead it remembers your last draft to prefill the dialog.
- On the home screen there is no current session, so `Send` is not offered.
- Clipboard copying depends on terminal OSC 52 support. When unsupported the
  dialog keeps the text visible so it can be selected manually.
- Only pure logic is covered by automated tests. Interactive TUI behavior is
  verified manually against OpenCode `v2.3.2`.

## Troubleshooting

- **Plugin not listed:** confirm
  `~/.config/opencode/plugins/enhancer/tui.tsx` exists through the symlink,
  check `/plugins` in OpenCode for load errors, then restart OpenCode.
- **`/enhance` does not appear:** make sure the symlink points at the
  repository's `plugin/` folder and that the plugin loaded without errors.
- **`Copy` does not reach the clipboard:** your terminal or multiplexer may not
  support OSC 52. Enable clipboard integration in the terminal (for tmux, for
  example, `set -g set-clipboard on`), or select the still-visible text
  manually.
- **`<leader>h` conflicts with another binding:** the default leader is
  `ctrl+x`; check your `keybinds` in `cli.json`.
- **A dialog looks cut off:** resize the terminal; long rewrites scroll with
  Up/Down and PageUp/PageDown while the review dialog is open.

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
  - `draft.ts` — pure draft and review-action logic
- `tests/` — offline tests for the pure logic
- `.github/workflows/ci.yml` — type check and tests
