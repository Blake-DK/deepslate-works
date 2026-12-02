import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import archiver from "archiver";
import type { LockFile, LockEntry } from "./lock";
import type { Manifest } from "./schema";
import { fetchJar } from "./download";
import { shortHash } from "./lock";
import { jarChannels } from "./sides";
import { openZipFile } from "./zip";
import { installerVersion } from "./script-version";

// docs/06 + docs/07: dist/server/, dist/config.zip, dist/installer.zip

const forServer = (e: LockEntry) => e.side !== "client";

async function exists(p: string) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * docs/35 R-43: web hands out config.zip, installer.zip, DeepslateWorks.ps1 and DeepslateWorks.exe straight from
 * dist/ while a build may be running, so none of them is written in place: `<name>.tmp` beside it, then a rename.
 * A download sees the old file or the new one, never half of one. A .tmp left by a build that died is written over
 * by the next.
 */
async function writeFileWhole(file: string, data: string | Buffer): Promise<void> {
  await writeFile(`${file}.tmp`, data);
  await rename(`${file}.tmp`, file);
}

function zipDir(entries: Array<{ dir?: string; file?: string; name: string }>, out: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tmp = `${out}.tmp`;
    const output = createWriteStream(tmp);
    const archive = archiver("zip", { zlib: { level: 9 } });
    output.on("close", () => rename(tmp, out).then(resolve, reject));
    output.on("error", reject); // a full disk used to end the build with an error nobody caught
    archive.on("error", reject);
    archive.pipe(output);
    for (const e of entries) {
      if (e.dir) archive.directory(e.dir, e.name);
      else if (e.file) archive.file(e.file, { name: e.name });
    }
    void archive.finalize();
  });
}

/** The pack runs on Windows only since 2026-09-29: no .mrpack is built. A pack left from an earlier build is removed, so nothing stale is on offer. */
export async function removeClientPack(paths: { dist: string }, log: (s: string) => void): Promise<void> {
  for (const name of ["client.mrpack", "_mrpack"]) {
    const p = path.join(paths.dist, name);
    if (await exists(p)) {
      await rm(p, { recursive: true, force: true });
      log(`removed ${name} (Windows only: the installer downloads the mods itself)`);
    }
  }
}

/**
 * "placebo" from "Placebo-1.21.1-9.9.2.jar": a jar's name up to the first part that is a version (or "mc1.21"), so
 * that two versions of one mod are known as one. apps/api/src/modpack/jar-changes.ts has the same rule for Sync.
 */
export function jarStem(file: string): string {
  const parts = file.replace(/\.jar$/i, "").split(/[-_+ ]/);
  const i = parts.findIndex((p, n) => n > 0 && /^(v|mc)?\d/i.test(p));
  return (i < 0 ? parts : parts.slice(0, i)).join("-").toLowerCase();
}

