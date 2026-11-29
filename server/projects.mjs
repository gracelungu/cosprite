// Projects: a project is a folder on disk with a game-engine-shaped layout. The agent runs inside
// the open project's folder, and the asset browser shows that folder. A small registry in
// ~/.cosprite/projects.json remembers known projects and which one is open. (Before the rename it
// lived in ~/.sprite-studio; that file is still read until the first write here.)
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

/**
 * Where each kind of art goes for each engine. Sources (.sprite.json / .scene.json) live in the
 * art folders; exported PNGs, sheets and GIFs go to `exports`, where the engine imports them.
 */
export const ENGINES = {
  none: {
    name: 'No engine', blurb: 'A plain art folder. Good for concepts, or when the game lives elsewhere.',
    folders: { characters: 'characters', items: 'items', tiles: 'tiles', backgrounds: 'backgrounds', ui: 'ui', effects: 'effects', sfx: 'sounds/sfx', music: 'sounds/music', scenes: 'scenes', exports: 'exports' },
    extra: [],
    notes: 'Export PNGs and sprite sheets to exports/.',
  },
  godot: {
    name: 'Godot', blurb: 'res:// layout. PNG sheets in assets/ import as textures for AnimatedSprite2D and TileSet.',
    folders: { characters: 'art/characters', items: 'art/items', tiles: 'art/tilesets', backgrounds: 'art/backgrounds', ui: 'art/ui', effects: 'art/effects', sfx: 'assets/audio/sfx', music: 'assets/audio/music', scenes: 'art/layouts', exports: 'assets/sprites' },
    extra: ['scenes', 'scripts', 'assets/tilesets', 'assets/ui'],
    notes: 'Godot imports PNGs automatically. Export animations as horizontal sheets (one row, equal frames) into assets/sprites/<name>.png so they can be sliced with SpriteFrames; tiles go to assets/tilesets/. Keep pixel art crisp: the project should use Nearest filtering (rendering/textures/canvas_textures/default_texture_filter = Nearest).',
  },
  unity: {
    name: 'Unity', blurb: 'Assets/Art/... with PNGs imported as Sprite (2D and UI), Point filter, no compression.',
    folders: { characters: 'Assets/Art/Sprites/Characters', items: 'Assets/Art/Sprites/Items', tiles: 'Assets/Art/Tilesets', backgrounds: 'Assets/Art/Backgrounds', ui: 'Assets/Art/UI', effects: 'Assets/Art/Sprites/Effects', sfx: 'Assets/Audio/SFX', music: 'Assets/Audio/Music', scenes: 'Assets/Art/Layouts', exports: 'Assets/Art/Exports' },
    extra: ['Assets/Scenes', 'Assets/Scripts', 'Assets/Animations', 'Assets/Prefabs'],
    notes: 'Unity imports PNGs from Assets/. Export sheets into Assets/Art/Exports/ and slice them in the Sprite Editor (Grid By Cell Size = frame size). Pixel art needs Filter Mode = Point, Compression = None and a Pixels Per Unit that matches the tile size (e.g. 16).',
  },
  unreal: {
    name: 'Unreal (Paper2D)', blurb: 'Content/Art/... for Paper2D flipbooks and tile sets.',
    folders: { characters: 'Content/Art/Sprites/Characters', items: 'Content/Art/Sprites/Items', tiles: 'Content/Art/TileSets', backgrounds: 'Content/Art/Backgrounds', ui: 'Content/Art/UI', effects: 'Content/Art/Sprites/Effects', sfx: 'Content/Audio/SFX', music: 'Content/Audio/Music', scenes: 'Content/Art/Layouts', exports: 'Content/Art/Textures' },
    extra: ['Content/Maps', 'Content/Blueprints', 'Content/Flipbooks'],
    notes: 'Export PNG sheets to Content/Art/Textures/; import them in the editor, then Create Sprite / Extract Sprites and make a Paper Flipbook. Use the "Paper2D" texture settings (no mipmaps, nearest filter).',
  },
  gamemaker: {
    name: 'GameMaker', blurb: 'sprites/, tilesets/ and rooms/, one folder per sprite.',
    folders: { characters: 'sprites/characters', items: 'sprites/items', tiles: 'tilesets', backgrounds: 'backgrounds', ui: 'sprites/ui', effects: 'sprites/effects', sfx: 'sounds/sfx', music: 'sounds/music', scenes: 'rooms/layouts', exports: 'sprites/_exports' },
    extra: ['objects', 'scripts', 'rooms'],
    notes: 'GameMaker imports strips named like spr_name_strip8.png (frame count in the name). Export sheets to sprites/_exports/ with that naming, then import into the IDE. Use the spr_ prefix for sprite names and tl_ for tilesets.',
  },
  phaser: {
    name: 'Phaser / web', blurb: 'public/assets/... served to the browser; spritesheets load with this.load.spritesheet.',
    folders: { characters: 'public/assets/sprites/characters', items: 'public/assets/sprites/items', tiles: 'public/assets/tilesets', backgrounds: 'public/assets/backgrounds', ui: 'public/assets/ui', effects: 'public/assets/sprites/effects', sfx: 'public/assets/audio/sfx', music: 'public/assets/audio/music', scenes: 'src/levels', exports: 'public/assets/sheets' },
    extra: ['src/scenes'],
    notes: 'Export animations as sheets into public/assets/sheets/ and load them with this.load.spritesheet(key, url, { frameWidth, frameHeight }). Set pixelArt: true in the game config.',
  },
};

