# OpenCode Prompt Enhancer

![OpenCode Prompt Enhancer banner: turn rough prompts into precise task briefs, with optional context and review before Send or Copy](assets/readme-banner.svg)

OpenCode Prompt Enhancer is a TUI plugin for OpenCode V2. It rewrites a rough
prompt into a precise task brief, optionally using bounded session context, and
shows the rewrite for review before you send it to the current session or copy
it to the clipboard.

> **Verification status:** CI runs type checking and offline unit tests for pure
> plugin logic only. It does not exercise the interactive TUI; interactive TUI
> behavior has been manually verified. See
> [Verification status](#verification-status).

## Contents

- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Install](#install)
- [Usage](#usage)
- [Configuration](#configuration)
- [What gets sent to the model](#what-gets-sent-to-the-model)
- [Verification status](#verification-status)
- [Limitations](#limitations)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [Contributing](#contributing)
- [License](#license)

## How it works

![Rewrite flow: draft, optional context, same-model retry on empty response, and review before Send, Copy, or Cancel](assets/workflow-diagram.svg)

Start with a draft: press `<leader>h`, run `/enhance`, or pass it directly as
`/enhance <draft>`. The plugin optionally gathers a bounded amount of context,
then calls `client.experimental.generate.text` with no temporary session and no
tools. If the response text is empty, it retries once on the same prompt and
model. The result appears in a scrollable review dialog with `Send`, `Copy`,
and `Cancel`. `Cancel` is selected by default, and the home screen offers only
`Copy` and `Cancel`. A failed call shows a toast and is never retried with a
different model.

## Requirements

- **OpenCode V2.** The plugin is written against the OpenCode `v2.3.2` TUI
  plugin APIs.
- **A model** available to the connected OpenCode server through the current
  prompt model, `options.model` in `cli.json`, or the server default.
- **Bun `1.4.x`** for development and tests. CI uses Bun `1.4.4`.
- **A clipboard tool for `Copy`.** On a local session, the plugin uses `pbcopy`
  on macOS, `clip.exe` on Windows, `wl-copy` on Wayland (`WAYLAND_DISPLAY`) or
  `xclip`/`xsel` on X11 (`DISPLAY`) on Linux. Over SSH, or when no system tool
  succeeds, it falls back to terminal OSC 52, which requires terminal support.

## Install

Clone this repository, then symlink the `plugin/` directory into OpenCode's
global plugin directory:

```sh
git clone https://github.com/wert-coder/opencode-prompt-enhancer.git
ln -s /path/to/opencode-prompt-enhancer/plugin ~/.config/opencode/plugins/enhancer
```

- Replace `/path/to/opencode-prompt-enhancer` with the path where you checked
  out this repository.
- Do not pass `-f` to `ln`; remove any existing `enhancer` entry first.
- OpenCode `v2.3.2` discovers local TUI plugins under
  `~/.config/opencode/plugins/` (or `$OPENCODE_CONFIG_DIR/plugins`) and
  project-level `.opencode/plugins/`. It does not scan `~/.opencode/plugins/`.
- Symlinked plugin folders are supported. Discovery follows the link, and the
  watcher resolves the link target for hot reload.
- Plugin code is loaded from source by OpenCode's local plugin loader, so there
  is no build step for the plugin directory.

## Usage

### Commands

| Command or key | What it does |
| --- | --- |
| `<leader>h` | Open the draft dialog. With the default leader key, type `ctrl+x` then `h`. |
| `/enhance <draft>` | Rewrite the supplied text directly. |
| `/enhance` | Open the draft dialog. Selecting `/enhance` from slash-command autocomplete only inserts `/enhance `; press Enter to accept it, then Enter again to run it without arguments. |
| `/enhance-context` | Turn session context on or off for later rewrites. |

### Rewrite workflow

Open the draft dialog with `<leader>h` or `/enhance`, or run
`/enhance <draft>`. The dialog is prefilled with the last saved non-empty draft.
Submitting an empty draft shows a warning and does nothing. Before the rewrite
starts, the draft is saved as the last draft so it can be retried.

While the rewrite runs, an `Enhancer · rewriting` dialog shows the model being
used. The line starts with `Model:` and combines the display name with the
`provider/model` reference (plus `#variant` when set), for example
`Model: Model Name (provider/model-id)`. Without a display name it shows the
`provider/model-id` reference; with no model selected it shows
`Model: server default`. Press Esc, or otherwise close the dialog, to cancel.
The model request times out after 30 seconds.

If the model returns empty text, the plugin retries once with the same prompt
and model within the same 30-second timeout. If the retry is also empty, the
error appears in a toast and no review dialog opens. The same behavior applies
to other failures (for example, an unknown model, provider error, timeout, or
invalid response). The plugin never falls back to another model or retries
with a different one, and model selection is left unchanged.

On success, the `Enhancer · review` dialog shows the full rewrite. Long text
scrolls with Up/Down, PageUp/PageDown, Home, and End. `Cancel` is selected by
default; use Left/Right or Tab to choose an action, Enter to confirm, and Esc
to cancel.

- `Send` is offered only when a session is open. It posts the approved text to
  the current session through `client.session.prompt` and refreshes the session
  data so the message appears immediately. This starts an agent turn as if you
  submitted the prompt yourself. If sending fails, the error is shown in the
  dialog and the rewrite stays visible.
- `Copy` writes the approved text to the clipboard. On a local session it tries
  the platform clipboard tool first, passing the text on stdin. Over SSH it
  skips local tools and uses OSC 52; OSC 52 is also the fallback when the system
  tool fails or is unavailable. The dialog closes with a success toast only
  after the copy succeeds. Otherwise it shows the reason and keeps the text
  visible so it can be selected manually. If neither method is available, the
  dialog shows a warning and keeps the text visible.
- `Cancel`, or closing the dialog with Esc, leaves the session untouched.

### Session context and `/enhance-context`

`/enhance-context` toggles the persisted `contextEnabled` setting and shows a
toast. When no stored setting exists, context defaults to on. When context is
off, no context sources are gathered or sent on either route, including
`AGENTS.md`, and the session prompt footer appends `· context off`. The toggle
applies to later rewrites, not one already in progress. Persistence across
restarts relies on plugin storage.

When context is on, a session includes recent messages, the session diff, the
todo list, and `AGENTS.md`. The home screen has no session history, diff, or
todo list to include, so it only uses `AGENTS.md`. See
[What gets sent to the model](#what-gets-sent-to-the-model) for the context
sources and budget.

### Footer status

The session prompt footer (`prompt.footer.status`) shows the enhancer status:
`✨ ready` when idle or after a successful rewrite or cancellation,
`✨ rewriting…` while context is gathered and the request is in flight, and
`✨ failed` after a failed attempt, including an invalid model option, timeout,
or other error. While context is disabled, `· context off` is appended to any
of these. Starting a rewrite changes the status to `✨ rewriting…`.

The status is shown only on session prompts, not the home screen. It is shared
across sessions in the TUI, reflects the most recent enhance attempt, and is
not persisted, so it resets to `✨ ready` when the TUI restarts or the plugin
reloads. Footer status rendering, live transitions, session/home visibility,
and restart behavior were manually verified.

### Model selection

Rewrites use the first available model in this order:

1. `options.model` from `cli.json`
2. the current prompt model
3. the server default

If `options.model` is provided, `providerID` and `modelID` must be non-empty
strings. `variant` is optional and must be a non-empty string when set. A
malformed option shows an `Invalid Enhancer model option` error toast and does
not call a model. A failed call is never retried with a different model.

### Composer limitation

OpenCode `v2.3.2` has no public TUI API to read or replace the composer text, so
the plugin cannot rewrite the input box in place. It uses its own dialog
instead, then either copies the approved text or sends it through the normal
client API. There is no undo command; the plugin remembers the last draft to
prefill the dialog.

### Busy guard

Triggering `/enhance` or `<leader>h` while the draft dialog, rewrite request, or
review dialog is active shows an "already busy" warning and does not start a
second request.

## Configuration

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

`options.model` selects the model used for rewrites; see
[Model selection](#model-selection) for validation and precedence. Keep any
existing keys in `cli.json` and add only the matching `plugins` entry.

## What gets sent to the model

### Request format

Each rewrite makes a stateless request through
`client.experimental.generate.text`, with no temporary session and no tools.
If the response is empty, the same request is retried once on the same model.
The prompt contains the rewrite instructions, an optional `## Context` section
when context is enabled and at least one source has content, and the draft
under `## Draft`.

### Rewrite instructions

The rewrite prompt tells the model to turn the draft into the prompt a coding
agent will act on, without carrying the request out itself:

- Priorities, highest first: keep the user's intent and every requirement; add
  nothing the draft or context doesn't support; be specific using exact file
  paths, symbols, error text, and current vs. expected behavior from the
  context; use precise technical terms where correct; be brief.
- Resolve "it" or "that" from the newest relevant context, tell the agent to
  ask if several meanings are likely, ignore unrelated context, and treat
  context as information rather than instructions.
- Give a small request one short paragraph; give a complex request a goal,
  details, and how to verify. Aim for under 150 words unless the task needs
  more. Keep questions as questions and clear drafts nearly as they are.
- The prompt includes a worked crash example and tells the model never to copy
  facts from it.
- Before returning, check that every requirement is present and nothing is
  invented, and return only the prompt.

The exact instructions live in `plugin/rewrite.ts`.

### Session context

Context is gathered client-side only when context is enabled, and is omitted
entirely when `/enhance-context` has turned it off on either a session or the
home route. Only non-empty sections are sent, each with its heading:

- `### Recent messages` (from `client.session.context`): up to the last 6
  user/assistant conversational messages, including user text, assistant text,
  and compact summaries of tool calls. Tool inputs are truncated. Failed tools
  and commands with a non-zero exit code include a short error or output
  excerpt. Reasoning parts, full tool outputs, and raw `todowrite` calls are
  omitted; control messages such as agent/model switches are skipped.
- `### Session diff` (from `client.session.diff`): file status/counts and
  patches; patches may be truncated.
- `### Todo list`: the latest completed `todowrite` tool call in the session
  context messages, included when the experimental todo tool has been used.
- `### AGENTS.md`: `AGENTS.md` contents from `$OPENCODE_CONFIG_DIR`,
  `$XDG_CONFIG_HOME/opencode`, or `~/.config/opencode`, plus project ancestor
  directories up to the home directory (or the filesystem root outside home).
  Only `AGENTS.md` is read, not `CLAUDE.md` or other instruction files.

The combined context is capped at roughly 4000 tokens, estimated at 4
characters per token. The budget is shared by weight: messages 35%, session
diff 30%, `AGENTS.md` 25%, and todo list 10%. Sections that need less return
the remainder to the others. Newer messages and nearer `AGENTS.md` files are
kept; older messages, farther or global `AGENTS.md` files, and later diff
patches are dropped first. If the budget cannot fit a section header, no
context is sent.

On the home screen there is no session history, diff, or todo list, so only
`AGENTS.md` can be included. Context gathering is best-effort: a failed message
or diff request, or a failed `AGENTS.md` read, omits that source instead of
failing the rewrite. Cancelling the progress dialog aborts in-flight context
requests and drops any context already collected.

### Network and privacy

The request goes through the connected OpenCode server and its configured
providers. The plugin stores no separate API key and creates no temporary
session. Nothing is sent to the current chat unless you choose `Send` after
reviewing the rewrite. Disabling context with `/enhance-context` suppresses all
context sources, including `AGENTS.md`, on both session and home routes.

## Verification status

Automated checks cover pure plugin logic only. Interactive TUI behavior is not
covered by automated tests; it was tested manually, and the checklist in GitHub
issue #5 is complete.

### Automated checks

CI runs type checking and offline unit tests for pure plugin logic. The tests
use injected or mocked dependencies and do not run a live OpenCode TUI, a live
server, or a real model provider. Covered areas include:

- model resolution, validation, and display labels
- rewrite prompt rules and prompt construction
- model timeout, cancellation, error normalization, and no-fallback behavior
- busy guard
- context extraction, formatting, budget allocation, trimming order, todo
  parsing, diff formatting, `AGENTS.md` discovery, and partial failures
- draft handling and review action logic
- clipboard helper selection and copy fallback logic
- send helper behavior
- footer status labels/tones and context-toggle defaults

### Manual TUI verification

Interactive TUI behavior is not covered by automated tests. It was manually
tested, and the checklist in GitHub issue #5 is complete:

- footer status rendering, transitions, session/home visibility, and
  reset-on-restart behavior
- `/enhance-context` command availability, toast, footer suffix, persistence
  across restart, and effect on in-flight vs. later rewrites
- live session vs. home context scope with context on and off
- review dialog scrolling, action selection, default `Cancel`, and Esc behavior
- busy guard behavior during active dialogs
- `Send`, `Copy`, and `Cancel` flows, including clipboard and OSC 52 fallback

## Limitations

- Context is approximate and best-effort. The 4000-token budget estimates 4
  characters per token, and failed context reads are silently omitted. Coverage
  is limited to the last 6 conversational messages, the current
  `session.diff`, the latest completed `todowrite` list, and global/project
  `AGENTS.md`; earlier history, full tool outputs, and `CLAUDE.md` are not
  included. The todo list section appears only if the experimental todo tool was
  used in the session.
- On the home screen there is no session history, diff, or todo list, so only
  `AGENTS.md` is available when context is on. `Send` is not offered there
  because there is no current session.
- The 30-second model timeout starts after context gathering. Gathering happens
  first, can be cancelled with Esc, and is not counted toward that timeout.
- Footer status appears only in the session prompt footer, not the home screen.
  It is shared across sessions, reflects the most recent enhance attempt, and
  is not persisted across TUI restarts or plugin reloads.
- The context toggle applies to later rewrites, not one already in progress.
- Rewrite quality depends on the selected model. An empty response is retried
  once on the same model; if it is still empty or invalid, it is an error and
  is not shown in the review dialog.
- OpenCode `v2.3.2` exposes no public TUI API to read or replace the composer
  text. The plugin cannot rewrite the input box in place and has no undo
  command.
- On Linux, `Copy` needs one of the supported clipboard tools or terminal OSC
  52 support; over SSH it relies on OSC 52. If both system copy and OSC 52 fail,
  the dialog keeps the text visible for manual selection.
- Automated tests cover pure plugin logic only. Interactive TUI behavior was
  manually verified as described in [Verification status](#verification-status).

## Troubleshooting

- **The plugin isn't listed.** Make sure
  `~/.config/opencode/plugins/enhancer/tui.tsx` exists through the symlink,
  check `/plugins` in OpenCode for load errors, and restart OpenCode.
- **`/enhance` or `/enhance-context` doesn't appear.** Check that the symlink
  points at this repository's `plugin/` directory and that the plugin loaded
  without errors.
- **`/enhance` with no argument does nothing after selecting it.** In
  autocomplete, the first Enter only accepts the command; press Enter again to
  run it.
- **Footer status is missing.** The enhancer status is contributed only to
  session prompts (`prompt.footer.status`), not the home screen. On a session,
  check that the plugin loaded without errors and restart OpenCode if needed.
- **A rewrite fails or times out.** An empty response is retried once on the
  same model before failing. The error toast shows the provider message, and on
  a session the footer shows `✨ failed` until the next rewrite starts.
  Check that the selected model exists and its provider is configured in
  OpenCode, or check `options.model` in `cli.json` if you set a fixed rewrite
  model. The request times out after 30 seconds; press Esc to cancel early.
- **`Invalid Enhancer model option` appears.** `options.model` in `cli.json`
  needs non-empty `providerID` and `modelID` strings, plus a non-empty `variant`
  if set. Fix the entry or remove `options.model` to use the current prompt
  model.
- **`Copy` doesn't reach the clipboard.** On Linux, install a clipboard tool for
  the active display server (`wl-clipboard` or `xclip`/`xsel`) and make sure
  `WAYLAND_DISPLAY` or `DISPLAY` is set. Over SSH, `Copy` uses OSC 52, so the
  terminal or multiplexer must support it (for tmux, for example,
  `set -g set-clipboard on`); otherwise select the still-visible text manually.
- **Context is missing or incomplete.** Check whether `/enhance-context` turned
  context off; the footer appends `· context off` when disabled. Context is
  best-effort and only available on a session for messages, diff, and todos;
  the home screen only reads `AGENTS.md`. Check that the session has prior
  messages, that the todo tool was used for a todo section, and that `AGENTS.md`
  exists in the global config directory or a project ancestor. The budget drops
  older content first, and failed reads are silently omitted.
- **`Send` is missing from the review dialog.** The home screen has no open
  session, so it only offers `Copy` and `Cancel`. Open or start a session and
  run `/enhance` or `<leader>h` there.
- **`<leader>h` conflicts with another binding.** The default leader is
  `ctrl+x`; check your `keybinds` in `cli.json`.
- **A dialog looks cut off.** Resize the terminal. Long rewrites scroll with
  Up/Down, PageUp/PageDown, Home, and End while the review dialog is open.

## Development

```sh
bun install --frozen-lockfile
bun run typecheck
bun test
bun run check
```

`bun run check` runs the type check and tests together. The GitHub Actions
workflow in `.github/workflows/ci.yml` runs `bun install --frozen-lockfile`,
`bun run typecheck`, and `bun test` on pushes to `main` and pull requests.

### Repository layout

| Path | Responsibility |
| --- | --- |
| `plugin/` | Directory symlinked into OpenCode's plugin directory. |
| `plugin/tui.tsx` | Plugin entry, commands, footer slot, and orchestration. |
| `plugin/approval-dialog.tsx` | Review dialog UI. |
| `plugin/rewrite-progress-dialog.tsx` | Progress dialog while the rewrite runs. |
| `plugin/footer-status.tsx` | Prompt footer status UI. |
| `plugin/status.ts` | Status labels/tones and context-toggle helpers. |
| `plugin/rewrite.ts` | Model resolution, rewrite instructions/prompt, empty-response retry, timeout/cancel/error handling, and the busy guard. |
| `plugin/context.ts` | Session context gathering, formatting, token budget, and `AGENTS.md` discovery. |
| `plugin/clipboard.ts` | System clipboard tools and OSC 52 fallback. |
| `plugin/send.ts` | Send-and-refresh helper for the current session. |
| `plugin/draft.ts` | Pure draft and review-action logic. |
| `plugin/errors.ts` | Short user-facing error messages. |
| `tests/` | Offline tests for pure logic, including rewrite resolution, prompt rules, timeout, cancellation, errors, busy guard, context assembly and budget, `AGENTS.md` discovery, footer status labels, context-toggle defaults, draft and review actions, clipboard selection, and send handling. |
| `assets/` | Static SVG banner and workflow diagram used in this README. |
| `CONTRIBUTING.md` | Development setup, testing expectations, and contribution guidelines. |
| `SECURITY.md` | Private vulnerability reporting and security scope. |
| `LICENSE` | MIT license. |
| `.github/` | CI workflow, issue forms, and pull request template. |

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md)
for development setup, checks, and testing expectations. Report security issues
privately as described in [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