/** dist/server/mods + configs + server-only files; jars are downloaded and hash-checked. */
export async function buildServer(m: Manifest, lock: LockFile, paths: { dist: string; config: string; server: string; datapacks?: string; privateJars?: string }, log: (s: string) => void): Promise<string> {
  const out = path.join(paths.dist, "server");
  const modsDir = path.join(out, "mods");
  await mkdir(modsDir, { recursive: true });
  // Written again at the very end. A Build that stops half-way leaves old and new jars of one mod side by side in
  // mods/: without this file Sync refuses that folder (apps/api/src/modpack/sync.ts).
  await rm(path.join(out, "PACK_VERSION"), { force: true });
  const wanted = new Set<string>();
  let downloaded = 0;
  for (const e of lock.files.filter(forServer)) {
    wanted.add(e.filename);
    if ((await fetchJar(e, path.join(modsDir, e.filename), log, { privateDir: paths.privateJars })) === "downloaded") downloaded++;
    // 2.1.0: a server-only mod with required network channels would get every player refused at the handshake
    if (e.side === "server" && jarChannels(await openZipFile(path.join(modsDir, e.filename))) === "required") throw new Error(`${e.slug} is server-only but registers network channels every PC must have: make it "both" in mods.json, Lock, Build again`);
  }
  for (const name of await readdir(modsDir)) {
    if (!wanted.has(name)) {
      await rm(path.join(modsDir, name));
      // a new version of a mod reads as "updated", not as a jar removed (Alex, 2026-10-06)
      const stem = jarStem(name);
      const next = [...wanted].filter((w) => jarStem(w) === stem);
      log(next.length === 1 ? `updated ${name} → ${next[0]}` : `removed ${name} (no longer in the lock)`);
    }
  }
  // Settings are copied fresh every time: a file taken out of modpack/config/ (or modpack/server/config/) must not
  // linger in dist/ and go to the server with every Sync, as TabTPS's did for a day (2026-09-29).
  await rm(path.join(out, "config"), { recursive: true, force: true });
  if (await exists(paths.config)) await cp(paths.config, path.join(out, "config"), { recursive: true });
  if (await exists(paths.server)) {
    // The same for everything else modpack/server/ ships (defaultconfigs/, bluemap/, …): each of its folders is
    // made afresh, so a file taken out of the repo does not stay in dist/ and go on travelling (docs/31 B-30).
    for (const name of await readdir(paths.server)) if (name !== "config") await rm(path.join(out, name), { recursive: true, force: true });
    await cp(paths.server, out, { recursive: true });
  }
  // the logo next to the server in everyone's server list: server-icon.png, exactly 64×64, in the server's folder
  await rm(path.join(out, "server-icon.png"), { force: true });
  const icon = path.join(paths.dist, "branding", "logo-64.png");
  if (await exists(icon)) {
    await cp(icon, path.join(out, "server-icon.png"));
    log("server-icon.png from the chosen logo");
  }
  // Datapacks are part of the world, not of the server's folder: Sync puts them into <world>/datapacks/.
  await rm(path.join(out, "datapacks"), { recursive: true, force: true });
  if (paths.datapacks && (await exists(paths.datapacks))) {
    await cp(paths.datapacks, path.join(out, "datapacks"), { recursive: true });
    log(`datapacks: ${(await readdir(paths.datapacks)).join(", ")}`);
  }
  await writeFile(path.join(out, "PACK_VERSION"), `${m.version}+${shortHash(lock)}\n`);
  log(`server: ${wanted.size} mods (${downloaded} downloaded), NeoForge ${lock.neoforge}`);
  return out;
}

/** Every file under `dir`, as paths relative to it. */
async function filesUnder(dir: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await filesUnder(dir, r)));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

/**
 * docs/42 T6: on the test server, modpack/test-overlay/ goes over dist/server/ at the end of the build: what the test
 * instance must have differently from live (BlueMap off, voice chat on a port nothing forwards). Run only when
 * TEST_MODE=1; the files are copied every time, because the server's build makes config/ afresh.
 */
export async function applyTestOverlay(paths: { dist: string; testOverlay: string }, log: (s: string) => void): Promise<string[]> {
  if (!(await exists(paths.testOverlay))) {
    log("test server: no modpack/test-overlay/, nothing laid over the server's files");
    return [];
  }
  const files = (await filesUnder(paths.testOverlay)).filter((f) => !f.endsWith(".md")).sort();
  const out = path.join(paths.dist, "server");
  for (const f of files) {
    await mkdir(path.dirname(path.join(out, f)), { recursive: true });
    await cp(path.join(paths.testOverlay, f), path.join(out, f));
  }
  log(`test server: laid ${files.length} file(s) from modpack/test-overlay/ over the server's: ${files.join(", ")}`);
  return files;
}

/** The texture pack everyone gets (villager skin etc.), as it sits in config.zip; the installer unpacks it into resourcepacks/. */
export const RESOURCE_PACK_ZIP = "deepslate-textures.zip";

