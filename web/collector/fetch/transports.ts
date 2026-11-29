import type { Converter } from "./office";
import type { ImageReader } from "./vision";
import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

export const HTTP_TIMEOUT_MS = 30_000;
export const BROWSER_TIMEOUT_MS = 45_000;
export const SIZE_LIMIT = 15 * 1024 * 1024;
export const HOST_GAP_MS = 1_000;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

const HEADERS: Record<string, string> = {
  "User-Agent": USER_AGENT,
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Upgrade-Insecure-Requests": "1",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-User": "?1",
  "sec-ch-ua": '"Chromium";v="141", "Google Chrome";v="141", "Not?A_Brand";v="8"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Windows"',
};

export type Loaded = {
  ok: true;
  status: number;
  finalUrl: string;
  contentType: string;
  body: Uint8Array;
  capturedOn?: string;
};

export type NotLoaded = {
  ok: false;
  kind: "refused" | "missing" | "unreachable" | "error";
  status?: number;
  reason: string;
};

export type Transport = (url: string) => Promise<Loaded | NotLoaded>;

export type Transports = {
  http: Transport;
  browser: Transport | null;
  archive: Transport;
  vision?: ImageReader | null;
  office?: Converter;
};

export type HostGate = <T>(host: string, task: () => Promise<T>) => Promise<T>;

export function createHostGate(
  gapMs = HOST_GAP_MS,
  clock: { now: () => number; sleep: (ms: number) => Promise<void> } = {
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  },
): HostGate {
  const queues = new Map<string, Promise<void>>();
  const lastEnd = new Map<string, number>();
  return async (host, task) => {
    const before = queues.get(host) ?? Promise.resolve();
    let release = () => {};
    const mine = new Promise<void>((resolve) => (release = resolve));
    queues.set(
      host,
      before.then(() => mine),
    );
    await before;
    try {
      const wait = (lastEnd.get(host) ?? -Infinity) + gapMs - clock.now();
      if (wait > 0) await clock.sleep(wait);
      return await task();
    } finally {
      lastEnd.set(host, clock.now());
      release();
    }
  };
}

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

const REFUSED_CODES =
  /^(ECONNRESET|EPIPE|EPROTO|UND_ERR_SOCKET|CERT_|UNABLE_TO_|SELF_SIGNED|DEPTH_ZERO|ERR_TLS|ERR_SSL|HOSTNAME_MISMATCH)/;
const UNREACHABLE_CODES = /^(ENOTFOUND|EAI_NONAME|EAI_NODATA|ERR_INVALID_URL)/;

export function refusedStatus(status: number) {
  return status === 401 || status === 403 || status === 429 || status === 451 || status >= 500;
}

export function describeNetworkError(error: unknown): NotLoaded {
  let code = "";
  let message = "";
  let name = "";
  for (let at: unknown = error, depth = 0; at && depth < 5; depth++) {
    const part = at as { code?: unknown; message?: unknown; name?: unknown; cause?: unknown };
    if (!code && typeof part.code === "string") code = part.code;
    if (typeof part.message === "string" && part.message !== "fetch failed") message ||= part.message;
    if (typeof part.name === "string") name ||= part.name;
    at = part.cause;
  }
  if (name === "TimeoutError" || name === "AbortError" || /TIMEOUT/.test(code)) {
    return { ok: false, kind: "error", reason: "timed out" };
  }
  const reason = [code, message.split(";")[0].slice(0, 120)].filter(Boolean).join(" ") || "request failed";
  if (REFUSED_CODES.test(code) || /certificate|TLS|SSL|socket hang up|other side closed/i.test(message)) {
    return { ok: false, kind: "refused", reason };
  }
  if (UNREACHABLE_CODES.test(code)) return { ok: false, kind: "unreachable", reason };
  return { ok: false, kind: "error", reason };
}

