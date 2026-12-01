import { cp, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { LockFile } from "./lock";

// docs/63 §3: a season's seal. Once its boss mods are on a server, no new chunk anywhere starts one of their
// structures, and their mobs spawn only where the season allows. modpack/seal/<season>/ holds the datapack
// (datapack/, empty biome tags and structure biome lists), the mods' configs as the server writes them with the
// spawn settings changed (config/), and the jars all of it was read from (sources.json). It ships with its season
// and only with it.

export const sealPackName = (id: string) => `deepslate-seal-${id}`;

/** docs/63 §2 step 5: on the test server only (TEST_MODE=1), SEAL_OFF=1 builds the shipped seasons without their seal. */
export const sealOff = (env: Readonly<Record<string, string | undefined>>) => env.TEST_MODE === "1" && env.SEAL_OFF === "1";

const hasSeal = (dir: string) => readFile(path.join(dir, "sources.json")).then(() => true, () => false);

/**
 * The seals of the seasons in `ship` into dist/server: the datapack beside the season's own, the configs over
 * dist/server/config/. buildSeasons has taken every deepslate-seal-* out of dist first, so a season that leaves `ship`
 * (or a test Build with SEAL_OFF=1) carries no seal to the next Sync. Returns the seasons sealed.
 */
export async function buildSeal(paths: { seal: string; dist: string }, ship: readonly string[], log: (s: string) => void, env: Readonly<Record<string, string | undefined>>): Promise<string[]> {
  const out = path.join(paths.dist, "server");
  const sealed: string[] = [];
  for (const id of ship) {
    const dir = path.join(paths.seal, id);
    if (!(await hasSeal(dir))) continue;
    if (sealOff(env)) {
      log(`test server: SEAL_OFF=1, ${id} built WITHOUT its seal: its boss structures can start in any new chunk (docs/63 §2 step 5)`);
      continue;
    }
    await cp(path.join(dir, "datapack"), path.join(out, "datapacks", sealPackName(id)), { recursive: true });
    await cp(path.join(dir, "config"), path.join(out, "config"), { recursive: true });
    sealed.push(id);
    log(`seal ${sealPackName(id)}: boss structures only where they already are, the season's mob configs in config/`);
  }
  if (env.SEAL_OFF === "1" && env.TEST_MODE !== "1") log("SEAL_OFF is ignored: only the test server builds a season without its seal");
  return sealed;
}

export type SealSources = { jars: Record<string, { filename: string; sha512: string }> };

/** docs/63 §3: the seal holds only while the lock has the jars it was read from. Each other jar is an error. */
export function sealIssues(season: string, sources: SealSources, lock: Pick<LockFile, "files">): string[] {
  const issues: string[] = [];
  for (const [slug, jar] of Object.entries(sources.jars)) {
    const f = lock.files.find((x) => x.slug === slug);
    if (!f) issues.push(`seal ${season}: ${slug} is not in the lock; take it out of modpack/seal/${season}/sources.json or put the mod back`);
    else if (f.filename !== jar.filename || f.sha512 !== jar.sha512)
      issues.push(`seal ${season}: the lock's ${slug} (${f.filename}, sha512 ${f.sha512.slice(0, 12)}…) is not the jar the seal was read from (${jar.filename}, ${jar.sha512.slice(0, 12)}…). Read its biome tags, structure files and spawn config keys again from the new jar, update modpack/seal/${season}/, then its sources.json (docs/63 §3)`);
  }
  return issues;
}

/** sealIssues for every season with a seal in modpack/seal/. */
export async function lintSeals(sealDir: string, lock: Pick<LockFile, "files">): Promise<string[]> {
  const ids = await readdir(sealDir).catch(() => [] as string[]);
  const issues: string[] = [];
  for (const id of ids) {
    const raw = await readFile(path.join(sealDir, id, "sources.json"), "utf8").catch(() => null);
    if (raw === null) issues.push(`seal ${id}: no sources.json, so nothing says which jars it was read from`);
    else issues.push(...sealIssues(id, JSON.parse(raw) as SealSources, lock));
  }
  return issues;
}