/** config.zip: the config overrides for the Windows installer, plus resourcepacks/deepslate-textures.zip when modpack/resourcepack/ has a pack.mcmeta. */
export async function buildConfigZip(paths: { dist: string; config: string; resourcepack?: string }, log: (s: string) => void): Promise<string | null> {
  if (!(await exists(paths.config))) return null;
  const out = path.join(paths.dist, "config.zip");
  const stage = path.join(paths.dist, ".config-stage");
  await rm(stage, { recursive: true, force: true });
  const entries: Array<{ dir?: string; file?: string; name: string }> = [];
  const notes: string[] = [];
  // The chosen logo becomes the game window's icon (Custom Window Title reads config/customwindowtitle/icon.png;
  // a power-of-two PNG with transparency). Without a logo the toml keeps icon = '' and Minecraft's own icon shows.
  const icon = path.join(paths.dist, "branding", "logo-64.png");
  if (await exists(icon)) {
    const cfg = path.join(stage, "config");
    await cp(paths.config, cfg, { recursive: true });
    await mkdir(path.join(cfg, "customwindowtitle"), { recursive: true });
    await cp(icon, path.join(cfg, "customwindowtitle", "icon.png"));
    const toml = path.join(cfg, "customwindowtitle-client.toml");
    if (await exists(toml)) await writeFile(toml, windowIcon(await readFile(toml, "utf8"), "customwindowtitle/icon.png"));
    entries.push({ dir: cfg, name: "config" });
    notes.push("the logo as the window icon");
  } else entries.push({ dir: paths.config, name: "config" });
  if (paths.resourcepack && (await exists(path.join(paths.resourcepack, "pack.mcmeta")))) {
    await mkdir(stage, { recursive: true });
    const pack = path.join(stage, RESOURCE_PACK_ZIP);
    // README.md in the folder is for whoever drops textures in, not for the game
    const files = await listFiles(paths.resourcepack);
    await zipDir(files.filter((f) => f !== "README.md").map((f) => ({ file: path.join(paths.resourcepack!, f), name: f })), pack);
    entries.push({ file: pack, name: `resourcepacks/${RESOURCE_PACK_ZIP}` });
    notes.push(`resourcepacks/${RESOURCE_PACK_ZIP} (${files.filter((f) => f.endsWith(".png")).length} textures)`);
  }
  await zipDir(entries, out);
  await rm(stage, { recursive: true, force: true });
  log(`config.zip from modpack/config${notes.length ? `, with ${notes.join(" and ")}` : ""}`);
  return out;
}

/** Every file under dir, as forward-slash paths relative to it, sorted. */
async function listFiles(dir: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const name of (await readdir(path.join(dir, rel))).sort()) {
    const r = rel ? `${rel}/${name}` : name;
    if ((await stat(path.join(dir, r))).isDirectory()) out.push(...(await listFiles(dir, r)));
    else out.push(r);
  }
  return out;
}

/**
 * Pure: Custom Window Title's `icon = '…'` line pointed at `file`.
 * modpack/config/customwindowtitle-client.toml gives the game window the name Deepslate Works (planner, 2026-10-01) and
 * this points its icon at the chosen logo. The mod (1.4.1) reads `key = 'value'` lines and nothing else: a `#` comment
 * line stops it loading and the game crashes at start (2026-10-02, Alex's PC), so the file carries no comments.
 */
export function windowIcon(toml: string, file: string): string {
  return /^icon\s*=/m.test(toml) ? toml.replace(/^icon\s*=.*$/m, `icon = '${file}'`) : `${toml.trimEnd()}\nicon = '${file}'\n`;
}

/** Pure: installer/VERSION's content, checked. */
export function readVersionFile(text: string): string {
  const v = text.trim();
  if (!/^\d{1,4}(\.\d{1,4}){1,3}$/.test(v)) throw new Error(`installer/VERSION: "${v.slice(0, 40)}" is not a version`);
  return v;
}

/** Pure: the script with `$InstallerVersion = "<v>"` (the comment after it kept). */
export function stampInstallerVersion(ps1: string, v: string): string {
  if (!/^\$InstallerVersion\s*=\s*"[^"]*"/m.test(ps1)) throw new Error("$InstallerVersion not found to stamp");
  return ps1.replace(/^(\$InstallerVersion\s*=\s*)"[^"]*"/m, `$1"${v}"`);
}