async function readBody(response: Response): Promise<Uint8Array | null> {
  if (Number(response.headers.get("content-length") ?? 0) > SIZE_LIMIT) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > SIZE_LIMIT) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function httpGet(
  url: string,
  fetcher: typeof fetch = fetch,
  timeoutMs = HTTP_TIMEOUT_MS,
): Promise<(Loaded & { headers: Headers }) | NotLoaded> {
  try {
    const response = await fetcher(url, {
      headers: HEADERS,
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel();
      const status = response.status;
      const kind = refusedStatus(status) ? "refused" : status === 404 || status === 410 ? "missing" : "error";
      return { ok: false, kind, status, reason: `HTTP ${status}` };
    }
    const body = await readBody(response);
    if (!body) return { ok: false, kind: "error", status: response.status, reason: "larger than 15 MB" };
    return {
      ok: true,
      status: response.status,
      finalUrl: response.url || url,
      contentType: response.headers.get("content-type") ?? "",
      body,
      headers: response.headers,
    };
  } catch (error) {
    return describeNetworkError(error);
  }
}

export function findBrowser(names = ["chromium", "chromium-browser", "google-chrome-stable", "google-chrome"]) {
  for (const folder of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) {
    for (const name of names) {
      const candidate = join(folder, name);
      try {
        accessSync(candidate, constants.X_OK);
        return candidate;
      } catch {
      }
    }
  }
  return null;
}

function browserFailure(output: string): NotLoaded | null {
  const code =
    output.match(/Page load failed: net::(ERR_[A-Z0-9_]+)/)?.[1] ??
    (/id="main-frame-error"|class="neterror"/.test(output) ? (output.match(/\bERR_[A-Z0-9_]+/)?.[0] ?? "ERR_FAILED") : null);
  if (!code) return null;
  const kind = /NAME_NOT_RESOLVED|ADDRESS_UNREACHABLE|INTERNET_DISCONNECTED/.test(code)
    ? "unreachable"
    : /CERT|SSL|CONNECTION_RESET|CONNECTION_CLOSED|EMPTY_RESPONSE|HTTP2|HTTP_RESPONSE_CODE_FAILURE|BLOCKED|TOO_MANY_REDIRECTS/.test(
          code,
        )
      ? "refused"
      : "error";
  return { ok: false, kind, reason: code };
}

export function browserDump(
  binary: string,
  url: string,
  timeoutMs = BROWSER_TIMEOUT_MS,
  letScriptsRun = true,
): Promise<Loaded | NotLoaded> {
  const profile = mkdtempSync(join(tmpdir(), "hus-collector-"));
  return new Promise<Loaded | NotLoaded>((resolve) => {
    const child = spawn(
      binary,
      [
        "--headless=new",
        "--dump-dom",
        `--user-data-dir=${profile}`,
        `--user-agent=${USER_AGENT}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        "--disable-extensions",
        "--disable-sync",
        "--disable-background-networking",
        "--disable-blink-features=AutomationControlled",
        "--mute-audio",
        "--lang=en-US",
        "--window-size=1366,900",
        ...(letScriptsRun ? ["--virtual-time-budget=10000"] : []),
        url,
      ],
      { stdio: ["ignore", "pipe", "pipe"], detached: true },
    );
    const chunks: Buffer[] = [];
    let size = 0;
    let verdict: NotLoaded | undefined;
    const stop = (reason: NotLoaded) => {
      verdict ??= reason;
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const timer = setTimeout(() => stop({ ok: false, kind: "error", reason: "browser timed out" }), timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > SIZE_LIMIT) stop({ ok: false, kind: "error", reason: "larger than 15 MB" });
      else chunks.push(chunk);
    });
    let complaints = "";
    child.stderr.on("data", (chunk: Buffer) => {
      complaints = (complaints + chunk.toString("utf8")).slice(-4000);
    });
    child.on("error", (error) => {
      verdict ??= { ok: false, kind: "error", reason: `browser did not start: ${error.message}` };
    });
    child.on("close", () => {
      clearTimeout(timer);
      rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
      if (verdict) return resolve(verdict);
      const body = Buffer.concat(chunks);
      const html = body.toString("utf8");
      if (!html.trim()) {
        return resolve(
          browserFailure(complaints) ?? { ok: false, kind: "error", reason: "browser printed nothing" },
        );
      }
      resolve(
        browserFailure(html) ?? {
          ok: true,
          status: 200,
          finalUrl: url,
          contentType: "text/html; charset=utf-8",
          body,
        },
      );
    });
  });
}

function captureDay(timestamp: string | undefined) {
  const match = timestamp?.match(/^(\d{4})(\d{2})(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : undefined;
}

export async function archiveGet(url: string, get: (url: string) => ReturnType<typeof httpGet>): Promise<Loaded | NotLoaded> {
  const page = url.split("#")[0];
  const stamped = (finalUrl: string) => captureDay(finalUrl.match(/\/web\/(\d{14})/)?.[1]);
  const newest = await get(`https://web.archive.org/web/2id_/${page}`);
  if (newest.ok && stamped(newest.finalUrl)) {
    return { ...newest, finalUrl: page, capturedOn: stamped(newest.finalUrl) };
  }
  const lookup = await get(`https://archive.org/wayback/available?url=${encodeURIComponent(page)}`);
  let closest: { available?: boolean; timestamp?: string } | undefined;
  if (lookup.ok) {
    try {
      closest = JSON.parse(Buffer.from(lookup.body).toString("utf8")).archived_snapshots?.closest;
    } catch {
      closest = undefined;
    }
  }
  if (newest.ok) return { ...newest, finalUrl: page, capturedOn: captureDay(closest?.timestamp) };
  if (!closest?.available || !closest.timestamp) {
    if (newest.kind === "missing" || (lookup.ok && !closest)) {
      return { ok: false, kind: "missing", reason: "no archived copy" };
    }
    return { ...newest, reason: `archive: ${newest.reason}` };
  }
  const copy = await get(`https://web.archive.org/web/${closest.timestamp}id_/${page}`);
  if (!copy.ok) return { ...copy, reason: `archive: ${copy.reason}` };
  return { ...copy, finalUrl: page, capturedOn: captureDay(closest.timestamp) };
}

export function createTransports(gate: HostGate = createHostGate(), vision: ImageReader | null = null): Transports {
  const get = (url: string) => gate(hostOf(url), () => httpGet(url));
  const binary = findBrowser();
  return {
    http: get,
    browser: binary
      ? (url) =>
          gate(hostOf(url), async () => {
            const dom = await browserDump(binary, url);
            if (dom.ok || dom.kind !== "error") return dom;
            return browserDump(binary, url, BROWSER_TIMEOUT_MS, false);
          })
      : null,
    archive: (url) => archiveGet(url, get),
    vision,
  };
}
