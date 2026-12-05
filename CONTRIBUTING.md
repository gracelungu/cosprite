# Contributing

Thanks for helping. cosprite is a small app: a React front end (`src/`), a Node server (`server/`)
and a shared sprite format (`shared/`). Agents do the heavy creative work; the editor is for viewing,
organising, reviewing and precise edits. Keep that split in mind when proposing features.

## Setup

```sh
npm install
npm run dev        # server + Vite with hot reload on http://localhost:5173
```

Node 20+ is required. The agent features need the CLIs you want (`claude`, `codex`, `gemini`, `opencode`) installed
and signed in; everything else works without them.

## Before you open a pull request

```sh
npm run check      # typecheck + the whole test suite
npm run build      # production build
```

- **Tests live in `tests/`** (Vitest). Add one for every parser, endpoint or bug fix. `tests/server.test.js`
  starts a real server against a temporary project; follow that pattern for API changes.
- **Security matters here**: the server can start AI agents and shells on the user's machine. Keep new
  endpoints behind the existing host/origin guards, resolve every path with `resolveIn`, pass arguments
  to child processes as arrays (never through a shell string), and serve user files with `FILE_HEADERS`.
  See [SECURITY.md](SECURITY.md).
- **Keep the agent native.** Skills, connectors, models and history come from the CLIs themselves
  (`claude mcp list`, the `initialize` handshake, `~/.claude/projects`). Don't duplicate them in the app.
- **UI**: follow the existing tokens in `src/styles.css` (Designer design system) and write UI text in
  plain, specific language.

## Where to start

[ROADMAP.md](ROADMAP.md) lists the editor features we want, with the next batch marked ⭐.
