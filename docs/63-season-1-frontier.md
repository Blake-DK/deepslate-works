# 63 · Season 1's bosses arrive as a new world: the Frontier, in order (plan, 2026-10-29)

Docker-01v session, 2026-10-29, for Alex. Builds on docs/51 (Seasons 1 and 2), docs/44 (season mods), docs/36
(worlds) and docs/11's entries of 2026-10-28 (new terrain, the live regen prepared) and 2026-10-29 (village mods).
**Where this file and docs/51 §5 (B, C) or §6 decision 1 differ, this file holds.** Season 1's content, calendar and
the opening on Tue 1 December 19:00 UK are unchanged. Nothing here is built or run yet.

**Alex, 2026-12-01:** the opening is **Tue 15 December 2026, 19:00 UK**; the end stays Mon 1 February 2027,
the finale Sun 31 January. Dates below follow it (§2's table shifted, §6). The seal (§3) is built on `dev`; §7 is the
runbook for §2 steps 5 and 6.

**Alex (2026-10-29):** Season 1 is not switched on, and its bosses come in as a new world, not as a change to the
main overworld.

## 1. What has changed since docs/51 was written (2026-10-11)

1. **The live overworld is about to be regenerated** with Overhauled Overworld, Streams Reflowing and the village
   mods (CTOV with Lithostitched, Villages&Pillages, Tidal Towns). Everything of x −11,264 to 13,119, z ±10,180 that
   players have not touched is made again. It is made without the Season 1 mods, so it holds no boss structures, as
   Alex wants.
2. **The Frontier must be made with the same worldgen as live.** It uses the vanilla overworld biomes, so Overhauled
   Overworld's trees and plants, Streams and the new villages all reach it. Generated on test with the s1 mods but
   without those mods, it would not match the land live makes beyond it.
3. **The test server now runs a fresh world on live's seed** (both `level.dat` read, 2026-10-28). docs/51 §6
   decision 1 assumed this; it is now true. Same seed, same mods, same datapack: the same Frontier.
4. **docs/51 §8 item A5 (the Frontier's own copies of the biomes) is not built**, and it is the large one. Without
   it, once the s1 mods are on live, Cataclysm's and Mowzie's structures would be made in every new chunk anywhere:
   the main overworld beyond the regen's edge, new Nether and new End. §3 below offers a smaller way.
5. **The test server ships `s1` today** (`TEST_SEASONS_SHIP=s1`), so the land it makes now has boss structures in
   its overworld too. That spoils the preview of the live regen; it is being taken off (another session).
6. **The test Frontier is where the rehearsals and testers fight.** A boss killed there before the copy would be
   missing on live. So the copy is taken from a snapshot made straight after the pre-generation (§2 step 5).
7. docs/51's dates for B (19 October to 15 November) have slipped; nothing of B has run. The VPS is gone: test and
   live are both on the AMP host at home, so the copy is local.

## 2. The order

| # | When | Who | What |
|---|---|---|---|
| 1 | now | other session | `s1` off test (`TEST_SEASONS_SHIP` empty), so the test overworld shows the regen as live will get it |
| 2 | to about Sun 8 Nov | Alex | The preview on test: terrain and village mods, no s1. Alex says the land is right |
| 3 | by Sun 15 Nov | Alex, AMP host | **The live regen** (docs/11, 2026-10-28): the terrain and village mods go to `main` with `"ship": []`; backup, the cut in the offline window, Build, Sync, full pre-generation. Live never makes land with the s1 mods |
| 4 | after step 2, alongside step 3 | this repo | **The seal** (§3) and the worldgen freeze (§4) on `dev`, with tests |
| 5 | after step 2 | Alex, AMP host | **The Frontier on test.** `TEST_SEASONS_SHIP=s1`, the seal off, Build, Sync, start. Nobody online: pre-generate `deepslate:frontier_s1`, centre 0 0, radius 3,000 (about 141,000 chunks; time and disk written down). Stop. **Snapshot** `world/dimensions/deepslate/frontier_s1/` (all of it) as the pristine copy for live. Then `locate structure` for every Season 1 boss structure from the arrival point, the coordinates kept as a table (docs/51 B2) |
| 6 | straight after 5 | Alex, AMP host | The seal on test, restart. Checks: the Frontier's bosses are still in their structures (two visited); `locate` finds no Cataclysm or Mowzie's structure in a new chunk anywhere; Mowzie's mobs only in the Frontier; a PC joins. From here test stays on `s1` with the seal |
| 7 | after step 6, to Sun 13 Dec | Alex, two players | docs/51 B3 to B5 on test: the rehearsal, the temple and portal, the weak-PC check. In the test Frontier, after the snapshot |
| 8 | Sun 13 or Mon 14 Dec | Alex, AMP host | The opening rehearsed on test (docs/51 C6), the copy step timed from the snapshot |
| 9 | Tue 8 Dec | this repo | News and Discord, a week ahead (docs/51 C7) |
| 10 | Tue 15 Dec, from 16:00 UK | Alex, AMP host | **The opening** (below) |

Rows 7 to 10 were shifted on 2026-12-01 for the opening on 15 December (they were 16 November to 1 December). Steps 1
to 3 keep the dates they were planned with. Step 5 starts once the seal is on `dev` and Alex gives the go (§7).

**The opening, Tue 15 December**, live stopped for the copy, nobody online:

1. Backup of live's world and a database dump.
2. The `dev` → `main` PR: `index.json` `"ship": ["s1"]`, the seal on, the change log entry for players. Merged;
   Redeploy; Build; Sync (the five mods, `deepslate-season-s1`, `deepslate-frontier-s1`, the seal, the Frontier's
   map).
3. Live stopped: the pristine snapshot copied to live's `world/dimensions/deepslate/frontier_s1/` **before** live
   first starts with the Frontier's datapack. `seed` of both read again first.
4. Start. Health clear; `execute in deepslate:frontier_s1` at two boss structures from the table finds them.
5. The arrival platform in the Frontier (`world.arrival` when built, else by hand), the portal in the temple lit.
6. 19:00 UK: Start in Admin → Seasons. The season post.

The Frontier is never generated on live; if the snapshot is lost or does not load, the fallback is to pre-generate
it on live in the same window with the seal off, then seal and restart (§5 decision 5).

## 3. The seal: boss structures only where they already are

Instead of docs/51 §8's biome copies, for Season 1:

- **On test, during step 5 only,** the s1 mods run as they come, so the Frontier's 141,000 chunks get their
  structures and bosses.
- **Everywhere else and from then on** a datapack (`deepslate-seal-s1`, built from the repo) replaces with empty
  lists every Cataclysm `has_structure/*` biome tag, Mowzie's `has_mowzie_structure`, and the amethyst nest's biome
  list in its structure file. No new chunk on any world can start a boss structure. What was made in the Frontier
  stays: a structure's pieces and its boss are saved in the chunks.
- **Mobs:** Mowzie's `spawn_config.dimensions` names only `deepslate:frontier_s1`; Cataclysm's three spawn tags
  emptied and the Ignited Berserker's weight 0 (Cataclysm has no setting by dimension).
- **What it costs:** Cataclysm's small mobs (deeplings, wild amethyst crabs, koboletons) spawn nowhere, the
  Frontier included; `locate` no longer finds the Frontier's structures on live, so admins use step 5's table; land
  beyond radius 3,000 in the Frontier has no boss structures. Step 6 shows whether any of Season 1's counted bosses
  needs one of those spawns.
- **Size:** S to M (one datapack, two configs, a Build switch to leave it out for step 5, tests), against L for A5.
  A5 stays the way forward if step 6 shows the seal breaks a boss, and for a later season if Alex wants new
  structures in more than one world.

## 4. The worldgen freeze

From step 5 to the opening, the lock entries that shape land do not change: Overhauled Overworld, Cristel Lib,
Streams Reflowing, CTOV, Lithostitched, Villages&Pillages, Tidal Towns, Cataclysm, Mowzie's, Lionfish, and NeoForge
itself. Any other mod may move. If one of these must move, step 5 is done again. The same versions are on live from
the regen (step 3), so live's land beyond the Frontier's edge joins it cleanly.

## 5. What players see

- **Until 15 December:** nothing of Season 1. The regen is its own news item when it happens: new land past where
  anyone has built, nothing they made is touched.
- **8 December:** "Season 1 opens on Tuesday 15 December at 19:00. Your next Play after that downloads the boss mods
  (about 110 MB). The bosses live in the Frontier, a new world through the portal in the temple at spawn."
- **15 December, 19:00 UK:** the server is back with the new pack. The door asks each player to press Play once
  (Cataclysm, Mowzie's Mobs, Lionfish API, Curios; Ender Dragon Fight Remastered is on the server only). At spawn,
  the temple and its lit portal; through it, the arrival platform in the Frontier. `/season`, the Home line and the
  pinned post say where each boss lives. The main overworld looks as it did after the regen; no boss is ever made
  there.
- **Testers** (docs/57) get the same mods on the test server from step 6.

## 6. Open decisions, with the recommendation

1. **The seal (§3) instead of the biome copies (docs/51 §8, A5) for Season 1.** Recommended: yes. It meets "bosses
   only in the new world" with a fraction of the work and is proven in step 6 before anything reaches live. *Blocks:*
   step 4.
2. **The order: the live regen before s1 ships anywhere but test, and s1 back on test only after the preview.**
   Recommended: as in §2. The regen and the Frontier's pre-generation can then run in the same weeks. *Blocks:*
   steps 3 and 5.
3. **The worldgen freeze (§4) from step 5 to 15 December.** Recommended: yes; the alternative is pre-generating the
   Frontier again after any change. *Blocks:* step 5.
4. **Large biomes, radius 3,000** (docs/51 §6 decision 3). Recommended: keep, unless step 5's table shows a Season 1
   structure missing or further than 2,500 blocks; then radius up to 4,000 before the snapshot. *Blocks:* nothing
   until step 5.
5. **How the Frontier reaches live** (docs/51 §6 decision 1). Recommended: the pristine snapshot copied at the
   opening, as docs/51 said, now from a snapshot taken before anyone enters the test Frontier. Fallback: pre-generate
   on live in the opening window (seal off, then on), timed from step 5. *Blocks:* the opening.
6. **When the boss mods reach players' PCs.** Recommended: at the opening, by the next Play, as docs/51 §1 says
   (mods change only at a changeover); 110 MB is small enough for one evening. *Blocks:* nothing.

**Decided (Alex, 2026-12-01):** all six as recommended: the seal instead of the biome copies; the order of §2; the
worldgen freeze from the Frontier's pre-generation to the opening; large biomes, radius 3,000; the pristine snapshot
copied to live at the opening; the boss mods reach PCs at the opening. The opening moved from Tue 1 December to
**Tue 15 December 2026, 19:00 UK**; the end stays Mon 1 February 2027, the finale Sun 31 January. `s1.json`'s dates
and the lint rule for a season that opens off the 1st come in a brief of their own.

## 7. Runbook: the Frontier on test, then the seal (§2 steps 5 and 6)

Build session, 2026-12-01. Nothing here has been run. Who does each step: **Alex** (the test site, AMP's panel,
Dockhand), **AMP host** (the AMP host session, amp-01v, a shell), **build** (a build session on docker-01v, read-only
through the containers as in its how-tos). `<test>` is the test instance's Minecraft folder on the AMP host. Console
commands go in the test site's Admin → Server → Console. Each result is written into docs/11 as it comes.

**What the seal is** (§3, built on `dev`): `modpack/seal/s1/` holds the datapack `deepslate-seal-s1` (the eight
Cataclysm `has_structure` biome tags, Mowzie's `has_mowzie_structure`, Cataclysm's three spawn tags, all replaced
with empty lists, and the amethyst nest's structure file with `"biomes": []`), the two mod configs as the test server
wrote them with only the spawn settings changed (Mowzie's seven `spawn_config.dimensions` to
`["deepslate:frontier_s1"]`, Cataclysm's `ignited_berserker_spawn_weight = 0`), and `sources.json`, the two jars it
was read from. A Build puts it in `dist/server` only when it ships `s1`. On the test server only, `SEAL_OFF=1` in
api-test's environment (`TEST_SEAL_OFF` in the stack's `.env`, empty by default) builds `s1` without it; anywhere
else it is ignored and the Build says so. `modpack lint` and the tests go red when the lock's Cataclysm or Mowzie's
jar is another file than the one in `sources.json`: read the tags again from the new jar.

**Sync never takes a datapack or a config off a server**, it only adds and replaces. Leaving the seal out of a Build
does not remove a seal the server already has: that is the AMP host's `mv` of step 3c.

### Step 1. Level name and seeds (build; Alex if the name is wrong)

1a. **build:** read `level-name` in `<test>/server.properties` and the seed in the level's `level.dat`
(`Data.WorldGenSettings.seed`) on test and on live. The Frontier is only valid from a world on live's seed. Read on
2026-12-01: test's `level-name` is still **`streamtest-potato`**; the seed of test's `world`, of test's
`streamtest-potato` and of live's `world` is the same (compared; the seed itself is not written in this public repo).

1b. **Alex, AMP's panel, the test instance**, with the test server stopped (test site: Admin → Server → Stop):
Configuration, find the setting "Level Name", set it to `world`, save. Look for: nothing else changed on that page.

1c. **build:** 1a again. Look for: `level-name=world`, and `world/level.dat`'s seed the same as live's.

### Step 2. NeoForge and the freeze list (build)

2a. Read the NeoForge and mod files each server loaded at its last start (`_serverMods` in `deepslate` and
`deepslate_test`), and the lock's versions. If test and live differ on any line below, **stop**: the planner
decides before the pre-generation. Read on 2026-12-01 (both servers' starts of 04:02 UTC):

| §4 freeze list | Lock | Test | Live |
|---|---|---|---|
| NeoForge | 21.1.253 | 21.1.252 | 21.1.252 |
| Overhauled Overworld (`wwoo`) | 2.6.7 | 2.6.7 | 2.6.7 |
| Cristel Lib | 3.1.7 | 3.1.7 | 3.1.7 |
| Streams Reflowing | 2.17.5 | 2.17.5 | 2.17.5 |
| Overhauled Village (CTOV) | 3.6.4 | 3.6.4 | 3.6.4 |
| Lithostitched | 1.8.1 | 1.8.1 | 1.8.1 |
| Villages&Pillages | 2.0.0 | 2.0.0 | 2.0.0 |
| Tidal Towns | 2.0 | 2.0 | 2.0 |
| L_Ender's Cataclysm | 3.33 | not loaded (s1 off) | not loaded |
| Mowzie's Mobs | 1.8.2-dsw.1 | not loaded (s1 off) | not loaded |
| Lionfish API | 3.1 | not loaded (s1 off) | not loaded |

Test and live agree. Both servers run NeoForge 21.1.252 while the lock names 21.1.253 (the version PCs install):
whatever installs NeoForge on the servers must not move either of them before the opening.

### Step 3. Season 1 on test, the seal off (Alex, AMP host)

3a. **Alex, through the planner:** in Dockhand, api-test's environment gets the line
`SEAL_OFF: ${TEST_SEAL_OFF:-}` (from `deploy/home/docker-compose.yml` on `dev`), and the `.env` gets
`TEST_SEASONS_SHIP=s1` and `TEST_SEAL_OFF=1`. Redeploy. Look for (build):
`docker exec deepslate-api-test printenv SEASONS_SHIP SEAL_OFF` on docker-01v prints `s1` and `1`.

3b. **AMP host**, the test server stopped: move the Frontier folder left from s1's earlier time on test out of the
world (on 2026-12-01 it held only `data/` and a stronghold cache, no chunks):
`mv <test>/world/dimensions/deepslate/frontier_s1 <test>/frontier_s1.before-pregen-<date>`.
Look for: `ls <test>/world/dimensions/deepslate` without `frontier_s1`.

3c. **AMP host:** `ls <test>/world/datapacks`. Look for: no `deepslate-seal-s1`. If there is one, move it out of
`datapacks/` the same way.

3d. **Alex, test site:** Admin → Modpack → Build. Look for: `test server: SEAL_OFF=1, s1 built WITHOUT its seal` and
`frontier datapack deepslate-frontier-s1`; no line starting `seal deepslate-seal-s1`.

3e. **Alex, test site:** Admin → Modpack → Sync. Look for: Cataclysm, Mowzie's, Lionfish API, Curios and EDF
Remastered among the mods added, `datapacks: … updated`, and the server starting. Nobody joins from here to step 5.

### Step 4. Pre-generate the Frontier (Alex, build, AMP host)

4a. **Alex, test site:** Admin → Server → Pre-generation: tick only "Frontier · …" with radius **3000** (around 0, 0),
"Generate only", no hours limit, **Turn on**. A square of 6,000 blocks: 140,625 chunks.

4b. **build:** write down the start time and the total the card shows; watch it to 100%.

4c. **build**, at 100%: the end time. **AMP host:** `du -sh <test>/world/dimensions/deepslate/frontier_s1`.

### Step 5. Stop, and the snapshot (Alex, AMP host)

5a. **Alex, test site:** Admin → Server → Stop. Look for: the state "Stopped".

5b. **AMP host:** the whole folder, into a place AMP's own backups do not rotate:
`tar -C <test>/world/dimensions/deepslate -czf <keep>/frontier_s1-pristine-<date>.tar.gz frontier_s1`

5c. **AMP host:** `sha256sum <keep>/frontier_s1-pristine-<date>.tar.gz` and `du -h` of the archive. Written down with
its path. This archive is what goes to live at the opening (§2, the opening, step 3); nobody enters the test
Frontier before it exists.

### Step 6. The locate table (Alex, build)

6a. **Alex, test site:** Admin → Server → Start. Nobody joins.

6b. **Alex, console**, one line at a time, from the arrival point (0, 0 until `world.arrival` exists):

```
execute in deepslate:frontier_s1 positioned 0 100 0 run locate structure mowziesmobs:frostmaw_spawn
execute in deepslate:frontier_s1 positioned 0 100 0 run locate structure mowziesmobs:wrought_chamber
execute in deepslate:frontier_s1 positioned 0 100 0 run locate structure mowziesmobs:umvuthana_grove
execute in deepslate:frontier_s1 positioned 0 100 0 run locate structure cataclysm:amethyst_nest
execute in deepslate:frontier_s1 positioned 0 100 0 run locate structure cataclysm:sunken_city
execute in deepslate:frontier_s1 positioned 0 100 0 run locate structure cataclysm:cursed_pyramid
execute in deepslate:frontier_s1 positioned 0 100 0 run locate structure minecraft:monument
execute in deepslate:frontier_s1 positioned 0 100 0 run locate structure minecraft:ancient_city
```

Look for: each answers with coordinates and a distance. **build:** the table (structure, x, y, z, distance) in
docs/11 and in docs/51 B2's place. **A structure missing, or further than 2,500 blocks, is a stop:** the planner and
Alex decide on radius 4,000 before the snapshot counts; then step 4 again at 4,000 and step 5 again.

### Step 7. The seal on, and the four checks (Alex, build)

7a. **Alex, through the planner:** in Dockhand's `.env`, `TEST_SEAL_OFF=` (empty). Redeploy. Look for (build):
`docker exec deepslate-api-test printenv SEAL_OFF` prints nothing.

7b. **Alex, test site:** Admin → Modpack → Build. Look for: `seal deepslate-seal-s1: boss structures only where they
already are`.

7c. **Alex, test site:** Admin → Modpack → Sync. Look for: `config: … file(s) updated` and `datapacks: … updated`.

7d. **Alex, test site:** Admin → Server → Restart.

7e. **build:** read `<test>/world/datapacks/deepslate-seal-s1/pack.mcmeta`, and `config/mowziesmobs-common.toml` and
`config/cataclysm-common.toml` as the server has them after the start. Look for: seven
`dimensions = ["deepslate:frontier_s1"]`, `ignited_berserker_spawn_weight = 0` (NeoForge kept our values). **Alex,
console:** `datapack list enabled`. Look for: `file/deepslate-seal-s1` in the list.

**Check 1, the Frontier's bosses are still in their structures (two visited).** Alex, in game on test; in the
console, with his own player name and two rows of step 6's table (a Mowzie's one and a Cataclysm one):

```
gamemode spectator <name>
execute in deepslate:frontier_s1 run tp <name> <x> <y> <z>
```

Look for: the structure, and its boss in it (spectator mode wakes nothing). Then `gamemode survival <name>` and back
to spawn with `execute in minecraft:overworld run tp <name> 0 100 0`.

**Check 2, no Cataclysm or Mowzie's structure in a new chunk anywhere.** Alex, console:

```
execute in minecraft:overworld run locate structure mowziesmobs:frostmaw_spawn
execute in minecraft:overworld run locate structure mowziesmobs:monastery
execute in minecraft:overworld run locate structure cataclysm:sunken_city
execute in minecraft:overworld run locate structure cataclysm:cursed_pyramid
execute in minecraft:overworld run locate structure cataclysm:amethyst_nest
execute in minecraft:overworld run locate structure cataclysm:frosted_prison
execute in minecraft:the_nether run locate structure cataclysm:burning_arena
execute in minecraft:the_nether run locate structure cataclysm:soul_black_smith
execute in minecraft:the_end run locate structure cataclysm:ruined_citadel
execute in deepslate:frontier_s1 run locate structure cataclysm:sunken_city
```

Look for: every one answers "Could not find a structure of type …". The last one too: the seal hides the Frontier's
own structures from `locate` (§3), which is why step 6's table is kept.

**Check 3, Mowzie's mobs only in the Frontier.** 7e's config read, then Alex spends ten minutes in a jungle or savanna
in the Frontier and ten in the main world; in the console:

```
neoforge entity list mowziesmobs:* minecraft:overworld
neoforge entity list mowziesmobs:* deepslate:frontier_s1
```

Look for: none in the overworld; any found are in the Frontier.

**Check 4, a PC joins.** Alex presses Play in the app's Test section and joins the test server. Look for: no pack
mismatch at the door, in the game.

From here test stays on `s1` with the seal (§2 step 6). If a check fails, the planner decides; the snapshot of
step 5 is not touched either way.
