import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildSeasons, readShip } from "../src/seasons";
import { lintSeals, sealIssues, type SealSources } from "../src/seal";
import { shippedLock, type LockFile } from "../src/lock";

// docs/63 §3: Season 1's seal. It ships with s1 and only with s1; on the test server SEAL_OFF=1 leaves it out for the
// Frontier's pre-generation (§2 step 5); it holds only while the lock has the jars it was read from.

const MODPACK = path.join(__dirname, "../../../modpack");
const SEAL = path.join(MODPACK, "seal");
const PACK = path.join(SEAL, "s1", "datapack");
const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

async function filesUnder(dir: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await filesUnder(dir, r)));
    else out.push(r);
  }
  return out.sort();
}

async function repo(ship: string[]) {
  const d = await mkdtemp(path.join(tmpdir(), "seal-"));
  dirs.push(d);
  await mkdir(path.join(d, "seasons"));
  for (const f of ["sample.json", "s1.json", "entities.json"]) await writeFile(path.join(d, "seasons", f), await readFile(path.join(MODPACK, "seasons", f)));
  await writeFile(path.join(d, "seasons", "index.json"), JSON.stringify({ current: "s1", ship }));
  return { seasons: path.join(d, "seasons"), dist: path.join(d, "dist"), seal: SEAL };
}
const ls = (dir: string) => readdir(dir).then((x) => x.sort(), () => [] as string[]);
/** The mod configs in dist/server/config (the Frontier's map config sits beside them in bluemap/). */
const tomls = async (dist: string) => (await ls(path.join(dist, "server", "config"))).filter((f) => f.endsWith(".toml"));

describe("the seal datapack deepslate-seal-s1", () => {
  it("empties every tag it writes, and the amethyst nest's biome list", async () => {
    const files = await filesUnder(PACK);
    expect(files).toEqual([
      "data/cataclysm/tags/worldgen/biome/amethyst_crab_spawn.json",
      "data/cataclysm/tags/worldgen/biome/deeplings_spawn.json",
      "data/cataclysm/tags/worldgen/biome/has_structure/acropolis_biomes.json",
      "data/cataclysm/tags/worldgen/biome/has_structure/ancient_factory_biomes.json",
      "data/cataclysm/tags/worldgen/biome/has_structure/burning_arena_biomes.json",
      "data/cataclysm/tags/worldgen/biome/has_structure/cursed_pyramid_biomes.json",
      "data/cataclysm/tags/worldgen/biome/has_structure/frosted_prison_biomes.json",
      "data/cataclysm/tags/worldgen/biome/has_structure/ruined_citadel_biomes.json",
      "data/cataclysm/tags/worldgen/biome/has_structure/soul_black_smith_biomes.json",
      "data/cataclysm/tags/worldgen/biome/has_structure/sunken_city_biomes.json",
      "data/cataclysm/tags/worldgen/biome/koboleton_spawn.json",
      "data/cataclysm/worldgen/structure/amethyst_nest.json",
      "data/mowziesmobs/tags/worldgen/biome/has_structure/has_mowzie_structure.json",
      "pack.mcmeta",
    ]);
    for (const f of files.filter((x) => x.includes("/tags/"))) expect(JSON.parse(await readFile(path.join(PACK, f), "utf8")), f).toEqual({ replace: true, values: [] });
    expect(JSON.parse(await readFile(path.join(PACK, "data/cataclysm/worldgen/structure/amethyst_nest.json"), "utf8"))).toMatchObject({ type: "minecraft:jigsaw", biomes: [] });
    expect(JSON.parse(await readFile(path.join(PACK, "pack.mcmeta"), "utf8"))).toMatchObject({ pack: { pack_format: 48 } });
  });

  it("its configs: Mowzie's seven mobs spawn only in the Frontier, Cataclysm's Ignited Berserker not at all", async () => {
    const mow = await readFile(path.join(SEAL, "s1", "config", "mowziesmobs-common.toml"), "utf8");
    expect(mow.match(/^\t+dimensions = .*$/gm)).toEqual(Array(7).fill('\t\t\tdimensions = ["deepslate:frontier_s1"]'));
    const cat = await readFile(path.join(SEAL, "s1", "config", "cataclysm-common.toml"), "utf8");
    expect(cat).toMatch(/^\tignited_berserker_spawn_weight = 0$/m);
  });
});

