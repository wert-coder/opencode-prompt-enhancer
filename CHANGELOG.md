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
  - Modal `Enhancer · rewriting` progress dialog; Esc cancels and aborts the
    request.
  - 30-second timeout with a visible error toast; provider errors and empty or
    invalid responses are reported without opening the review dialog.
  - Busy guard prevents a second rewrite request when `/enhance` or
    `<leader>h` is triggered while an enhance flow is already active.
  - Offline tests for model resolution, rewrite prompt building, timeout,
    cancellation, error handling, and the busy guard.
- Development setup: strict TypeScript config, offline Bun tests for the pure
  logic, and a GitHub Actions workflow running type check and tests.
