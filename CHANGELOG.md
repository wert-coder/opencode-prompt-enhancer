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
  - The rewrite is currently an uppercase placeholder; no model call is made.
- Development setup: strict TypeScript config, offline Bun tests for the pure
  logic, and a GitHub Actions workflow running type check and tests.