/** Pure: the PowerShell bridge's version against the app's (installer/VERSION): older, or the bridge never hands over. */
export function checkBridge(bridge: string | null, app: string): void {
  if (!bridge) throw new Error("DeepslateWorks.ps1: $InstallerVersion not found");
  const parse = (v: string) => v.split(".").map(Number);
  const [a, b] = [parse(bridge), parse(app)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0, y = b[i] ?? 0;
    if (x !== y) { if (x < y) return; break; }
  }
  throw new Error(`DeepslateWorks.ps1 is ${bridge}, not older than the app's ${app} (installer/VERSION): the bridge would never offer the exe`);
}

/** The version a script calls itself: `$InstallerVersion = "1.4.0"`. */
export { installerVersion } from "./script-version";

export async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/**
 * The files in installer.zip (docs/07, installer 1.5.0): the one script, the bootstrap that puts it in place, a note,
 * and install.ps1.
 * install.ps1 is a byte-for-byte copy of the stamped DeepslateWorks.ps1 and exists ONLY so that 1.4.x copies can
 * update themselves: their update step takes "Setup.bat" and "install.ps1" out of the zip by those names (installer
 * 1.5.3, docs/07). Remove it once no report from a 1.4.x installer has arrived for 30 days.
 */
export const INSTALLER_ZIP_FILES = ["Setup.bat", "DeepslateWorks.ps1", "README.txt", "install.ps1"] as const;
export const INSTALLER_SCRIPT = "DeepslateWorks.ps1";
/** The name 1.4.x looks for in the zip; see INSTALLER_ZIP_FILES. */
export const INSTALLER_BRIDGE = "install.ps1";

/**
 * installer.zip: Setup.bat + DeepslateWorks.ps1 (with the site's address and the pack version stamped in) + README, and
 * the same script again as install.ps1 for 1.4.x copies. The zip's SHA-256 is what 1.4.x checks, so it stays the zip's.
 * dist/DeepslateWorks.ps1: the same stamped script on its own, which an installed copy fetches to update itself.
 * installer.json next to them: the version, the zip's SHA-256 and the script's, which the mod list passes on so that
 * an installed copy can check what it fetched (docs/07 "Updates").
 */
export async function buildInstaller(m: Manifest, lock: LockFile, paths: { dist: string; installer: string }, portalUrl: string, log: (s: string) => void): Promise<string> {
  const stage = path.join(paths.dist, "_installer");
  await rm(stage, { recursive: true, force: true });
  await mkdir(stage, { recursive: true });
  const ps1 = await readFile(path.join(paths.installer, INSTALLER_SCRIPT), "utf8");
  // installer/VERSION is the one place the app's version is written (planner, 2026-10-01). From 3.0 the app is
  // DeepslateWorks.exe (its csproj and CI read the file); the script is the last PowerShell version, the bridge that
  // moves a 2.x PC over, and keeps the version written in it. It must stay older than the exe, or it never offers it.
  checkBridge(installerVersion(ps1), readVersionFile(await readFile(path.join(paths.installer, "VERSION"), "utf8")));
  const stamped = ps1
    .replace(/^\$PortalUrl\s*=.*$/m, `$PortalUrl = "${portalUrl}"`)
    .replace(/^\$PackName\s*=.*$/m, `$PackName = "${m.name}"`)
    .replace(/^\$PackVersion\s*=.*$/m, `$PackVersion = "${m.version}+${shortHash(lock)}"`);
  if (stamped === ps1) throw new Error(`${INSTALLER_SCRIPT}: config block not found to stamp`);
  const version = installerVersion(stamped);
  if (!version) throw new Error(`${INSTALLER_SCRIPT}: $InstallerVersion not found`);
  await writeFile(path.join(stage, INSTALLER_SCRIPT), stamped);
  await writeFile(path.join(stage, INSTALLER_BRIDGE), stamped);
  for (const f of INSTALLER_ZIP_FILES) {
    if (f === INSTALLER_SCRIPT || f === INSTALLER_BRIDGE) continue;
    // README.txt names the site, which is not in the repository: {PORTAL_URL} is stamped like the script's config
    if (f === "README.txt") await writeFile(path.join(stage, f), (await readFile(path.join(paths.installer, f), "utf8")).replaceAll("{PORTAL_URL}", portalUrl));
    else await cp(path.join(paths.installer, f), path.join(stage, f));
  }
  const script = path.join(paths.dist, INSTALLER_SCRIPT);
  await writeFileWhole(script, stamped);
  const out = path.join(paths.dist, "installer.zip");
  await zipDir([{ dir: stage, name: false as unknown as string }], out);
  await rm(stage, { recursive: true, force: true });
  const sha256 = await sha256File(out);
  const { size } = await stat(out);
  const scriptInfo = { sha256: await sha256File(script), size: (await stat(script)).size };
  const exe = await takeCiExe(paths.dist, log);
  await writeFileWhole(path.join(paths.dist, "installer.json"), `${JSON.stringify({ version, sha256, size, script: scriptInfo, exe, builtAt: new Date().toISOString() }, null, 2)}\n`);
  log(`installer.zip stamped with ${portalUrl} and version ${m.version}+${shortHash(lock)}`);
  log(`installer ${version}: zip sha256 ${sha256}, ${INSTALLER_SCRIPT} sha256 ${scriptInfo.sha256}`);
  return out;
}

