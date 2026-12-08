import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseFrontmatter, seedSkills, listSkills, seedBundledSkills } from '../server/skills.mjs';
import { userText } from '../server/history.mjs';
import { parseList } from '../server/connectors.mjs';
import { makeGuards } from '../server/security.mjs';

describe('skills', () => {
  it('parses frontmatter', () => {
    const { meta, body } = parseFrontmatter('---\nname: x\ndescription: "Use when: a \\"b\\""\n---\n# Body');
    expect(meta).toEqual({ name: 'x', description: 'Use when: a "b"' });
    expect(body.trim()).toBe('# Body');
  });
  it('seeds the sprite, vector and rig skills and lists only project skills', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-skills-'));
    await seedSkills(root, '/app');
    const names = (await listSkills(root)).map((s) => s.name);
    expect(names).toEqual(['ai-sprite-sheet', 'animation-cycle', 'pixel-sprite', 'rig-animate', 'rig-build', 'sprite-from-reference', 'tileset', 'vector-art', 'vector-edit', 'vector-handbook', 'vector-trace']);
    // bundled folders come with their references, CLI paths filled in
    const ops = fs.readFileSync(path.join(root, '.claude/skills/vector-handbook/references/rig-ops.md'), 'utf8');
    expect(ops).toContain('node "/app/bin/rig.mjs" apply');
    expect(ops).not.toContain('{{');
    // an edited skill is never overwritten by seeding again
    const f = path.join(root, '.claude/skills/tileset/SKILL.md');
    fs.writeFileSync(f, '---\nname: tileset\ndescription: mine\n---\nmine');
    await seedSkills(root, '/app');
    expect(fs.readFileSync(f, 'utf8')).toContain('mine');
  });
  it('updates bundled skill files the user has not edited, and keeps their edits', async () => {
    const src = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-src-'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-dst-'));
    const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
    put(path.join(src, 'demo/SKILL.md'), '---\nname: demo\n---\nv1 {{RIG}}');
    put(path.join(src, 'demo/references/a.md'), 'a1');
    await seedBundledSkills(dir, '/app', src);
    expect(fs.readFileSync(path.join(dir, 'demo/SKILL.md'), 'utf8')).toContain('v1 node "/app/bin/rig.mjs"');
    fs.writeFileSync(path.join(dir, 'demo/references/a.md'), 'my notes');
    put(path.join(src, 'demo/SKILL.md'), '---\nname: demo\n---\nv2');
    put(path.join(src, 'demo/references/a.md'), 'a2');
    put(path.join(src, 'demo/references/b.md'), 'b');
    await seedBundledSkills(dir, '/app', src);
    expect(fs.readFileSync(path.join(dir, 'demo/SKILL.md'), 'utf8')).toContain('v2');
    expect(fs.readFileSync(path.join(dir, 'demo/references/a.md'), 'utf8')).toBe('my notes');
    expect(fs.readFileSync(path.join(dir, 'demo/references/b.md'), 'utf8')).toBe('b');
  });
  it('upgrades the old single-file vector skills and keeps a backup', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-legacy-'));
    const f = path.join(root, '.claude/skills/vector-art/SKILL.md');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, "---\nname: vector-art\n---\n# Vector art\n\nDraw editable vector art the user can keep working on in cosprite's Vector mode.\n");
    await seedSkills(root, '/app');
    expect(fs.readFileSync(f, 'utf8')).toContain('cut-out puppet');
    expect(fs.existsSync(f + '.bak')).toBe(true);
  });
});

describe('chat history', () => {
  it('keeps what the person typed and drops our context blocks', () => {
    const prompt = '[Studio context: open=a.sprite.json]\n\nMake it blue\n\n[Project: X (Godot). Save each new asset…]\n\nReferenced assets: a.sprite.json\n\nAttached images (look at them with your Read tool): /tmp/a.png';
    expect(userText(prompt)).toBe('Make it blue');
    expect(userText('Use the pixel-sprite skill.\n\nDraw a key')).toBe('Draw a key');
    expect(userText('<command-name>/clear</command-name>')).toBe('');
  });
});

describe('connectors', () => {
  it('parses claude mcp list', () => {
    const out = parseList(`Checking MCP server health…

claude.ai fal: https://mcp.fal.ai/mcp-relay - ✔ Connected
elevenlabs: https://api.elevenlabs.io/v1/mcp (HTTP) - ✔ Connected
github: https://api.githubcopilot.com/mcp/ (HTTP) - ✘ Failed to connect — Incompatible auth server
notion: https://mcp.notion.com/mcp (HTTP) - ✘ Failed to connect — Needs authentication
local: node server.js - ⏸ Pending approval`);
    expect(out.map((c) => [c.name, c.status, c.source])).toEqual([
      ['claude.ai fal', 'connected', 'claude.ai'], ['elevenlabs', 'connected', 'local'], ['github', 'failed', 'local'], ['notion', 'needs-auth', 'local'], ['local', 'pending', 'local'],
    ]);
    expect(out[1]).toMatchObject({ target: 'https://api.elevenlabs.io/v1/mcp', transport: 'http' });
  });
});

describe('security guards', () => {
  const g = makeGuards({ host: '127.0.0.1', port: 4787 });
  it('accepts this machine only', () => {
    expect(g.hostOk('127.0.0.1:4787')).toBe(true);
    expect(g.hostOk('localhost:4787')).toBe(true);
    expect(g.hostOk('evil.example:4787')).toBe(false);
    expect(g.hostOk('127.0.0.1:9999')).toBe(false);
    expect(g.hostOk(undefined)).toBe(false);
  });
  it('accepts our origin and no origin, rejects other sites', () => {
    expect(g.originOk('http://127.0.0.1:4787')).toBe(true);
    expect(g.originOk(undefined)).toBe(true);
    expect(g.originOk('https://evil.example')).toBe(false);
    expect(g.originOk('http://localhost:5173')).toBe(false);
    expect(makeGuards({ host: '127.0.0.1', port: 4787, dev: true }).originOk('http://localhost:5173')).toBe(true);
  });
});

describe('built-in skill updates', () => {
  it('updates an unedited built-in skill and keeps one the user edited', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-skillup-'));
    const file = (n) => path.join(root, '.claude/skills', n, 'SKILL.md');
    await seedSkills(root, '/app');
    // an old copy of ai-sprite-sheet from before the manifest, and a user-edited pixel-sprite
    fs.writeFileSync(file('ai-sprite-sheet'), '# AI sprite sheets (image and video generation)\nold text');
    fs.rmSync(path.join(root, '.claude/skills/ai-sprite-sheet/.cosprite-skill.json'));
    fs.appendFileSync(file('pixel-sprite'), '\nmy own note');
    await seedSkills(root, '/app');
    expect(fs.readFileSync(file('ai-sprite-sheet'), 'utf8')).toContain('Transparent backgrounds, strictly');
    expect(fs.readFileSync(file('pixel-sprite'), 'utf8')).toContain('my own note');
  });
});
