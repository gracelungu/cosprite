import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENGINES, scaffold, safeName } from '../server/projects.mjs';

describe('engines and projects', () => {
  it('every engine defines the same asset folders', () => {
    const keys = Object.keys(ENGINES.none.folders).sort();
    for (const e of Object.values(ENGINES)) expect(Object.keys(e.folders).sort()).toEqual(keys);
  });
  it('scaffolds the engine layout', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-proj-'));
    await scaffold(root, 'unity');
    for (const dir of Object.values(ENGINES.unity.folders)) expect(fs.existsSync(path.join(root, dir))).toBe(true);
  });
  it('makes safe folder names', () => {
    expect(safeName('  My: Game / 2 ')).toBe('My- Game - 2');
    expect(safeName('')).toBe('');
  });
});
