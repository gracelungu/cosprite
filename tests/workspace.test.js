import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveIn, kindOf, listTree, agentGuide, seedSamples, ensureWorkspace } from '../server/workspace.mjs';
import { parseSprite } from '../shared/spritefmt.js';
import { ENGINES } from '../server/projects.mjs';

let root;
beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-ws-')));
  fs.mkdirSync(path.join(root, 'art'));
  fs.writeFileSync(path.join(root, 'art', 'sheet.json'), JSON.stringify({ frames: { a: { frame: { x: 0, y: 0, w: 1, h: 1 } } }, meta: { image: 'sheet.png' } }));
  fs.writeFileSync(path.join(root, 'art', 'config.json'), '{"a":1}');
});

describe('resolveIn (path safety)', () => {
  it('keeps paths inside the project', () => {
    expect(resolveIn(root, 'art/x.png')).toBe(path.join(root, 'art', 'x.png'));
    expect(resolveIn(root, '/art/x.png')).toBe(path.join(root, 'art', 'x.png'));
  });
  it('rejects escapes with .. and backslashes', () => {
    expect(() => resolveIn(root, '../etc/passwd')).toThrow(/outside/);
    expect(() => resolveIn(root, 'art/../../x')).toThrow(/outside/);
    expect(() => resolveIn(root, '..\\..\\x')).toThrow(/outside/);
  });
  it('rejects NUL bytes', () => { expect(() => resolveIn(root, 'a\0b')).toThrow(/bad path/); });
  it('rejects a symlink that points outside the project', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-out-'));
    fs.symlinkSync(outside, path.join(root, 'link'));
    expect(() => resolveIn(root, 'link/secret.txt')).toThrow(/outside/);
  });
});

describe('asset kinds', () => {
  it.each([
    ['a.sprite.json', 'sprite'], ['a.scene.json', 'scene'], ['a.png', 'image'], ['a.svg', 'vector'], ['a.aseprite', 'aseprite'], ['a.ase', 'aseprite'],
    ['a.wav', 'audio'], ['a.xm', 'tracker'], ['a.mp4', 'video'], ['a.gpl', 'palette'], ['a.ttf', 'font'], ['a.bdf', 'font'], ['a.tmx', 'tilemap'],
    ['a.ldtk', 'tilemap'], ['a.atlas', 'atlas'], ['a.vox', 'model'], ['a.glb', 'model'], ['a.md', 'text'], ['a.csv', 'text'], ['a.gd', 'code'], ['a.tscn', 'code'], ['a.xyz', 'file'],
  ])('%s → %s', (name, kind) => expect(kindOf(name)).toBe(kind));

  it('detects sprite-sheet JSON by its contents', async () => {
    const tree = await listTree(root);
    const art = tree.find((n) => n.name === 'art').children;
    expect(art.find((n) => n.name === 'sheet.json').kind).toBe('atlas');
    expect(art.find((n) => n.name === 'config.json').kind).toBe('text');
  });
});

describe('agent guide', () => {
  it('tells the agent where each kind of asset goes for the engine', () => {
    const g = agentGuide('/app', { name: 'Test' }, ENGINES.godot);
    expect(g).toContain('This project: Test (Godot)');
    expect(g).toContain('art/characters/');
    expect(g).toContain('assets/audio/sfx/');
  });
});

describe('sample project', () => {
  const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  it('seeds the Neon Rooftop sample with sprites, scenes, audio and fonts', async () => {
    const dst = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-sample-')));
    await seedSamples(dst, appDir);
    for (const f of ['characters/ninja/ninja.sprite.json', 'characters/demon-knight/demon-knight.sprite.json', 'scenes/01-rooftop-duel.scene.json',
      'effects/rain-near.sprite.json', 'audio/music/rooftop-theme.mp3', 'fonts/rooftop-3x5.fnt', 'palettes/neon-rooftop.gpl', 'data/fight-cues.json']) {
      expect(fs.existsSync(path.join(dst, f)), f).toBe(true);
    }
    const ninja = parseSprite(fs.readFileSync(path.join(dst, 'characters/ninja/ninja.sprite.json'), 'utf8'));
    expect(ninja.tags.map((t) => t.name)).toContain('wall-run');
  });
  it('every scene object points at a sprite that exists, with a real animation tag', async () => {
    const dir = path.join(appDir, 'samples', 'neon-rooftop');
    for (const f of fs.readdirSync(path.join(dir, 'scenes'))) {
      const scene = JSON.parse(fs.readFileSync(path.join(dir, 'scenes', f), 'utf8'));
      expect(scene.viewport.width * 9).toBe(scene.viewport.height * 16);
      for (const o of scene.objects) {
        const sp = path.join(dir, o.sprite);
        expect(fs.existsSync(sp), o.sprite).toBe(true);
        if (o.animation) expect(parseSprite(fs.readFileSync(sp, 'utf8')).tags.map((t) => t.name), `${f} ${o.name}`).toContain(o.animation);
      }
    }
  });
});

describe('agent guide ownership', () => {
  const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cosprite-guide-'));
  it('rewrites an AGENTS.md written under the old Sprite Studio name', async () => {
    const dir = fresh();
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Sprite Studio workspace\n\nold guide\n');
    await ensureWorkspace(dir, appDir);
    const text = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    expect(text.startsWith('# cosprite workspace')).toBe(true);
    expect(text).not.toContain('old guide');
  });
  it('leaves a team-written AGENTS.md alone and only links the guide', async () => {
    const dir = fresh();
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Our game\n\nteam rules\n');
    await ensureWorkspace(dir, appDir);
    const text = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    expect(text.startsWith('# Our game')).toBe(true);
    expect(text).toContain('.studio/agent-guide.md');
  });
});

describe('seeded skills after the app folder moves', () => {
  it('repoints a stale CLI path and old format IDs but keeps the user\'s edits', async () => {
    const { refreshSkill } = await import('../server/skills.mjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cosprite-skill-'));
    const file = path.join(dir, 'SKILL.md');
    fs.writeFileSync(file, 'my note\n`node "/gone/sprite-studio/bin/sprite.mjs" info x` in sprite-studio/sprite@1\n');
    await refreshSkill(file, '/new/cosprite/bin/sprite.mjs');
    const text = fs.readFileSync(file, 'utf8');
    expect(text).toContain('my note');
    expect(text).toContain('node "/new/cosprite/bin/sprite.mjs" info x');
    expect(text).toContain('cosprite/sprite@1');
    expect(text).not.toContain('sprite-studio');
  });
});