describe("a Build and the seal", () => {
  it("s1 shipped: the seal beside the season's datapacks, its configs in config/", async () => {
    const p = await repo(["s1"]);
    expect(await buildSeasons(p, () => undefined, {})).toEqual(["s1"]);
    expect(await ls(path.join(p.dist, "server", "datapacks"))).toEqual(["deepslate-frontier-s1", "deepslate-seal-s1", "deepslate-season-s1"]);
    expect(await filesUnder(path.join(p.dist, "server", "datapacks", "deepslate-seal-s1"))).toEqual(await filesUnder(PACK));
    expect(await tomls(p.dist)).toEqual(["cataclysm-common.toml", "mowziesmobs-common.toml"]);
  });

  it("s1 not shipped: no seal, no s1 config, and the pack hash live has today", async () => {
    const p = await repo([]);
    await buildSeasons(p, () => undefined, {});
    expect(await ls(path.join(p.dist, "server", "datapacks"))).toEqual([]);
    expect(await tomls(p.dist)).toEqual([]);
    const lock = JSON.parse(await readFile(path.join(MODPACK, "mods.lock.json"), "utf8")) as LockFile;
    expect(shippedLock(lock, await readShip(p.seasons, {})).hash.slice(0, 8)).toBe("a4106da8");
  });

  it("s1 leaving ship takes its seal out of dist", async () => {
    const p = await repo(["s1"]);
    await buildSeasons(p, () => undefined, {});
    await writeFile(path.join(p.seasons, "index.json"), JSON.stringify({ current: "s1", ship: [] }));
    await buildSeasons(p, () => undefined, {});
    expect(await ls(path.join(p.dist, "server", "datapacks"))).toEqual([]);
  });

  it("the test server with SEAL_OFF=1: s1's mods and datapacks, no seal, and the Build says so", async () => {
    const p = await repo([]);
    const env = { TEST_MODE: "1", SEASONS_SHIP: "s1", SEAL_OFF: "1" };
    const lines: string[] = [];
    expect(await buildSeasons(p, (l) => void lines.push(l), env)).toEqual(["s1"]);
    expect(await ls(path.join(p.dist, "server", "datapacks"))).toEqual(["deepslate-frontier-s1", "deepslate-season-s1"]);
    expect(await tomls(p.dist)).toEqual([]);
    expect(lines.join("\n")).toMatch(/SEAL_OFF=1, s1 built WITHOUT its seal/);
    expect(await readShip(p.seasons, env)).toEqual(["s1"]); // the lock's s1 files ship as before
  });

  it("SEAL_OFF=1 anywhere but the test server: the seal is still there, and the Build says it was ignored", async () => {
    const p = await repo(["s1"]);
    const lines: string[] = [];
    await buildSeasons(p, (l) => void lines.push(l), { SEAL_OFF: "1" });
    expect(await ls(path.join(p.dist, "server", "datapacks"))).toContain("deepslate-seal-s1");
    expect(lines.join("\n")).toMatch(/SEAL_OFF is ignored/);
  });
});

describe("the seal's jars (docs/63 §3)", () => {
  const sources = async () => JSON.parse(await readFile(path.join(SEAL, "s1", "sources.json"), "utf8")) as SealSources;
  const lock = async () => JSON.parse(await readFile(path.join(MODPACK, "mods.lock.json"), "utf8")) as LockFile;

  it("the lock has exactly the Cataclysm and Mowzie's jars the seal was read from", async () => {
    expect(Object.keys((await sources()).jars).sort()).toEqual(["l_enders-cataclysm", "mowzies-mobs"]);
    expect(await lintSeals(SEAL, await lock())).toEqual([]);
  });

  it("goes red on another jar, and says to read the tags again", async () => {
    const l = await lock();
    const files = l.files.map((f) => (f.slug === "l_enders-cataclysm" ? { ...f, sha512: "0".repeat(128) } : f));
    expect(sealIssues("s1", await sources(), { files })).toEqual([expect.stringMatching(/the lock's l_enders-cataclysm .* is not the jar the seal was read from .* Read its biome tags, structure files and spawn config keys again/)]);
    const gone = l.files.filter((f) => f.slug !== "mowzies-mobs");
    expect(sealIssues("s1", await sources(), { files: gone })).toEqual([expect.stringMatching(/mowzies-mobs is not in the lock/)]);
  });
});
