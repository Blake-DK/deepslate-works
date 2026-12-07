import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { packHash, readShippedLock, shipFor, type ShippedLock } from "../src/modpack/ship.js";
import { sitePack } from "../src/status/health-watch.js";

// docs/44: api's copy of the rule (packages/modpack lock.ts `shippedLock`, seasons.ts `shipFor`), held to the same
// answers on the repo's own lock: the lock's hash is the one `modpack lock` wrote, and live keeps its pack.

const REPO = path.join(__dirname, "../../..");

describe("the pack a server ships, as api reads it", () => {
  it("hashes as `modpack lock` does: over the whole lock it is the lock's own hash", async () => {
    const lock = JSON.parse(await readFile(path.join(REPO, "modpack", "mods.lock.json"), "utf8")) as ShippedLock;
    expect(packHash(lock, lock.files)).toBe(lock.hash);
  });
  it("live ships nothing yet: 115 files, 0.1.0+a4106da8 (Fairy Lights back to upstream 1.2.4, 2026-12-07; d3a83691: the official TaCZ and TACZ Turrets 4.4.0, 2026-11-17; QuarryPlus, Quarry Pause, voice chat, Streams and the village mod, 2026-11-17; the mod update of 2026-11-16; Epic Knights, TACZ Turrets, Mekanism Missiles with its warheads, 2026-11-08; ArPhEx patched to work on Ashmoon, 2026-10-29; the village mods: ChoiceTheorem's Overhauled Village with Lithostitched, Villages&Pillages and Tidal Towns, 2026-10-29; Overhauled Overworld, Streams Reflowing, Cristel Lib and Cloth Config, 2026-10-28; Continuity, Just Zoom and Konkrete, 2026-10-27; Fairy Lights patched; Mekanism and the quarry pause mod in, docs/53 and docs/56; the two flower mods, docs/59; the gas mask's icon, docs/55 M8; Macaw's Holidays; Vanishmod, server only; the animal and cosy mods, 2026-10-20; Create: Connected and Create: The Factory Must Grow; the 2026-10-20 updates, JEI with MezzConfig; the 2026-10-26 updates, every mod to its newest but Quarry and Simple Voice Chat); the test server with SEASONS_SHIP=s1 gets all 120 (with the horror trial on Ashmoon)", async () => {
    const live = await readShippedLock(REPO, {});
    expect(live.files).toHaveLength(115);
    expect(live.hash.slice(0, 8)).toBe("a4106da8");
    expect(live.files.some((f) => f.season)).toBe(false);
    const test = await readShippedLock(REPO, { TEST_MODE: "1", SEASONS_SHIP: "s1" });
    expect(test.files).toHaveLength(120);
    expect(await readShippedLock(REPO, { SEASONS_SHIP: "s1" })).toEqual(live); // ignored without TEST_MODE
    expect(await sitePack(REPO)).toMatch(/\+a4106da8$/);
  });
  it("SEASONS_SHIP is read as the modpack package reads it", () => {
    expect(shipFor(["s1"], {})).toEqual(["s1"]);
    expect(shipFor([], { TEST_MODE: "1", SEASONS_SHIP: "s1, sample s1" })).toEqual(["s1", "sample"]);
    expect(shipFor([], { TEST_MODE: "1", SEASONS_SHIP: "  " })).toEqual([]);
  });
});
