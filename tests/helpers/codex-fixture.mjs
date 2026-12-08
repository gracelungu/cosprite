#!/usr/bin/env node
// Stands in for the Codex CLI in tests: answers --version, and for `exec` writes a PNG to the path
// named in the prompt (as the real $imagegen flow is asked to), recording its arguments.
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('codex-cli 9.9.9'); process.exit(0); }
const prompt = args[args.length - 1];
const out = prompt.match(/exact path: (\S+)/)[1];
const png = new PNG({ width: 64, height: 64 });
png.data.fill(255);
for (let y = 20; y < 44; y++) for (let x = 20; x < 44; x++) { const i = (y * 64 + x) * 4; png.data[i] = 30; png.data[i + 1] = 30; png.data[i + 2] = 200; }
fs.writeFileSync(out, PNG.sync.write(png));
if (process.env.CODEX_ARGS_LOG) fs.writeFileSync(process.env.CODEX_ARGS_LOG, JSON.stringify({ args, refs: fs.readdirSync(path.dirname(out)) }));
console.log('saved');
