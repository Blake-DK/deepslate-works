import type { Amp } from "../amp/client.js";
import type { ConsoleTail } from "../amp/console.js";
import { runAction } from "../actions/run.js";
import type { ActionCtx } from "../actions/registry.js";
import { audit } from "../audit.js";
import { ALL_MAPS, MapWatch, mapOf, rendered } from "./map.js";

// Pre-generation (chunky), as a mode on Admin → Server (planner, 2026-09-29).
//
//   off    nothing generates, and nothing starts by itself
//   empty  chunky carries on whenever the server is empty and pauses as soon as anyone joins;
//          optionally only inside a window of the day, optionally for so many hours of generating at most
//   now    runs whoever is playing, for so many hours or until the area is done
//
// What a mode does is one of: generate (chunky), render the map (BlueMap), or the one after the other. The
// render step asks BlueMap to bring the overworld's map up to date inside the area, keeps the server awake
// like the generating does, asks BlueMap every half minute where it stands, and ends when BlueMap has said
// twice running that the map is updated. It pauses by stopping BlueMap's render threads (`bluemap stop`):
// when somebody joins and the mode is "when nobody's online", or, with the mode "now", while somebody is on
// and the server lags. BlueMap remembers "stopped" over a restart, so whatever this stops it starts again.
//
// While a mode is due, AMP's sleep mode is switched off, and put back as it was when the mode ends. If AMP does
// not let the portal do that, the mode refuses to start.
//
// What this never does: start the server, or end its process. A server that is asleep or stopped stays so, and
// the pre-generation carries on at the next start somebody else makes. Before the api stops or restarts the
// server for any reason, a running pre-generation is paused and the save is waited for (`quiesce`).
//
// (For two hours on 2026-09-29 this worked in rounds around AMP's sleep, waking the server itself and ending a
// stop that hung. That is gone: a stop in the middle of generating is what hung the server that morning.)
//
// Several worlds are generated two at a time (AT_ONCE), in the order of the plan: four at once (with BlueMap rendering
// the new land) ran the server out of memory on 2026-10-31 at 03:47, with 6 GB. With Streams Reflowing each world's
// task spends most of its time waiting and the cores stay idle (spark, 2026-10-31): two tasks side by side generate
// about twice as much (measured 2026-11-01, live and test at once), on 10 GB since 2026-10-31.

/** How many worlds' tasks run side by side. */
export const AT_ONCE = 2;

export const SLEEP_NODE = "MinecraftModule.Limits.SleepMode";
export const SLEEP_DELAY_NODE = "MinecraftModule.Limits.SleepDelayMinutes";
export const SLEEP_PERMISSION = "Settings.MinecraftModule.Limits.SleepMode";
export const PLAN_KEY = "_pregen";

export type PregenState = {
  status: "none" | "running" | "paused" | "finished" | "cancelled";
  world: string | null;
  chunks: number | null;
  percent: number | null;
  eta: string | null;
  rate: number | null;
  at: string | null;
  /** The chunk chunky was last at (chunk coordinates), while it runs. */
  current: { x: number; z: number } | null;
};

export type PregenEvent =
  | { type: "pregen"; what: "running"; world: string; chunks: number; percent: number; eta: string | null; rate: number | null; current?: { x: number; z: number } | null }
  | { type: "pregen"; what: "started" | "continued" | "paused" | "stopped" | "cancelled"; world: string | null }
  | { type: "pregen"; what: "finished"; world: string; chunks: number | null }
  | { type: "pregen"; what: "none-left" }
  | { type: "pregen"; what: "none-running" };

export const NONE: PregenState = { status: "none", world: null, chunks: null, percent: null, eta: null, rate: null, at: null, current: null };

/** Pure: the state after chunky has said something. */
export function nextPregen(s: PregenState, e: PregenEvent, at: Date): PregenState {
  const when = at.toISOString();
  switch (e.what) {
    case "running":
      return { status: "running", world: e.world, chunks: e.chunks, percent: e.percent, eta: e.eta, rate: e.rate, at: when, current: e.current ?? null };
    case "started":
      return { ...NONE, status: "running", world: e.world, chunks: 0, percent: 0, at: when };
    case "continued":
      return { ...s, status: "running", world: e.world ?? s.world, at: when };
    case "paused":
    case "stopped": // what chunky says when the server stops under it: the task is kept, as with a pause
      return s.status === "finished" || s.status === "cancelled" || s.status === "none" ? s : { ...s, status: "paused", eta: null, rate: null, at: when };
    case "cancelled":
      return { ...NONE, status: "cancelled", at: when };
    case "finished":
      return { status: "finished", world: e.world, chunks: e.chunks ?? s.chunks, percent: 100, eta: null, rate: null, at: when, current: null };
    case "none-left":
      // asked to carry on and there is nothing: the area it had is done (chunky forgets finished tasks). Only ever
      // the answer to `chunky continue`, which the portal sends for an area it has handed over already.
      return s.status === "cancelled" || s.status === "finished" ? s : { ...s, status: "finished", percent: 100, eta: null, rate: null, at: when };
    case "none-running":
      // chunky has no task going (or the server has just started: chunky never carries on by itself). A task that
      // was running ended without a word, as in an out-of-memory crash (2026-10-31): it is kept, as with a pause.
      return s.status === "running" ? { ...s, status: "paused", eta: null, rate: null, at: when } : s;
  }
}

