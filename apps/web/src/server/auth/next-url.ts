import { env } from "@/env";

/** Relative paths, or absolute URLs on the portal's own domain and its subdomains (the map host). */
export function safeNext(raw: FormDataEntryValue | string | null, authUrl: string = env.AUTH_URL): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  try {
    // resolved as a browser would: "/\host" and "/<tab>/host" start with one slash and still leave the site
    if (s.startsWith("/")) {
      const u = new URL(s, authUrl);
      return u.origin === new URL(authUrl).origin ? u.pathname + u.search + u.hash : "/";
    }
    const u = new URL(s);
    const home = new URL(authUrl).hostname;
    if (u.protocol === "https:" && (u.hostname === home || u.hostname.endsWith(`.${home}`))) return u.toString();
  } catch {}
  return "/";
}

