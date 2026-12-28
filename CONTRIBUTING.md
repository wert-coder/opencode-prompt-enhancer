# Contributing

Issues and pull requests are welcome.

## Development setup

Development requires Bun 1.4.x; CI uses Bun 1.4.4.

```sh
bun install --frozen-lockfile
bun run check
```

`bun run check` runs `tsc --noEmit` and the offline unit tests.

## Testing expectations

Automated tests cover pure plugin logic only, using mocked or injected
dependencies. They do not run a live OpenCode TUI, a live server, or a real
model provider. If a change touches interactive behavior (commands, dialogs,
key handling, footer status, context gathering, `Send`, or `Copy`), verify it
manually in OpenCode v2.3.2 and describe what you tested in the pull request.

## Guidelines

- Keep changes focused and consistent with the existing strict TypeScript
  style.
- Add or update offline tests when changing pure logic.
- Update `README.md` and `CHANGELOG.md` when behavior or setup changes.
- Do not commit secrets, personal configuration, or local paths. Use
  placeholders such as `/path/to/...`.

## Reporting security issues

See [SECURITY.md](SECURITY.md).
