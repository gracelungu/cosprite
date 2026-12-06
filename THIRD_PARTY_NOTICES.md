# Third-party notices

cosprite is MIT licensed (see [LICENSE](LICENSE)). It ships or loads these third-party components:

| Component | Used for | License |
|---|---|---|
| [chiptune3](https://github.com/DrSnuggles/chiptune) (vendored in `public/vendor/chiptune3/`) | Playing tracker music (.xm, .mod, .it, .s3m) | MIT |
| [libopenmpt](https://lib.openmpt.org/) (compiled into `libopenmpt.worklet.js`) | Tracker music decoding | BSD-3-Clause |
| [three.js](https://threejs.org/) | 3D and voxel previews | MIT |
| [xterm.js](https://xtermjs.org/) | Terminal mode in the agent panel | MIT |
| [node-pty](https://github.com/microsoft/node-pty) (`@lydell/node-pty`, optional) | Real interactive CLIs in the terminal | MIT |
| [React](https://react.dev/), [zustand](https://github.com/pmndrs/zustand) | UI | MIT |
| [Express](https://expressjs.com/), [ws](https://github.com/websockets/ws), [chokidar](https://github.com/paulmillr/chokidar) | Local server, live updates | MIT |
| [pngjs](https://github.com/pngjs/pngjs), [gifenc](https://github.com/mattdesl/gifenc) | PNG and GIF encoding | MIT |
| [Paper.js](http://paperjs.org/) | Vector boolean operations | MIT |
| [resvg-js](https://github.com/yisibl/resvg-js) (`@resvg/resvg-js`, optional) | Rendering vector drawings to PNG, GIF and MP4 from the CLI | MPL-2.0 |

The design language follows the open Designer app's tokens (light and dark). The Claude Code, Codex and
Gemini CLIs are separate products you install yourself; cosprite only runs them.
