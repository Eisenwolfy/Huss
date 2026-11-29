import "server-only";

type Window = { hits: number[] };

const windows = new Map<string, Window>();
let lastSweep = Date.now();

export function rateLimited(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  if (now - lastSweep > 60_000) sweep(now, windowMs);

  const entry = windows.get(key) ?? { hits: [] };
  entry.hits = entry.hits.filter((at) => now - at < windowMs);
  windows.set(key, entry);
  return entry.hits.length >= limit;
}

export function recordHit(key: string) {
  const entry = windows.get(key) ?? { hits: [] };
  entry.hits.push(Date.now());
  windows.set(key, entry);
}

export function clearHits(key: string) {
  windows.delete(key);
}

function sweep(now: number, windowMs: number) {
  lastSweep = now;
  for (const [key, entry] of windows) {
    if (entry.hits.every((at) => now - at >= Math.max(windowMs, 60 * 60_000))) windows.delete(key);
  }
}
