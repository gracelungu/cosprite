#!/usr/bin/env node
// A deterministic stand-in for the locally installed OpenCode binary.
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('1.19.6');
} else if (args[0] === 'models') {
  console.log('local/preview\nlocal/preview\nnot a model');
} else if (args[0] === 'run') {
  const prompt = readFileSync(0, 'utf8');
  const sessionID = args.find((s) => s.startsWith('--session='))?.slice(10) || 'ses_cosprite';
  const event = (type, data) => console.log(JSON.stringify({ type, sessionID, ...data }));
  if (prompt.includes('fixture-error')) {
    event('error', { error: { name: 'ModelError', data: { message: 'Test model unavailable' } } });
  } else {
    event('step_start', {});
    event('tool_use', { part: { callID: 'call_1', tool: 'read', state: { status: 'completed', input: { path: 'hero.sprite.json' }, output: 'sprite read' } } });
    event('text', { part: { text: JSON.stringify({ args, prompt, cwd: process.cwd(), pwd: process.env.PWD }) } });
    event('step_finish', { part: { cost: 0.01, tokens: { input: 20, output: 4 } } });
  }
}
