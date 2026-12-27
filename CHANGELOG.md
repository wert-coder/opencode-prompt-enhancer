# Changelog

All notable changes to this project are documented in this file.

## Unreleased

- Initial repository scaffold: README, changelog, and ignore rules.
- Step 1 (capitals spike): OpenCode TUI plugin "enhancer" with:
  - `/enhance <draft>`, `/enhance`, and `<leader>h` commands.
  - Draft dialog prefilled with the last saved draft, with empty-draft warning.
  - Scrollable review dialog with `Send`, `Copy`, and `Cancel`; `Cancel` is the
    default and the home screen offers only `Copy` and `Cancel`.
  - `Send` posts to the current session via `client.session.prompt`; `Copy`
    uses OSC 52 and keeps the text visible with a warning when unsupported or
    failed.
  - The rewrite is currently an uppercase placeholder; no model call is made.
- Development setup: strict TypeScript config, offline Bun tests for the pure
  logic, and a GitHub Actions workflow running type check and tests.