/** Where the stack's installer step puts the app CI built (3.0): DeepslateWorks.exe, its .sha256 and VERSION, from the image ghcr.io/<owner>/deepslate-installer. */
export const CI_EXE_DIR = "ci";
export const EXE_NAME = "DeepslateWorks.exe";

/**
 * Deepslate Works 3.0 (docs/07): the exe is built and tested by CI on a windows runner, never here. The stack's
 * installer step copies it out of its image into dist/ci/; this checks it against the checksum CI wrote and its VERSION, and publishes it as
 * dist/DeepslateWorks.exe, described in installer.json as `exe`. No exe there (or one that does not check out): `exe`
 * is null, and the site hands out the PowerShell installer as before. The exe is never changed here: no stamping, the
 * site's address is built in (installer.yml), so the checksum CI made is the one every PC checks.
 */
export async function takeCiExe(dist: string, log: (s: string) => void): Promise<{ version: string; sha256: string; size: number } | null> {
  const dir = path.join(dist, CI_EXE_DIR);
  const out = path.join(dist, EXE_NAME);
  const drop = async (why: string) => {
    log(`DeepslateWorks.exe not published: ${why}`);
    await rm(out, { force: true });
    return null;
  };
  try {
    await stat(path.join(dir, EXE_NAME));
  } catch {
    return drop("no exe from CI in dist/ci (deploy.sh puts it there)");
  }
  const version = (await readFile(path.join(dir, "VERSION"), "utf8").catch(() => "")).trim();
  if (!/^\d{1,4}(\.\d{1,4}){1,3}$/.test(version)) return drop("dist/ci/VERSION is missing or not a version");
  const claimed = (await readFile(path.join(dir, `${EXE_NAME}.sha256`), "utf8").catch(() => "")).trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  const sha256 = await sha256File(path.join(dir, EXE_NAME));
  if (claimed !== sha256) return drop(`its checksum ${sha256.slice(0, 12)}... is not the one CI wrote (${claimed.slice(0, 12) || "none"})`);
  const head = (await readFile(path.join(dir, EXE_NAME))).subarray(0, 2).toString("latin1");
  if (head !== "MZ") return drop("it is not a Windows program");
  await cp(path.join(dir, EXE_NAME), `${out}.tmp`);
  await rename(`${out}.tmp`, out);
  const { size } = await stat(out);
  log(`DeepslateWorks.exe ${version}: sha256 ${sha256}, ${(size / 1048576).toFixed(2)} MB`);
  return { version, sha256, size };
}
