# Security

cosprite runs a local server that can **start AI coding agents and shells on your machine** and
read and write files in your project folder. Treat it like a terminal.

## How it is protected

- **Loopback only by default.** The server listens on `127.0.0.1`. Binding to another address
  (`--host 0.0.0.0`) prints a warning: anyone who can reach it could control your agents.
- **Host check.** Requests whose `Host` isn't this machine are refused, which blocks DNS rebinding.
- **Origin check.** Write requests and WebSocket connections (chat and terminal) must come from the
  cosprite page itself. Other websites open in your browser can't reach your agents.
- **Path safety.** Every file path is resolved inside the open project; `..`, absolute paths, NUL
  bytes and symlinks that lead outside the project are rejected.
- **Sandboxed files.** Workspace files (including agent-written `.svg` or `.html`) are served with a
  sandbox Content-Security-Policy and `nosniff`, so they can't run scripts as the app.
- **No shell strings.** CLIs and helpers are started with argument arrays. The only exception is the
  "Custom command" agent, which by design runs the command you type in your login shell.
- **Agent permissions** come from the CLI's own permission modes (accept edits, plan, bypass). Bypass
  mode lets the agent run anything; use it only on projects you trust.

The test suite (`tests/server.test.js`, `tests/workspace.test.js`) checks these guards.

## Reporting a vulnerability

Please don't open a public issue. Report it privately through the repository's security advisory page
("Report a vulnerability"), with steps to reproduce. We aim to reply within a few days.
