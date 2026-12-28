# Changelog

All notable changes to this project are documented in this file.

## Unreleased

### Fixed

- Retry once with the same prompt and model when the model returns empty text,
  sharing the existing 30-second timeout and cancellation. Provider errors,
  timeouts, cancellations, and invalid responses are not retried.

### Changed

- Replaced the rewrite instructions with a shorter, priority-ordered prompt
  focused on preserving intent, avoiding invented details, and keeping clear
  drafts and questions close to the original.

## 0.1.0 - 2026-12-28

Initial public release.

### Added

- TUI plugin for OpenCode v2.3.2 with `/enhance <draft>`, `/enhance`, and
  `<leader>h` entry points.
- One stateless rewrite request through `client.experimental.generate.text`,
  with no temporary session and no tools.
- Model selection precedence: `options.model` in `cli.json`, then the current
  prompt model, then the server default. Malformed options and model/provider
  failures are reported without retrying with a different model.
- `Enhancer · rewriting` progress dialog showing the selected model, with Esc
  cancellation and a 30-second model timeout.
- Scrollable `Enhancer · review` dialog with `Send`, `Copy`, and `Cancel`.
  `Cancel` is selected by default, and the home screen offers only `Copy` and
  `Cancel`. Long rewrites scroll with Up/Down, PageUp/PageDown, Home, and End.
- `Send` posts the approved text to the current session through
  `client.session.prompt` and refreshes session data so the message appears
  immediately; send failures are shown in the dialog with the rewrite kept
  visible.
- `Copy` uses the platform clipboard tool (`pbcopy`, `clip.exe`, `wl-copy`,
  `xclip`, or `xsel`) with the text on stdin, falls back to OSC 52 over SSH or
  when no system tool succeeds, and reports success only after the copy
  succeeds.
- Optional bounded session context: up to the last 6 conversational messages
  with compact tool calls and short failure excerpts, the current
  `client.session.diff`, the latest completed `todowrite` list, and `AGENTS.md`
  from the global OpenCode config directory and project ancestors. Context is
  capped at roughly 4000 tokens (estimated at 4 characters per token), with
  weights of 35% messages, 30% session diff, 25% `AGENTS.md`, and 10% todo
  list; newer messages and nearer `AGENTS.md` files are kept first. The home
  screen includes only `AGENTS.md`.
- Task-brief rewrite prompt: classifies the request, resolves vague references
  from the newest relevant context, quotes paths/identifiers/errors exactly,
  asks for root cause on bugs, names affected UI or refactor constraints,
  preserves every requirement without inventing details, and keeps small
  requests short.
- `/enhance-context` command to toggle the persisted context setting; when
  disabled, no context sources are gathered or sent.
- `prompt.footer.status` contribution showing `✨ ready`, `✨ rewriting…`, or
  `✨ failed`, with `· context off` appended while context is disabled.
- Busy guard that prevents concurrent enhance flows.
- Draft persistence: the draft dialog starts with the last saved non-empty
  draft, and each draft is saved before the rewrite starts.
- Offline unit tests for pure plugin logic, strict TypeScript checking, and a
  GitHub Actions CI workflow.
- README banner and workflow diagram.
