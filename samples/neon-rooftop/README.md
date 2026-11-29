# Neon Rooftop (sample project)

A purple ninja drops from a ledge in the rain and duels a demon knight on a neon rooftop.
Every asset here was cut out of the 16:9 cut of that pixel-art short, so you can open, play,
remix or ask Claude to extend any piece of it.

The film itself is in `video/neon-rooftop-16x9.mp4` (1920x1080, with sound). cosprite shows it
in a small corner player when this sample opens, until you dismiss it.

## What's inside

| Folder | What |
|---|---|
| `characters/ninja/` | `ninja.sprite.json`: 15 animation tags (perch, leap, dive-strike, land-skid, run, wall-run, flip, land, combo, ready, vanish, coil, dash, follow-through, sheathe), plus a still pose |
| `characters/demon-knight/` | `demon-knight.sprite.json`: 11 tags (idle, block, charge, swipe-wave, look-up, hurt, raise, cleave, recover, struck, dissolve), plus a still pose |
| `props/` | The greatsword left stuck in the roof |
| `effects/` | Clash burst, skid dust, fire wave, wall blast, wall-run dust, slash combo, smoke vanish, ground slam, reappear sparks, dash slash, ember dissolve, lightning, and seamless rain (far, near, splashes) |
| `backgrounds/` | Parallax layers: sky, far city, mid city with neon, rain haze, near buildings, wet roof, foreground rail. Each layer's `meta.parallax` is the scroll factor used in the film |
| `scenes/` | `01-rooftop-duel` and `02-ledge-opening` (320x180, 16:9), plus galleries of every ninja move, knight move and effect (640x360) |
| `audio/` | Music, rain ambience and 7 sound effects |
| `fonts/` | `rooftop-3x5`: an original 3x5 pixel font as BMFont (`.fnt` + `.png`) and `.bdf` |
| `palettes/` | The film's palette (`.gpl`, `.hex`) and the ninja's own |
| `video/` | `neon-rooftop-16x9.mp4`: the 16:9 film every asset here was cut from |
| `data/` | `fight-cues.json` (when each sound plays), `choreography.json` (frame ranges of every move), `fighters.csv`, `moves.csv` |

## Notes

- Sprites run at 25 fps (40 ms frames; held poses are merged into longer frames). Character pivots sit on the pelvis.
- Characters face right; flip them to face left.
- The characters, backgrounds and effects were drawn in code; the sound and music were generated with ElevenLabs.
- Licensed with the app (MIT).
