import { headers } from "next/headers";
import { requireOnboardedUser } from "@/server/auth/session";
import { getManifest, serverAddress } from "@/server/modpack/manifest";
import { distancesFor } from "modpack/schema";
import Link from "next/link";
import { getInstaller, getLock } from "@/server/modpack/lock";

const EXE = "DeepslateWorks.exe";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { buttonClasses } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { formatDate } from "@/lib/utils";
import { CopyButton } from "./copy-button";
import { canDownload } from "@/server/modpack/gate";
import { canSeeServer, getSettings } from "@/server/settings";
import { LaunchBanner } from "@/components/launch-banner";
import { MaintenanceBanner } from "@/components/maintenance-banner";
import { getMaintenance } from "@/server/settings";
import { isWindows, WINDOWS_ONLY } from "@/lib/platform";
import { getPlayInfo } from "@/server/play";
import { PlayButton } from "@/components/server/play-button";
import { VoteBanner } from "@/components/polls/vote-banner";
import { pendingFor } from "@/server/polls";
import { joinLine } from "@/lib/play";
import { clock } from "@/lib/utils";

export default async function InstallPage({ searchParams }: { searchParams: Promise<{ offline?: string }> }) {
  const user = await requireOnboardedUser();
  const { offline } = await searchParams;
  // Windows only (planner decision, 2026-09-29): any other browser gets one line and nothing else.
  if (!isWindows((await headers()).get("user-agent"))) {
    const name = (await getManifest()).name;
    return (
      <div className="space-y-4">
        <h2 className="text-xl font-semibold">Join the server</h2>
        <Alert tone="info">{WINDOWS_ONLY(name)}</Alert>
      </div>
    );
  }
  const [m, lock, installer, play, pending] = await Promise.all([getManifest(), getLock(), getInstaller(), getPlayInfo(user), pendingFor({ id: user.id, role: user.role })]);
  const version = lock ? `${m.version}+${lock.hash.slice(0, 8)}` : null;
  const [settings, maintenance] = await Promise.all([getSettings(), getMaintenance().catch(() => ({ on: false }))]);
  const admin = user.role === "ADMIN";
  const showServer = canSeeServer(user, settings);
  const gate = await canDownload(user);
  const ready = Boolean(lock && installer) && gate.ok;
  const exe = installer?.download === "DeepslateWorks.exe";
  const rd = distancesFor(m, user.pcTier).render; // the distance the installer sets (mods.json render_by_tier)

  if (!showServer) {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-xl font-semibold">Join the server</h2>
          <p className="mt-1 max-w-2xl text-muted-foreground">Not open yet. When it launches, this page turns into a one-click installer for Windows, and the server address appears here.</p>
        </div>
        {maintenance.on ? <MaintenanceBanner admin={false} /> : <LaunchBanner launchAt={settings.launchAt} admin={false} />}
        <Card>
          <CardHeader>
            <CardTitle>Meanwhile</CardTitle>
            <CardDescription>Have the normal Minecraft Launcher installed and opened once (Java Edition {m.minecraft}), read the mod list, and cast your vote if one is open.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* docs/48 B4: the site's Maintenance, in place of the address for members; Download and Play stay */}
      {maintenance.on && <MaintenanceBanner admin={admin} />}
      {!settings.live && admin && <LaunchBanner launchAt={settings.launchAt} admin />}
      <div>
        <h2 className="text-xl font-semibold">Join the server</h2>
        <p className="mt-1 max-w-2xl text-muted-foreground">
          One download, one double-click. It installs into the normal Minecraft Launcher as its own profile and never touches your vanilla game.
          {version && <> Current pack: <span className="font-mono">{version}</span>{lock && <> · built {formatDate(new Date(lock.generatedAt))}</>}.</>}
        </p>
      </div>
      {!(lock && installer) && <Alert tone="info">The pack hasn&apos;t been built yet. Alex will post in Discord when the download is up.</Alert>}
      {lock && installer && !gate.ok && <Alert tone="info">Downloads open while the server is online, asleep or waking. Right now: <strong>{play.server.line}</strong>. {play.server.hint}</Alert>}
      {offline && gate.ok && <Alert tone="info">The server was offline a moment ago; it&apos;s reachable now, try again.</Alert>}
      {gate.reason === "admin" && <Alert tone="info">Admin: downloads are always open for you. Players only see them while the server is online, asleep or waking.</Alert>}

      <VoteBanner pending={pending} />
      <Card className="border-primary">
        <CardHeader>
          <CardTitle>Play</CardTitle>
          <CardDescription>Once installed, use the Play button here to launch. It checks for updates every time.</CardDescription>
        </CardHeader>
        <CardContent>
          <PlayButton download={play.download} name={play.name} current={play.current} ready={play.ready} last={play.last ? { version: play.last.version, on: formatDate(play.last.at) } : null} update={play.update} join={joinLine(play.join ? (play.join.ok ? { ok: true, time: clock(play.join.until) } : play.join) : null, !play.tooOld)} stepsHere  server={play.server} wake={play.wake} installed={play.installed} tooOld={play.tooOld} voteFirst={pending.list.length > 0} />
        </CardContent>
      </Card>

        <Card>
          <CardHeader>
            <CardTitle>First time on this PC</CardTitle>
            <CardDescription>{exe ? <>Download {EXE} and run it once. After that, just press Play here or open Deepslate Works from your desktop. It keeps itself up to date.</> : <>Download, double-click Setup.bat once. After that, just press Play here or open Deepslate Works from your desktop. It keeps itself up to date.</>}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <ol className="space-y-3">
              <li className="rounded-[4px] border p-3"><span className="font-medium">1. Install the normal Minecraft Launcher</span> from <a className="underline" href="https://www.minecraft.net/download" target="_blank" rel="noreferrer">minecraft.net</a> if you don&apos;t have it, and open it once (log in, let it update). Already have it? Skip this. <strong>Then close it completely</strong>: if its icon is still next to the clock, right-click the icon and choose Quit. While the launcher is open it throws the new profile away; Deepslate Works checks and tells you.</li>
              <li className="rounded-[4px] border p-3">
                {exe
                  ? <><span className="font-medium">2. Download <span className="font-mono">{EXE}</span> and run it</span>. It puts itself in your AppData, adds &quot;{m.name}&quot; to your desktop and Start Menu, and opens its window: answer its questions (or press Allow all), then Play. Your browser opens to sign you in with Discord and asks &quot;is this you?&quot;: say yes. Everything is installed (about five minutes, most of it downloading) and the Minecraft Launcher opens on the &quot;{m.name}&quot; profile: press Play there. You can delete the download afterwards.</>
                  : <><span className="font-medium">2. Download, unzip, double-click <span className="font-mono">Setup.bat</span> once</span>. Your browser opens to sign you in with Discord and asks &quot;is this you?&quot;: say yes. A window installs everything (about five minutes, most of it downloading), puts &quot;{m.name}&quot; on your desktop and in the Start Menu, and opens the Minecraft Launcher on the &quot;{m.name}&quot; profile: press Play there. You can delete the zip afterwards.</>}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <a href={`/downloads/${installer?.download ?? "installer.zip"}`} className={buttonClasses("primary", "lg", ready ? undefined : "pointer-events-none opacity-50")} aria-disabled={!ready}>Download{installer ? ` (${(installer.downloadSize / 1024 / (exe ? 1024 : 1)).toFixed(exe ? 1 : 0)} ${exe ? "MB" : "KB"})` : ""}</a>
                  {exe
                    ? <span className="text-xs text-muted-foreground">The first time, Windows says &quot;Windows protected your PC&quot;: click <strong>More info</strong>, then <strong>Run anyway</strong>. <Link className="underline" href="/help#smartscreen">Why, with a picture</Link>.</span>
                    : <span className="text-xs text-muted-foreground">Windows may warn about an unknown app: choose &quot;More info&quot; then &quot;Run anyway&quot;. It&apos;s a plain script; you can read it.</span>}
                </div>
              </li>
            </ol>
            {exe && (
              <figure id="smartscreen" className="scroll-mt-20 space-y-2 rounded-[4px] border p-3">
                <figcaption className="text-sm"><strong>&quot;Windows protected your PC&quot;?</strong> Click <strong>More info</strong>, then <strong>Run anyway</strong>. Windows says this about any new program that isn&apos;t signed yet; it only appears the first time.</figcaption>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/help/smartscreen.png" alt="The blue &quot;Windows protected your PC&quot; box: More info, then the Run anyway button" className="max-w-full rounded border" width={532} loading="lazy" />
              </figure>
            )}
            <p className="text-sm text-muted-foreground">After that, just press Play here or open {m.name} from your desktop. It keeps itself and the mods up to date, then opens the launcher. The first time you press Play here your browser asks whether this site may open {exe ? "Deepslate Works" : "Windows PowerShell"}: say yes, and tick &quot;always allow&quot; if you like. The server is already in your server list.</p>
          </CardContent>
        </Card>

      {(admin || !maintenance.on) && <Card>
        <CardHeader><CardTitle>Server address</CardTitle><CardDescription>The installer adds it to your server list; here it is in case you need it.</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <span className="rounded-[4px] border bg-panel px-3 py-2 font-mono">{serverAddress(m)}</span>
          <CopyButton text={serverAddress(m)} label="Copy address" />
          <Badge>Minecraft {m.minecraft} · NeoForge {lock?.neoforge ?? "?"}</Badge>
        </CardContent>
      </Card>}

      <Card>
        <CardHeader><CardTitle>Your PC</CardTitle></CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          {user.pcTierSource === "measured" ? "The installer measured your PC" : "You told us"}: <strong className="text-foreground">{user.pcTier === "LOW" ? "older laptop / no graphics card" : user.pcTier === "HIGH" ? "proper gaming PC" : "normal desktop or gaming laptop"}</strong>{user.pcTierSource === "measured" && user.pcTierWhy ? <> ({user.pcTierWhy})</> : null}. The installer picks RAM automatically from what your PC has{user.pcTierSource === "measured" ? "" : ", and checks what kind of PC it is when it runs"}; if the game stutters, set render distance to {rd} in Video Settings.
        </CardContent>
      </Card>

      <Card data-testid="uninstall-help">
        <CardHeader><CardTitle>Removing {m.name}</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>Close the Minecraft Launcher first. Then either open Windows <strong className="text-foreground">Settings → Apps</strong>, find &quot;{m.name}&quot; and choose Uninstall, or open <strong className="text-foreground">Uninstall {m.name}</strong> from the Start Menu. It asks once, then removes the mods, its own files, the launcher profile, the shortcuts and the Play button&apos;s link, and signs this PC out.</p>
          <p>It keeps your screenshots (moved to Pictures\{m.name} screenshots), Java, the Minecraft Launcher and your other profiles, and your account here: your things on the server are safe. To play again later, download it above.</p>
        </CardContent>
      </Card>
    </div>
  );
}