/** What chunky last said. Old lines count too: after a restart of api the page should still say where it stands. */
export class PregenWatch {
  state: PregenState = NONE;
  /**
   * The same, world by world: chunky keeps one task per world. A line that names no world is about every task,
   * except "No tasks to continue." after `chunky continue <world>`, which is about the world that was asked for.
   */
  worlds: Record<string, PregenState> = {};
  /** The world of the last `chunky continue <world>`; null after a `chunky continue` for every world. */
  asked: string | null = null;
  /** When the game last said "Saved the game". */
  savedAt = 0;

  constructor(private readonly tail: ConsoleTail, private readonly now: () => number = () => Date.now()) {}

  start() {
    this.tail.on((e, info) => {
      // A server that has started has no task going: whatever was running before it went down is paused.
      const ev: PregenEvent | null = e.type === "pregen" ? e : e.type === "started" ? { type: "pregen", what: "none-running" } : null;
      if (ev) {
        const at = new Date(this.now());
        const own = "world" in ev ? ev.world : null;
        const w = own ?? (ev.what === "none-left" ? this.asked : null);
        if (own || !w || !this.state.world || this.state.world === w) this.state = nextPregen(this.state, ev, at);
        if (w) this.worlds[w] = nextPregen(this.worlds[w] ?? NONE, ev, at);
        else for (const k of Object.keys(this.worlds)) this.worlds[k] = nextPregen(this.worlds[k]!, ev, at);
      }
      if (e.type === "line" && !info.replay && /^Saved the game$/.test(e.text.trim())) this.savedAt = this.now();
    });
  }
}

// ---- the plan ------------------------------------------------------------------------------------------

/** `world`: the dimension; absent = the main world (every plan saved before 2026-10-05). */
export type Area = { x: number; z: number; radius: number; world?: string };
export const worldOf = (a: Area) => a.world ?? "minecraft:overworld";
export type Window = { from: string; to: string }; // "02:00", "08:00", UK time; may run over midnight

export type What = "generate" | "render" | "both";

export type PregenPlan =
  | {
      mode: "off";
      area: Area | null;
      also?: Area[];
      /** BlueMap's render threads were stopped from here and are owed a start. */
      mapStopped?: boolean;
      /** The worlds whose turn had not come yet: chunky has no task for them, so they are begun, not carried on, when it is turned on again. */
      unhanded?: string[];
    }
  | {
      mode: "empty" | "now";
      what: What;
      area: Area;
      /** More areas, each in another world, generated beside `area`, AT_ONCE at a time in this order (absent in plans before 2026-10-30). */
      also?: Area[];
      /** The worlds of `also` not handed to chunky yet. */
      alsoFresh?: string[];
      window: Window | null; // "empty" only
      capHours: number | null; // hours of generating; null = until the area is done
      ranMs: number; // generating time so far
      since: string;
      by: string | null;
      /** True while the area has not been handed to chunky yet. */
      fresh: boolean;
      /** AMP's sleep mode as it was before this switched it off; null while it has not been touched. */
      sleepWas: boolean | null;
      /** When BlueMap was asked to bring the map up to date; null while it has not been. */
      mapAsked: string | null;
      /** BlueMap's render threads are stopped from here (a pause) and are owed a start. */
      mapStopped: boolean;
      /** The maps are deleted first and rendered anew, all of what exists; without it, what has changed inside the area. */
      purge: boolean;
      /** Asked again after a restart of a purge: every map brought up to date as a whole, the maps not deleted again. */
      wholeMaps?: boolean;
    };

export type Phase = "generate" | "render" | "done";

/** Pure: what is in hand. Generating comes first; the map is rendered from what has been generated. */
export function phase(what: What, pregen: PregenState["status"], mapDone: boolean): Phase {
  if (what !== "render" && pregen !== "finished") return "generate";
  if (what !== "generate" && !mapDone) return "render";
  return "done";
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutes = (hhmm: string) => {
  const m = HHMM.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Pure: "14:05" in UK time. */
export function ukClock(at: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hour12: false }).format(at).replace(/^24/, "00");
}

