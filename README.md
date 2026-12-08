# cosprite

**Cooperative sprite making with AI.** Claude Code (or Codex, Gemini CLI, or OpenCode) designs, draws and animates
your game art in your project folder; cosprite is where you see it, organise it, review it and
make the small, precise changes. Everything the agent writes appears live in the editor and stays
undoable with ⌘Z.

![cosprite with the Neon Rooftop sample: the rooftop duel scene and the assets panel](screenshots/sample-assets.png)

- **Native agents.** It runs the CLIs you already use, signed in with your own account. Models,
  thinking effort, skills, connectors (MCP) and chat history come straight from the CLI.
- **Projects with game-engine layouts.** Godot, Unity, Unreal (Paper2D), GameMaker, Phaser or none:
  assets are filed the way your engine expects, and the agent is told where everything goes.
- **A real editor.** Layers, frames, tags, onion skin, timeline with live thumbnails, scene composer,
  palettes, export to PNG, sprite sheets and GIF.
- **Every game asset, previewed properly.** Sprites, Aseprite files, images, SVG, sounds, tracker
  music, video, palettes, fonts (including bitmap fonts), Tiled and LDtk maps, sprite-sheet data,
  3D and voxel models, docs, data and engine files.

## Install

### Requirements

| | |
|---|---|
| **Node.js 20 or newer** | Check with `node -v`. Get it from [nodejs.org](https://nodejs.org) or a version manager (`nvm install 20`, `fnm`, `volta`). npm comes with it. |
| **git** | To clone the repo. |
| **macOS, Linux or Windows** | macOS and Linux work out of the box. On Windows use PowerShell or Windows Terminal; WSL also works (open the printed URL in your Windows browser). |
| **An agent CLI** *(optional)* | Needed only for the AI features; the editor works without one. Install at least one and sign in once in a terminal: |

- **Claude Code**: `npm install -g @anthropic-ai/claude-code`, then run `claude` once and sign in
  (Claude subscription or Anthropic Console account). [Docs](https://docs.claude.com/en/docs/claude-code)
- **Codex CLI**: `npm install -g @openai/codex`, then run `codex` once and sign in. [Repo](https://github.com/openai/codex)
- **Gemini CLI**: `npm install -g @google/gemini-cli`, then run `gemini` once and sign in. [Repo](https://github.com/google-gemini/gemini-cli)

- **OpenCode**: install the [OpenCode CLI](https://opencode.ai/docs/), run `opencode` once to connect a model provider, then select **OpenCode** in the agent picker. Chat uses your OpenCode permissions; use Terminal for interactive permission prompts.

cosprite runs these CLIs with your own sign-in; it never asks for or stores their API keys.

**An image/video API key** *(optional)*: for AI generation in the chat (sprite sheets, video animation, frame edits): a key for at least one of [fal](https://fal.ai/dashboard/keys), [OpenAI](https://platform.openai.com/api-keys), [Gemini](https://aistudio.google.com/apikey) or [Replicate](https://replicate.com/account/api-tokens). Add it in the app (*Sprite settings* under the chat box → *Providers*), or just install the Codex CLI and sign in with ChatGPT (Codex then draws with OpenAI's image model, no key needed), or set `FAL_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` or `REPLICATE_API_TOKEN`. Saved keys live in `~/.cosprite/providers.json` (mode 600) and are only sent to their own provider.

**ffmpeg** *(optional)*: for video animation and importing video clips (`brew install ffmpeg`).

### Get it running

```sh
git clone https://github.com/gracelungu/cosprite && cd cosprite && npm install && npm start
```

`npm start` builds the app and starts the server, which opens **http://127.0.0.1:4777** in your
browser. Leave the terminal open while you work; press `Ctrl+C` to stop. Next time, `npm start` again
(or `npm run serve` to skip the rebuild).

### First launch

cosprite opens the **Neon Rooftop** sample project on its ninja sprite, ready to draw on. In the
bottom-right corner a small player holds the 16:9 pixel-art clip the sample was cut from: a purple
ninja and a demon knight dueling on a rainy neon rooftop. Press play to watch it, or dismiss it (it
stays dismissed). A short tour runs too (replay it from the project menu → *Take the tour*), and
after that cosprite reopens wherever you left off.

Everything in the sample is split into what a game needs: two characters with every move as an
animation tag, 11 hit effects, rain and lightning, 7 parallax background layers, the duel scene, move
and effect galleries, music and sound effects with a cue sheet, a pixel font, palettes and fighter
data. Open `scenes/01-rooftop-duel` from Assets and press play to watch the duel move. The sample
lives in `samples/neon-rooftop/` and has its own README.

### Options

| Flag | Environment variable | Default | What |
|---|---|---|---|
| `--port <n>` | `COSPRITE_PORT` | `4777` | Port for the app and API |
| `--host <addr>` | `COSPRITE_HOST` | `127.0.0.1` | Interface to listen on. Keep it local: the server can run agents and shells |
| `--workspace <folder>` | `COSPRITE_WORKSPACE` | last project, else the sample | Open this folder as the project |
| `--no-open` | | | Don't open a browser tab |
| | `COSPRITE_HOME` | `~/.cosprite` | Where the list of your projects is kept |
| | `CLAUDE_BIN`, `CODEX_BIN`, `GEMINI_BIN`, `OPENCODE_BIN` | found on `PATH` | Full path to an agent CLI |

Pass flags after `--` with npm, or run the server directly:

```sh
npm start -- --port 4800 --workspace ~/games/my-godot-game
node server/index.mjs --port 4800 --no-open   # after npm run build
```

### Development mode

```sh
npm run dev          # API server + Vite with hot reload on http://localhost:5173
npm run check        # typecheck + all tests
npm test             # tests only (Vitest); npm run test:watch to keep them running
npm run build        # production build into dist/
```

### Troubleshooting

- **`node-pty` failed to build during `npm install`.** It is optional and only used by *Terminal
  mode*; chat mode and the editor work without it. To get it: macOS `xcode-select --install`,
  Debian/Ubuntu `sudo apt install build-essential python3`, Windows the "Desktop development with
  C++" workload of Visual Studio Build Tools. Then `npm install` again.
- **Port already in use (`EADDRINUSE`).** Another cosprite (or app) is on 4777. Stop it, or pick
  another port: `npm start -- --port 4800` (or `COSPRITE_PORT=4800 npm start`).
- **"Claude Code CLI was not found on your PATH".** Check `claude --version` works in a terminal. If
  it is installed somewhere npm's global bin isn't on `PATH` (common with nvm or a GUI-launched
  shell), point to it: `CLAUDE_BIN="$(which claude)" npm start`. Same for `CODEX_BIN` / `GEMINI_BIN` / `OPENCODE_BIN`.
- **The agent says you're not signed in.** Run the CLI once in a terminal (`claude`, `codex`, `gemini`, or
  `opencode`) and complete its sign-in, then send the message again.
- **Blank page or old UI after pulling changes.** Run `npm install && npm start` so `dist/` is rebuilt.
- **`npm install` complains about the Node version.** Upgrade to Node 20+ (`node -v`).

## Using it

**Ask Claude.** Open the chat (⌘J, or *Ask Claude*). Describe what you want: *"a 32×32 knight idle
animation, 4 frames"*. Then:
- **Reference assets:** click an asset to point Claude at it (⇧/⌘-click adds more). The open sprite or
  selected scene object is offered automatically, and sprites are rendered to PNG so Claude can see them.
- **Attach images:** paste, drop or pick reference images; Claude looks at them.
- **Skills:** type `/` or use *Skills*. cosprite ships five pixel skills (`pixel-sprite`, `animation-cycle`,
  `tileset`, `sprite-from-reference`, `ai-sprite-sheet`) and six vector and rig skills from `skills/` (`vector-handbook`,
  `vector-art`, `vector-trace`, `vector-edit`, `rig-build`, `rig-animate`). They live in your project's
  `.claude/skills/` so you can edit them; new versions of the app update the files you haven't edited.
- **Model, thinking effort, permission mode:** pickers under the message box, listed live from the CLI.
- **History:** every Claude Code session for the project folder, including ones from your terminal.
  Open one to continue it.
- **Skills & connectors** (plug icon): browse skills, see which MCP connectors Claude Code has (for
  example ElevenLabs for sound), fix failing ones, or ask Claude to install new ones.
- When a request finishes, the chat shows **what was made**: playable, clickable cards for every new
  or changed asset. A new sprite opens in the editor.
- **Terminal mode** runs the real interactive CLI (needs `node-pty`, installed automatically where possible).

**Generate in the chat (⌘G).** Sprite Studio's generator, built in: ask Claude for a sprite in the chat
("a knight walking right, 8 frames") and click an asset to keep it on-model. The **Sprite settings** button
under the message box picks what kind of generation to run, frames, pixel size, colours, provider and
model; they are sent with your messages until you remove the settings chip. The kinds:
- **Sprite sheet:** one image-model call draws every frame; cosprite removes the background and the grid
  or ground lines the model drew, finds each sprite, lines the frames up on one baseline, scales them to
  your pixel size and reduces the palette. The result is a normal sprite you can edit.
- **Animate (video):** a start frame (your sprite, or one drawn from the prompt) is animated by a video
  model (Kling, Veo, …) and evenly spaced frames become the sprite.
- **Turnaround:** front, side and back views, one tagged frame each.
- **Image:** a plain image for concepts or references.
- **Edit frame with AI** (timeline or file menu): starts a chat message to redraw the current frame
  ("close the eyes"), snapped back to the sprite's palette.
- Any PNG sheet or video in Assets: right-click, *Make sprite from sheet…* / *Extract frames to sprite…*.
- Providers are pluggable: fal and Replicate reach hundreds of models by id; every model id can be changed.
  Raw generations are kept in `generated/`.
- The timeline reorders frames by drag and drop, and reverses, flips, retimes (FPS), lines up and deletes
  the selected frames. Agents get all of this through the CLI and the `ai-sprite-sheet` skill.

**Projects.** The project menu (top left) creates a project in a folder you pick, opens an existing
folder (for example your Godot or Unity project), switches between projects, and sets the game engine.
Your project's own `CLAUDE.md` / `AGENTS.md` are never overwritten; cosprite adds a link to its
guide in `.studio/agent-guide.md`.

**Editor.** A floating tool bar on the canvas, a zoom control on the right, Layers & Properties on the
right (⌘2), and one bottom panel with **Timeline** and **Assets** tabs (⌘B, ⌘1). Assets has a folder
list, filters by type, a full-page view and a preview window for every type.

**Vector mode.** The Pixel | Vector switch in Draw opens vector drawings (`*.vector.json`): shapes,
pen and node editing, gradients, live booleans, layers, SVG in and out, and tracing images into
vectors. A vector drawing can carry a 2D rig (bones, IK, skinning, blend shapes, swaps, springs) and
animation clips, built for an agent to drive through JSON ops (`node bin/rig.mjs`). See
[docs/vector-and-rig.md](docs/vector-and-rig.md) and the rigged sample in `samples/rig-demo/`.

## Shortcuts

B/E/G pencil/eraser/fill · L/U/O line/rect/ellipse · I picker · M select · V move · H hand · Space pan ·
⌘-scroll zoom · 0 fit · [ ] brush size · X swap colours · , . frames · Enter play · N new frame ·
⌘Z / ⇧⌘Z undo/redo · ⌘G generate · ⌘J chat · ⌘K ask · ⌘B timeline · ⌘1 assets · ⌘2 layers · ? all shortcuts.

## File formats

- `*.sprite.json`: `cosprite/sprite@1`. Size, palette, layers, frames (with durations), tags, pivot,
  and one row string per pixel row: easy to diff and easy for agents to write.
- `*.scene.json`: `cosprite/scene@1`. Viewport, background, grid and placed sprites.
- `*.anim.json`: `cosprite/image-anim@1`. Frames (rectangles) on a picture, played at full size in the Image tab.
- `*.vector.json`: `cosprite/vector@1`. Vector nodes with SVG path strings, plus an optional rig
  and clips (`node bin/vector.mjs`, `node bin/rig.mjs`).
- The full spec plus the helper CLI (`node bin/sprite.mjs info|render|from-png|new|slice|from-video|frames|align|remove-bg|providers|gen`) are written to each
  project's `.studio/agent-guide.md`, which the agents read.

## Project layout

```
src/            React app (editor, agent panel, previews, tour)
skills/         vector and rig skill folders seeded into every project
server/         Express + WebSocket server: files, projects, agents, skills, connectors, history, security
server/gen/     Image/video providers (fal, OpenAI, Gemini, Codex, Replicate) and the generation pipeline
shared/         The sprite format, the vector format (shared/vector) and the rig library (shared/rig), plus the sheet tools (slice, align, background removal)
bin/            CLIs for agents and humans: sprite.mjs, vector.mjs, rig.mjs
tests/          Vitest: parsers, server API, security guards
```

How the agents are driven: chat mode runs `claude -p --output-format stream-json` (or `codex exec --json`, `opencode run --format json`, or another provider’s headless command)
per message and resumes the same session; terminal mode runs the interactive CLI in a pseudo-terminal.
Model lists come from Claude Code's `initialize` handshake or `opencode models`; connectors from `claude mcp list`.

## Security

The server can start AI agents and shells, so it only listens on `127.0.0.1` and only answers the
cosprite page itself (host and origin checks, sandboxed file serving, path checks). Details and
how to report a vulnerability: [SECURITY.md](SECURITY.md).

## Roadmap & contributing

See [ROADMAP.md](ROADMAP.md) for what's next (sound on the timeline, palette lock, light pass, and more)
and [CONTRIBUTING.md](CONTRIBUTING.md) to get started.

## License

[MIT](LICENSE). Third-party components and their licenses are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
