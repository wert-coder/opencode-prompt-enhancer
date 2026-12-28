# Security Policy

## Supported versions

Security fixes are applied to the latest release on `main`.

## Reporting a vulnerability

Report vulnerabilities privately through GitHub's private vulnerability
reporting form on the Security tab of this repository. Do not open a public
issue for a vulnerability.

Include the affected version or commit, reproduction steps, and any relevant
logs with secrets, prompts, and personal data removed.

## Scope

OpenCode Prompt Enhancer runs as a local OpenCode TUI plugin. When context is
enabled, it reads local `AGENTS.md` files and session context; it sends rewrite
requests through the connected OpenCode server and its configured model
provider. Draft and context-toggle state are stored in OpenCode plugin storage.
The plugin does not bundle API keys or make network requests of its own.