/** Pure: is the time of day inside the window? From 22:00 to 06:00 runs over midnight; from and to the same is all day. */
export function inWindow(w: Window | null, clock: string): boolean {
  if (!w) return true;
  const [from, to, now] = [minutes(w.from), minutes(w.to), minutes(clock)];
  if (from === null || to === null || now === null) return false;
  if (from === to) return true;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

export type Due = "yes" | "window" | "cap" | "done";

/** Pure: should it be generating, as far as the plan goes? */
export function due(plan: Exclude<PregenPlan, { mode: "off" }>, pregen: PregenState["status"], at: Date, mapDone = false): Due {
  if (phase(plan.what, pregen, mapDone) === "done") return "done";
  if (plan.capHours !== null && plan.ranMs >= plan.capHours * 3_600_000) return "cap";
  if (plan.mode === "empty" && !inWindow(plan.window, ukClock(at))) return "window";
  return "yes";
}

export type Step =
  | "off:done" // the area is finished: the mode ends
  | "off:cap" // the hours are up: the mode ends
  | "idle:window" // outside the window: paused, sleep as it was
  | "idle:server" // the server is not running: nothing is started
  | "pause:playing" // somebody is on and the mode is "when nobody's online"
  | "pause:sleep" // sleep could not be switched off and AMP is about to put the server to sleep
  | "pause:lag" // rendering, somebody is on and the server is slow
  | "run" // generating
  | "render";

export type View = { serverRunning: boolean; online: number; pregen: PregenState["status"]; at: Date; sleepOff: boolean; emptyForMs: number | null; sleepDelayMin: number; mapDone: boolean; lag: boolean };

/** Below this the server counts as slow, and from the second on as well again. */
export const LAG_TPS = 15;
export const FINE_TPS = 18;

/** Pure: what to do now. Never "start the server", never "end it". */
export function step(plan: Exclude<PregenPlan, { mode: "off" }>, v: View): Step {
  const d = due(plan, v.pregen, v.at, v.mapDone);
  if (d === "done") return "off:done";
  if (d === "cap") return "off:cap";
  if (d === "window") return "idle:window";
  if (!v.serverRunning) return "idle:server";
  if (plan.mode === "empty" && v.online > 0) return "pause:playing";
  if (phase(plan.what, v.pregen, v.mapDone) === "render") {
    // BlueMap puts its work down by itself when the server stops: a sleep that could not be switched off is accepted as it comes.
    return v.online > 0 && v.lag ? "pause:lag" : "render";
  }
  // Sleep is still on (the permission was taken away, or the write did not take): pause in good time, accept the
  // sleep, carry on at the next start.
  if (!v.sleepOff && v.online === 0 && v.emptyForMs !== null && v.emptyForMs >= Math.max(1, v.sleepDelayMin - 2) * 60_000) return "pause:sleep";
  return "run";
}

/** Every area of a plan, in the order they are generated: the first, then the others. */
export const areasOf = (p: PregenPlan): Area[] => (p.area ? [p.area, ...(p.also ?? [])] : []);

/** Pure: "107:12:52" for so many seconds, as chunky writes its estimate. */
export function clockOf(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Pure: one state for several worlds' tasks. Running while any runs, finished when all are; chunks added up, the
 * percentage of all their chunks, the rates added up, and the estimate: every chunk still to do (the worlds waiting
 * their turn too) at the rate of all together. Without that, the longest estimate of the tasks running; until
 * 2026-11-01 it was only ever that, and said 107 hours with 184 to go.
 */
export function combine(states: PregenState[], totals: number[]): PregenState {
  if (states.length === 1) return states[0]!;
  const st = states.map((x) => x.status);
  const status: PregenState["status"] = st.includes("running") ? "running" : st.every((x) => x === "finished") ? "finished" : st.includes("paused") ? "paused" : st.every((x) => x === "cancelled") ? "cancelled" : st.some((x) => x !== "none") ? "paused" : "none";
  const known = states.some((x) => x.chunks !== null);
  const chunks = known ? states.reduce((n, x, i) => n + (x.status === "finished" ? (x.chunks ?? totals[i]!) : (x.chunks ?? 0)), 0) : null;
  const total = totals.reduce((a, b) => a + b, 0);
  const rates = states.filter((x) => x.status === "running" && x.rate !== null).map((x) => x.rate!);
  const secs = (eta: string) => eta.split(":").reduce((n, p) => n * 60 + Number(p), 0);
  const etas = states.filter((x) => x.status === "running" && x.eta).map((x) => x.eta!);
  const at = states.map((x) => x.at).filter((x): x is string => x !== null).sort().at(-1) ?? null;
  const rate = rates.length ? rates.reduce((a, b) => a + b, 0) : null;
  const longest = etas.length ? etas.reduce((a, b) => (secs(b) > secs(a) ? b : a)) : null;
  return {
    status,
    world: null,
    chunks,
    percent: status === "finished" ? 100 : chunks !== null && total > 0 ? Math.min(100, Math.round((chunks / total) * 10_000) / 100) : null,
    eta: longest !== null && rate && chunks !== null && total > chunks ? clockOf((total - chunks) / rate) : longest,
    rate,
    at,
    current: states.find((x) => x.status === "running" && x.current)?.current ?? null,
  };
}

export const sameArea = (a: Area | null, b: Area | null) => Boolean(a && b && a.x === b.x && a.z === b.z && a.radius === b.radius && (a.world ?? "minecraft:overworld") === (b.world ?? "minecraft:overworld"));

/** Pure: chunks in a square of that radius, as chunky counts them. */
export function chunksIn(radius: number): number {
  const side = Math.ceil((2 * radius) / 16) + 1;
  return side * side;
}

export type PlanStore = { load(): Promise<PregenPlan>; save(p: PregenPlan): Promise<void> };
export type SleepState = { node: string; permission: string; allowed: boolean | null; on: boolean | null; delayMin: number | null; checkedAt: string | null; problem: string | null };

export class Refused extends Error {
  constructor(readonly code: "sleep_permission" | "validation", message: string) {
    super(message);
  }
}

const AGAIN_MS = 45_000;
/** chunky says where it stands every 10 s (`chunky quiet 10`): a running task that has said nothing for this long is asked about. */
const QUIET_MS = 3 * 60_000;
const MAP_ASK_MS = 30_000;
/** An answer of BlueMap's counts when it is this old (all its lines are in) and was given this long after the map was asked for. */
const MAP_SETTLE_MS = 3_000;
const MAP_AFTER_ASK_MS = 10_000;
const OFF: PregenPlan = { mode: "off", area: null };

/** `players`: how many AMP says are on. The larger of that and what the console has told counts: after a restart of api the console may not have told yet. */
export type Extra = { map?: MapWatch; tps?: () => number | null; players?: () => number | null };

export class Pregen {
  plan: PregenPlan = OFF;
  lastStep: Step | "off" = "off";
  sleep: SleepState = { node: SLEEP_NODE, permission: SLEEP_PERMISSION, allowed: null, on: null, delayMin: null, checkedAt: null, problem: null };
  private emptySince: number | null = null;
  private lastCommand = 0;
  private lastTick = 0;
  private inFlight = 0; // ticks under way: the interval's is skipped meanwhile, as Limbo.tick does
  private lastSave = 0;
  private sleepTried = -60_000;
  private timer: NodeJS.Timeout | null = null;
  readonly map: MapWatch;
  private readonly tps: () => number | null;
  private readonly players: () => number | null;
  private lag = false;
  private lastMapAsk = 0;
  private lastMapCommand = 0;
  /** The last list of BlueMap's that was looked at, and how many in a row have said "updated". */
  private listSeen = 0;
  private updatedInARow = 0;
  /** Was the server running at the last tick; null before the first (an api that has just started). */
  private wasRunning: boolean | null = null;

  constructor(
    private readonly amp: Amp,
    private readonly tail: ConsoleTail,
    readonly watch: PregenWatch,
    private readonly ctx: () => ActionCtx,
    private readonly store: PlanStore,
    private readonly log: (o: unknown, m: string) => void,
    private readonly now: () => number = () => Date.now(),
    private readonly wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
    extra: Extra = {},
  ) {
    this.map = extra.map ?? new MapWatch(tail, now);
    this.tps = extra.tps ?? (() => null);
    this.players = extra.players ?? (() => null);
  }

  async start() {
    const loaded = await this.store.load().catch(() => OFF);
    // anything that is not a plan as it is written today (an older shape, a broken row) is "off"; a plan from
    // before there was a render step is one that generates
    this.plan =
      loaded && (loaded.mode === "empty" || loaded.mode === "now") && loaded.area
        ? { ...loaded, what: loaded.what ?? "generate", mapAsked: loaded.mapAsked ?? null, mapStopped: loaded.mapStopped ?? false, purge: loaded.purge ?? false }
        : { mode: "off", area: loaded?.area ?? null, ...(loaded?.area && loaded.also?.length ? { also: loaded.also } : {}), ...(loaded?.mapStopped ? { mapStopped: true } : {}), ...(loaded?.area && loaded.mode === "off" && loaded.unhanded?.length ? { unhanded: loaded.unhanded } : {}) };
    this.lastTick = this.now();
    this.timer = setInterval(() => {
      if (this.inFlight === 0) void this.tick().catch((err) => this.log({ err: String(err) }, "pregen tick failed"));
    }, 10_000);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Where the plan's chunky tasks stand: the one task, or every world's together. */
  status(): PregenState {
    const areas = areasOf(this.plan);
    if (areas.length <= 1) return this.watch.state;
    return combine(areas.map((a) => this.watch.worlds[worldOf(a)] ?? NONE), areas.map((a) => chunksIn(a.radius)));
  }

  /** Is chunky generating: what it last said, or any world of the plan. */
  private anyRunning(): boolean {
    return this.watch.state.status === "running" || this.status().status === "running";
  }

  /** What AMP says about its sleep mode and about what the portal may do to it. Reads only. */
  async lookAtSleep(): Promise<SleepState> {
    const checkedAt = new Date(this.now()).toISOString();
    try {
      const [allowed, mode, delay] = await Promise.all([
        this.amp.hasPermission ? this.amp.hasPermission(SLEEP_PERMISSION) : this.amp.call<unknown>("Core", "CurrentSessionHasPermission", { PermissionNode: SLEEP_PERMISSION }),
        this.amp.call<{ CurrentValue?: unknown }>("Core", "GetConfig", { node: SLEEP_NODE }),
        this.amp.call<{ CurrentValue?: unknown } | null>("Core", "GetConfig", { node: SLEEP_DELAY_NODE }).catch(() => null),
      ]);
      this.sleep = {
        node: SLEEP_NODE,
        permission: SLEEP_PERMISSION,
        allowed: allowed === true,
        on: typeof mode?.CurrentValue === "boolean" ? mode.CurrentValue : null,
        delayMin: typeof delay?.CurrentValue === "number" ? delay.CurrentValue : null,
        checkedAt,
        problem: null,
      };
    } catch (e) {
      this.sleep = { ...this.sleep, allowed: null, checkedAt, problem: e instanceof Error ? e.message : String(e) };
    }
    return this.sleep;
  }

  private async setSleep(on: boolean): Promise<boolean> {
    const r = await this.amp.call<{ Status?: boolean; Reason?: string } | null>("Core", "SetConfig", { node: SLEEP_NODE, value: on ? "true" : "false" }).catch((e) => ({ Status: false, Reason: String(e) }));
    const after = await this.lookAtSleep();
    const ok = after.on === on;
    if (!ok) this.sleep = { ...after, problem: (r && typeof r === "object" && r.Reason) || "AMP did not change the setting" };
    this.log({ on, ok, reason: ok ? undefined : this.sleep.problem }, "AMP sleep mode");
    return ok;
  }

  async turnOn(input: { mode: "empty" | "now"; what?: What; purge?: boolean; area: Area; also?: Area[]; window: Window | null; capHours: number | null }, by: string | null) {
    const what = input.what ?? "generate";
    const purge = input.purge === true && what !== "generate";
    const s = await this.lookAtSleep();
    if (s.allowed !== true) {
      await audit({ userId: by, action: "world.pregenOn", params: { mode: input.mode, what, refused: "sleep_permission" }, result: "DENIED", detail: s.problem });
      throw new Refused(
        "sleep_permission",
        s.allowed === null
          ? `Not turned on: AMP could not be asked whether the portal may switch sleep mode off (${s.problem ?? "no answer"}).`
          : `Not turned on: AMP does not let the portal switch sleep mode off, and without that the server is put to sleep in the middle of generating. In the instance's own panel, give the role of the user "webapp" the permission Settings → MinecraftModule → Limits → SleepMode (${SLEEP_PERMISSION}). The portal sees a new permission only from its next start: Redeploy the stack, then turn this on again.`,
      );
    }
    const also = (input.also ?? []).filter((a) => worldOf(a) !== worldOf(input.area));
    if (new Set(also.map(worldOf)).size !== also.length) throw new Refused("validation", "One area per world.");
    const was = this.plan;
    const wasAreas = areasOf(was);
    const gen = what !== "render";
    // An area chunky has that this plan does not want (another radius, or a world left out): called off first, all
    // of chunky at once when none of what it has is kept. Rendering alone leaves chunky and what it has as they are.
    const drop = gen ? wasAreas.filter((b) => ![input.area, ...also].some((a) => sameArea(a, b))) : [];
    const st = (w: string) => this.watch.worlds[w]?.status ?? (wasAreas.length <= 1 ? this.watch.state.status : "none");
    // a world whose turn had not come has no task of chunky's yet (worlds take turns since 2026-10-31)
    const unhanded = new Set(was.mode === "off" ? (was.unhanded ?? []) : [...(was.fresh ? [worldOf(was.area)] : []), ...(was.alsoFresh ?? [])]);
    const isFresh = (a: Area) => gen && (!wasAreas.some((b) => sameArea(a, b)) || unhanded.has(worldOf(a)) || ["finished", "cancelled"].includes(st(worldOf(a))));
    if (was.mode !== "off") await this.turnOff("asked", by);
    // A world the portal has no area for may still have a task of chunky's own (started on the console, or left from
    // before: 2026-10-30, a main-world task of radius 10,000 from early October). A start there would ask chunky's
    // "confirm" and the next "continue" would carry the old task on: it is called off first.
    const unknown = gen ? [input.area, ...also].filter((a) => !wasAreas.some((b) => worldOf(b) === worldOf(a))) : [];
    if (this.tail.state === 20) {
      const all = drop.length > 0 && drop.length === wasAreas.length;
      if (all) await runAction(this.amp, this.ctx(), "world.pregenCancel", {}, by);
      else for (const b of [...drop, ...unknown]) await runAction(this.amp, this.ctx(), "world.pregenCancelWorld", { world: worldOf(b) }, by);
    }
    const fresh = isFresh(input.area);
    const alsoFresh = also.filter(isFresh).map(worldOf);
    if (fresh) {
      this.watch.state = NONE;
      this.watch.worlds[worldOf(input.area)] = NONE;
    }
    for (const w of alsoFresh) this.watch.worlds[w] = NONE;
    this.wasRunning = this.tail.state === 20; // turning it on is not a server coming up
    this.plan = { mode: input.mode, what, area: input.area, window: input.mode === "empty" ? input.window : null, capHours: input.capHours, ranMs: 0, since: new Date(this.now()).toISOString(), by, fresh, sleepWas: null, mapAsked: null, mapStopped: this.plan.mode === "off" && this.plan.mapStopped === true, purge, ...(also.length ? { also, alsoFresh } : {}) };
    this.lastCommand = 0;
    this.lastMapCommand = 0;
    this.lastMapAsk = 0;
    this.updatedInARow = 0;
    await this.store.save(this.plan);
    await audit({ userId: by, action: "world.pregenOn", params: { mode: input.mode, what, purge, ...input.area, ...(also.length ? { also, alsoFresh } : {}), window: input.window, capHours: input.capHours, newArea: fresh }, result: "OK" });
    await this.tick();
  }

  async turnOff(reason: "asked" | "cap" | "done", by: string | null = null) {
    const was = this.plan;
    if (was.mode === "off") return;
    const paused = await this.pause();
    // BlueMap goes back to rendering by itself, as it does on any day. If the server is not there to be told, it is told at its next start.
    const owed = was.mapStopped && !(await this.mapThreads(true));
    if (was.sleepWas !== null) await this.setSleep(was.sleepWas);
    const map = this.map.state.maps[mapOf(was.area?.world)];
    const st = this.status();
    const inHand = phase(was.what, st.status, reason === "done");
    const unhanded = reason === "done" ? [] : [...(was.fresh ? [worldOf(was.area)] : []), ...(was.alsoFresh ?? [])];
    this.plan = { mode: "off", area: reason === "done" ? null : was.area, ...(reason !== "done" && was.also?.length ? { also: was.also } : {}), ...(owed ? { mapStopped: true } : {}), ...(unhanded.length ? { unhanded } : {}) };
    this.lastStep = "off";
    await this.store.save(this.plan);
    await audit({
      userId: by,
      action: "world.pregenOff",
      params: { reason, what: was.what, phase: inHand, percent: st.percent, chunks: st.chunks, ...(was.also?.length ? { worlds: areasOf(was).map(worldOf) } : {}), mapPercent: map?.percent ?? null, mapWaiting: map?.pending ?? null, radius: was.area.radius, sleepRestored: was.sleepWas },
      result: paused ? "OK" : "FAILED",
    });
  }

  /** Stop, and make chunky forget where it got to. */
  async cancel(by: string | null) {
    const what = this.plan.mode === "off" ? "generate" : this.plan.what;
    await this.turnOff("asked", by);
    if (what !== "render" && this.tail.state === 20) await runAction(this.amp, this.ctx(), "world.pregenCancel", {}, by);
    this.plan = { mode: "off", area: null, ...(this.plan.mode === "off" && this.plan.mapStopped ? { mapStopped: true } : {}) };
    await this.store.save(this.plan);
  }

  /** BlueMap's render threads, on or off. False when the server is not running to be told. */
  private async mapThreads(on: boolean): Promise<boolean> {
    if (this.tail.state !== 20) return false;
    return (await runAction(this.amp, this.ctx(), on ? "map.start" : "map.stop", {}, null)).ok;
  }

  /** Asks BlueMap where it stands. The answer comes through the console (status/map.ts). */
  private async askMap() {
    this.tail.hushMap(6_000);
    await runAction(this.amp, this.ctx(), "map.status", {}, null);
    await runAction(this.amp, this.ctx(), "map.list", {}, null);
  }

  /** True once BlueMap has said twice running, in answers given after it was asked for the map, that the map is updated. */
  private mapDone(now: number): boolean {
    const plan = this.plan;
    if (plan.mode === "off" || plan.mapAsked === null) return false;
    const s = this.map.state;
    const listAt = s.listAt ? Date.parse(s.listAt) : 0;
    if (s.lists !== this.listSeen && listAt >= Date.parse(plan.mapAsked) + MAP_AFTER_ASK_MS && now - listAt >= MAP_SETTLE_MS) {
      this.listSeen = s.lists;
      this.updatedInARow = areasOf(plan).every((a) => rendered(s, mapOf(a.world))) ? this.updatedInARow + 1 : 0;
    }
    return this.updatedInARow >= 2;
  }

  private async pause(): Promise<boolean> {
    if (this.tail.state !== 20 || !this.anyRunning()) return true;
    return (await runAction(this.amp, this.ctx(), "world.pregenPause", {}, null)).ok;
  }

  /**
   * Before the api stops or restarts the server, for whatever reason: a running pre-generation is paused and the
   * save is waited for (a minute at most). A stop in the middle of generating hung the server at "Saving worlds".
   */
  async quiesce(): Promise<{ paused: boolean; saved: boolean }> {
    if (this.tail.state !== 20 || !this.anyRunning()) return { paused: false, saved: true };
    const asked = this.now();
    const ok = (await runAction(this.amp, this.ctx(), "world.pregenPause", {}, null)).ok;
    for (let i = 0; ok && i < 60; i++) {
      if (this.watch.savedAt >= asked) return { paused: true, saved: true };
      await this.wait(1000);
    }
    this.log({ ok }, "pre-generation paused before a stop; the save was not seen to finish");
    return { paused: ok, saved: false };
  }

  /**
   * BlueMap's queued renders are gone (the server restarted, or BlueMap reloaded): the render step asks for the map
   * again at its next turn. A purge is not purged again: every map is brought up to date as a whole instead.
   */
  private async askMapAgain(why: string) {
    if (this.plan.mode === "off" || this.plan.what === "generate" || this.plan.mapAsked === null) return;
    this.plan = { ...this.plan, mapAsked: null, ...(this.plan.purge ? { purge: false, wholeMaps: true } : {}) };
    this.updatedInARow = 0;
    await this.store.save(this.plan);
    this.log({ why }, "the map is asked for again");
  }

  /** "Reload BlueMap's settings" (Admin → Server → Pre-generation): `bluemap reload`, then the map asked for again. */
  async reloadMap(by: string | null): Promise<boolean> {
    if (this.tail.state !== 20) return false;
    const ok = (await runAction(this.amp, this.ctx(), "map.reload", {}, by)).ok;
    if (ok) {
      this.lastMapCommand = this.now();
      await this.askMapAgain("BlueMap reloaded its settings");
    }
    return ok;
  }

  /** Called directly (turnOn, tests) it always runs; only the interval steps aside for a tick that is under way. */
  async tick() {
    this.inFlight++;
    try {
      return await this.round();
    } finally {
      this.inFlight--;
    }
  }

  private async round() {
    const now = this.now();
    const dt = Math.max(0, Math.min(60_000, now - this.lastTick));
    this.lastTick = now;
    const running = this.tail.state === 20;
    const online = Math.max(this.tail.online.size, running ? (this.players() ?? 0) : 0);
    if (!running || online > 0) this.emptySince = null;
    else this.emptySince ??= now;
    // A server that has just come up (or an api that has just started and finds it up) has lost BlueMap's queue of
    // renders: the map is asked for again. Until 2026-09-30 only a BlueMap that said "still loading" was asked
    // again, and a power cut left the render half done until somebody pressed Turn on again.
    const cameUp = running && this.wasRunning !== true;
    this.wasRunning = running;
    if (cameUp) await this.askMapAgain("the server came up");

    const tps = this.tps();
    if (tps !== null) this.lag = tps < LAG_TPS ? true : tps >= FINE_TPS ? false : this.lag;

    if (this.plan.mode === "off") {
      if (this.plan.mapStopped && running && now - this.lastMapCommand >= 15_000) {
        this.lastMapCommand = now;
        if (await this.mapThreads(true)) {
          this.plan = { mode: "off", area: this.plan.area, ...(this.plan.also?.length ? { also: this.plan.also } : {}), ...(this.plan.unhanded?.length ? { unhanded: this.plan.unhanded } : {}) };
          await this.store.save(this.plan);
        }
      }
      // Nobody has turned anything on: a pre-generation started by hand on the console is not left to meet AMP's sleep.
      if (running && online === 0 && this.anyRunning() && this.emptySince !== null && now - this.emptySince >= 3 * 60_000) {
        this.emptySince = null;
        await this.pause();
        await audit({ action: "world.pregenAutoPause", params: { percent: this.watch.state.percent, chunks: this.watch.state.chunks }, result: "OK" });
      }
      return;
    }
    const mapDone = this.mapDone(now);
    const st = this.status();
    const inHand = phase(this.plan.what, st.status, mapDone);
    if (st.status === "running" || (inHand === "render" && this.lastStep === "render" && running)) this.plan = { ...this.plan, ranMs: this.plan.ranMs + dt };
    const isDue = due(this.plan, st.status, new Date(now), mapDone) === "yes";

    // AMP's sleep: off while the mode is due, as it was otherwise.
    if (isDue && this.plan.sleepWas === null) {
      const s = await this.lookAtSleep();
      if (s.on === false) this.plan = { ...this.plan, sleepWas: false };
      else if (s.on === true && s.allowed === true && (await this.setSleep(false))) this.plan = { ...this.plan, sleepWas: true };
      if (this.plan.sleepWas !== null) await this.store.save(this.plan);
    } else if (!isDue && this.plan.sleepWas !== null) {
      // docs/31 B-42: forgotten only once AMP has taken it; a call that failed is tried again, once a minute
      if (now - this.sleepTried >= 60_000) {
        this.sleepTried = now;
        if (await this.setSleep(this.plan.sleepWas)) {
          this.plan = { ...this.plan, sleepWas: null };
          await this.store.save(this.plan);
        }
      }
    }
    if (now - this.lastSave >= 60_000) {
      this.lastSave = now;
      await this.store.save(this.plan);
    }

    const s = step(this.plan, { serverRunning: running, online, pregen: st.status, at: new Date(now), sleepOff: this.plan.sleepWas !== null && this.sleep.on === false, emptyForMs: this.emptySince === null ? null : now - this.emptySince, sleepDelayMin: this.sleep.delayMin ?? 5, mapDone, lag: this.lag });
    if (s !== this.lastStep) this.log({ step: s, online, percent: st.percent, map: this.map.state.maps[mapOf(this.plan.area?.world)] ?? null }, "pregen");
    this.lastStep = s;
    switch (s) {
      case "off:done":
        return this.turnOff("done");
      case "off:cap":
        return this.turnOff("cap");
      case "idle:server":
        return;
      case "idle:window":
      case "pause:playing":
      case "pause:sleep":
      case "pause:lag":
        if (this.anyRunning() && now - this.lastCommand >= 15_000) {
          this.lastCommand = now;
          await this.pause();
        }
        if (inHand === "render" && running && !this.plan.mapStopped && now - this.lastMapCommand >= 15_000) {
          this.lastMapCommand = now;
          if (await this.mapThreads(false)) {
            this.plan = { ...this.plan, mapStopped: true };
            await this.store.save(this.plan);
          }
        }
        return;
      case "render": {
        if (this.plan.mapStopped) {
          if (now - this.lastMapCommand < 15_000) return;
          this.lastMapCommand = now;
          if (!(await this.mapThreads(true))) return;
          this.plan = { ...this.plan, mapStopped: false };
          await this.store.save(this.plan);
        }
        // BlueMap was still loading when it was asked (a server start takes it half a minute): it is asked again.
        const loadingAt = this.map.state.loadingAt ? Date.parse(this.map.state.loadingAt) : 0;
        if (this.plan.mapAsked !== null && loadingAt >= Date.parse(this.plan.mapAsked) - 1_000) {
          this.plan = { ...this.plan, mapAsked: null };
          this.lastMapCommand = now;
          this.updatedInARow = 0;
          await this.store.save(this.plan);
          return;
        }
        if (this.plan.mapAsked === null) {
          if (now - this.lastMapCommand < 15_000 && this.lastMapCommand !== now) return;
          this.lastMapCommand = now;
          // Deleting a map makes BlueMap render it anew by itself, all of it, when the deleting is done.
          let ok = true;
          // another world than the main one: its own map only; "the whole map" and "delete the map" never reach the others from there
          const areas = areasOf(this.plan);
          const maps = [...new Set(areas.flatMap((a) => (worldOf(a) === "minecraft:overworld" ? ALL_MAPS : [mapOf(a.world)])))];
          if (this.plan.purge) for (const map of maps) ok = ok && (await runAction(this.amp, this.ctx(), "map.purge", { map }, this.plan.by)).ok;
          else if (this.plan.wholeMaps) for (const map of maps) ok = ok && (await runAction(this.amp, this.ctx(), "map.update", { map }, this.plan.by)).ok;
          else for (const { x, z, radius, world } of areas) ok = ok && (await runAction(this.amp, this.ctx(), "map.update", { map: mapOf(world), x, z, radius }, this.plan.by)).ok;
          if (!ok) return;
          this.updatedInARow = 0;
          this.plan = { ...this.plan, mapAsked: new Date(now).toISOString() };
          await this.store.save(this.plan);
        }
        if (now - this.lastMapAsk >= MAP_ASK_MS) {
          this.lastMapAsk = now;
          await this.askMap();
        }
        return;
      }
      case "run": {
        // AT_ONCE worlds side by side, in the plan's order: the first that are not finished have their turn, any other is paused.
        const areas = areasOf(this.plan);
        const of = (a: Area) => this.watch.worlds[worldOf(a)]?.status ?? (areas.length <= 1 ? this.watch.state.status : "none");
        const turns = areas.filter((a) => of(a) !== "finished").slice(0, AT_ONCE);
        if (!turns.length || now - this.lastCommand < AGAIN_MS) return;
        const others = areas.filter((a) => !turns.includes(a) && of(a) === "running").map(worldOf);
        const turn = turns.find((a) => of(a) !== "running");
        if (!turn && !others.length) {
          // A task that ended without a word (the server crashed under it) would otherwise be taken to run for ever.
          const quiet = turns.some((a) => {
            const said = this.watch.worlds[worldOf(a)]?.at ?? this.watch.state.at;
            return said !== null && now - Date.parse(said) >= QUIET_MS;
          });
          if (quiet) {
            this.lastCommand = now;
            await runAction(this.amp, this.ctx(), "world.pregenProgress", {}, null);
          }
          return;
        }
        this.lastCommand = now;
        for (const w of others) await runAction(this.amp, this.ctx(), "world.pregenPause", { world: w }, null);
        // One world is begun or carried on per round: "No tasks to continue." is read as the answer about the world asked for.
        if (!turn) return;
        const world = worldOf(turn);
        const fresh = turn === this.plan.area ? this.plan.fresh : (this.plan.alsoFresh ?? []).includes(world);
        if (fresh) {
          if (!(await runAction(this.amp, this.ctx(), "world.pregen", turn, this.plan.by)).ok) return;
          this.plan = turn === this.plan.area ? { ...this.plan, fresh: false } : { ...this.plan, alsoFresh: (this.plan.alsoFresh ?? []).filter((x) => x !== world) };
          await this.store.save(this.plan);
          return;
        }
        this.watch.asked = world;
        await runAction(this.amp, this.ctx(), "world.pregenContinue", { world }, null);
        return;
      }
    }
  }
}