/** Where the project list lives (override with COSPRITE_HOME, or the older STUDIO_HOME, e.g. in tests). */
const HOME_OVERRIDE = process.env.COSPRITE_HOME || process.env.STUDIO_HOME;
const HOME = HOME_OVERRIDE || path.join(os.homedir(), '.cosprite');
const REG = path.join(HOME, 'projects.json');
const LEGACY_REG = HOME_OVERRIDE ? null : path.join(os.homedir(), '.sprite-studio', 'projects.json');
export const DEFAULT_PARENT = path.join(os.homedir(), 'cosprite');

export function readRegistry() {
  for (const file of [REG, LEGACY_REG]) {
    if (!file || !fs.existsSync(file)) continue;
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  }
  return { current: null, projects: [] };
}
export async function writeRegistry(reg) {
  await fsp.mkdir(HOME, { recursive: true });
  await fsp.writeFile(REG, JSON.stringify(reg, null, 2) + '\n');
}

export function readMeta(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, '.studio', 'project.json'), 'utf8')); } catch { return null; }
}
export async function writeMeta(root, meta) {
  await fsp.mkdir(path.join(root, '.studio'), { recursive: true });
  await fsp.writeFile(path.join(root, '.studio', 'project.json'), JSON.stringify(meta, null, 2) + '\n');
}

/** Name + engine for a folder, creating the metadata for folders opened for the first time. */
export async function projectMeta(root, fallbackName) {
  let meta = readMeta(root);
  if (!meta) { meta = { name: fallbackName || path.basename(root), engine: 'none', createdAt: Date.now() }; await writeMeta(root, meta); }
  if (!ENGINES[meta.engine]) meta.engine = 'none';
  return meta;
}

export async function scaffold(root, engine) {
  const e = ENGINES[engine] || ENGINES.none;
  for (const dir of [...Object.values(e.folders), ...e.extra]) await fsp.mkdir(path.join(root, dir), { recursive: true });
}

export async function remember(root, meta) {
  const reg = readRegistry();
  reg.projects = [{ name: meta.name, path: root, engine: meta.engine }, ...reg.projects.filter((p) => p.path !== root)].slice(0, 30);
  reg.current = root;
  await writeRegistry(reg);
}

/** Registry entries that still exist on disk, with fresh names and engines. */
export function knownProjects() {
  const reg = readRegistry();
  return reg.projects.filter((p) => fs.existsSync(p.path)).map((p) => {
    const m = readMeta(p.path);
    return { ...p, name: m?.name || p.name, engine: m?.engine || p.engine || 'none' };
  });
}

export function safeName(name) {
  return String(name || '').trim().replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').slice(0, 80);
}
