"use client";
import { useEffect, useState } from "react";
import type { Task } from "./tasks";

export const timeAgo = (unix: number, now = Date.now() / 1000) => {
  const s = Math.max(0, Math.floor(now - unix));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

// Reverse geocoding via our cached /api/place, queued to stay gentle on Nominatim.
const queue: (() => Promise<void>)[] = [];
let running = false;
async function pump() {
  if (running) return;
  running = true;
  while (queue.length) {
    await queue.shift()!();
    await new Promise((r) => setTimeout(r, 250));
  }
  running = false;
}
const key = (lat: number, lng: number) => `lens.place.${lat.toFixed(3)},${lng.toFixed(3)}`;

export function usePlaceName(lat: number, lng: number) {
  const [name, setName] = useState<string | null>(() => (typeof window !== "undefined" ? localStorage.getItem(key(lat, lng)) : null));
  useEffect(() => {
    if (name) return;
    let alive = true;
    queue.push(async () => {
      const cached = localStorage.getItem(key(lat, lng));
      if (cached) { if (alive) setName(cached); return; }
      try {
        const n: unknown = (await (await fetch(`/api/place?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}`)).json())?.name;
        if (typeof n === "string" && n) { localStorage.setItem(key(lat, lng), n); if (alive) setName(n); }
      } catch {}
    });
    pump();
    return () => { alive = false; };
  }, [lat, lng, name]);
  return name;
}

export interface Profile {
  address: string;
  earned: bigint;
  spent: bigint;
  seconds: number;
  provided: number;
  requested: number;
}

export function buildProfiles(tasks: Task[]): Map<string, Profile> {
  const m = new Map<string, Profile>();
  const get = (a: string) => {
    const k = a.toLowerCase();
    if (!m.has(k)) m.set(k, { address: a, earned: 0n, spent: 0n, seconds: 0, provided: 0, requested: 0 });
    return m.get(k)!;
  };
  for (const t of tasks) {
    if (t.status !== "Completed") continue;
    const p = get(t.provider);
    p.earned += t.providerPaid;
    p.seconds += t.usedSeconds;
    p.provided += 1;
    const r = get(t.requester);
    r.spent += t.providerPaid + t.feePaid;
    r.requested += 1;
  }
  return m;
}
