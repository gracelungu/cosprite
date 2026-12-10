import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { seedSkills } from '../server/skills.mjs';
import { toSVG, isProjectHref } from '../shared/vector/svg.js';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vector = (cwd, ...args) => execFileSync(process.execPath, [path.join(APP, 'bin', 'vector.mjs'), ...args], { cwd, encoding: 'utf8' });

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-img-'));
  const png = new PNG({ width: 40, height: 20 });
  for (let i = 0; i < png.data.length; i += 4) png.data.set([255, 0, 0, 255], i);
  fs.mkdirSync(path.join(root, 'backgrounds'));
  fs.writeFileSync(path.join(root, 'backgrounds', 'red.png'), PNG.sync.write(png));
  return root;
}

describe('codex image generation support', () => {
  it('seeds the Codex-only imagegen skill into .agents/skills, not .claude/skills', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-codex-'));
    await seedSkills(root, APP);
    const skill = fs.readFileSync(path.join(root, '.agents', 'skills', 'cosprite-imagegen', 'SKILL.md'), 'utf8');
    expect(skill).toContain('name: cosprite-imagegen');
    expect(skill).toContain(`node "${APP}/bin/vector.mjs" place-image`);
    expect(skill).not.toContain('{{');
    expect(fs.existsSync(path.join(root, '.claude', 'skills', 'cosprite-imagegen'))).toBe(false);
  });

  it('place-image creates a drawing sized to the image, then adds layers fitted to the artboard', () => {
    const root = project();
    vector(root, 'place-image', 'backgrounds/red.png', 'backgrounds/red.vector.json');
    let doc = JSON.parse(fs.readFileSync(path.join(root, 'backgrounds', 'red.vector.json'), 'utf8'));
    expect([doc.width, doc.height]).toEqual([40, 20]);
    expect(doc.nodes[0]).toMatchObject({ type: 'image', href: 'backgrounds/red.png', x: 0, y: 0, w: 40, h: 20 });

    fs.writeFileSync(path.join(root, 'frame.vector.json'), JSON.stringify({ format: 'cosprite/vector@1', width: 20, height: 20, nodes: [] }));
    vector(root, 'place-image', 'backgrounds/red.png', 'frame.vector.json');
    vector(root, 'place-image', 'backgrounds/red.png', 'frame.vector.json', '--fit', 'cover');
    doc = JSON.parse(fs.readFileSync(path.join(root, 'frame.vector.json'), 'utf8'));
    expect(doc.nodes.map((n) => n.id)).toEqual(['img_red', 'img_red_2']);
    expect(doc.nodes[0]).toMatchObject({ x: 0, y: 5, w: 20, h: 10 });   // contain
    expect(doc.nodes[1]).toMatchObject({ x: -10, y: 0, w: 40, h: 20 }); // cover
  });

  it('refuses images outside the project folder', () => {
    const root = project();
    expect(() => execFileSync(process.execPath, [path.join(APP, 'bin', 'vector.mjs'), 'place-image', path.join(root, 'backgrounds', 'red.png'), 'x.vector.json'], { cwd: fs.mkdtempSync(path.join(os.tmpdir(), 'cs-other-')), stdio: 'pipe' })).toThrow();
  });

  it('render and to-svg embed project images', () => {
    const root = project();
    vector(root, 'place-image', 'backgrounds/red.png', 'backgrounds/red.vector.json');
    vector(root, 'to-svg', 'backgrounds/red.vector.json', 'out.svg');
    expect(fs.readFileSync(path.join(root, 'out.svg'), 'utf8')).toContain('href="data:image/png;base64,');
  });

  it('tells project paths from URLs', () => {
    expect(isProjectHref('backgrounds/sky.png')).toBe(true);
    for (const h of ['data:image/png;base64,AA', 'https://x/y.png', '/api/file?path=a', 'blob:x', '', null]) expect(isProjectHref(h)).toBe(false);
    const svg = toSVG({ format: 'cosprite/vector@1', width: 10, height: 10, background: null, fps: 24, meta: {}, nodes: [{ id: 'i', type: 'image', href: 'a.png', x: 0, y: 0, w: 10, h: 10 }] }, { resolveHref: (h) => '/api/file?path=' + h });
    expect(svg).toContain('href="/api/file?path=a.png"');
  });
});
