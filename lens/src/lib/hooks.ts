"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { escrowConfigured } from "./chain";
import { fetchTask, fetchTasks, type Task } from "./tasks";

export type Geo = { lat: number; lng: number; accuracy: number };

export function useGeolocation(enabled = true) {
  const [pos, setPos] = useState<Geo | null>(null);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!enabled) return;
    if (!navigator.geolocation) {
      setError("Location is not available in this browser.");
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (p) => { setPos({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }); setError(undefined); },
      (e) => setError(e.code === 1 ? "Location permission denied. Enable it to see nearby missions." : "Could not get your location."),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [enabled]);
  return { pos, error };
}

export function useTasks(intervalMs = 4000) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const load = useCallback(async () => {
    if (!escrowConfigured) { setLoading(false); setError("Contract address not configured."); return; }
    try { setTasks(await fetchTasks(60)); setError(undefined); } catch (e) { setError((e as Error).message.slice(0, 100)); } finally { setLoading(false); }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, intervalMs);
    return () => clearInterval(t);
  }, [load, intervalMs]);
  return { tasks, loading, error, reload: load };
}

export function useTask(id: bigint | null, intervalMs = 2000) {
  const [task, setTask] = useState<Task | null>(null);
  const [error, setError] = useState<string>();
  const alive = useRef(true);
  const load = useCallback(async () => {
    if (id === null) return;
    try { const t = await fetchTask(id); if (alive.current) { setTask(t); setError(undefined); } } catch (e) { if (alive.current) setError((e as Error).message.slice(0, 100)); }
  }, [id]);
  useEffect(() => {
    alive.current = true;
    load();
    const t = setInterval(load, intervalMs);
    return () => { alive.current = false; clearInterval(t); };
  }, [load, intervalMs]);
  return { task, error, reload: load };
}

export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export async function reverseGeocode(lat: number, lng: number): Promise<string | null> {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=17`, { headers: { "Accept-Language": "en" } });
    const j = await r.json();
    const a = j.address || {};
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    const name = [str(a.road || a.pedestrian || a.amenity || a.building || a.neighbourhood), str(a.suburb || a.town || a.city || a.county)].filter(Boolean).join(", ") || str(j.display_name);
    return name ? name.slice(0, 200) : null;
  } catch { return null; }
}

// Third-party JSON: keep only well-formed results with real coordinates.
export async function searchPlaces(q: string): Promise<{ name: string; lat: number; lng: number }[]> {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`, { headers: { "Accept-Language": "en" } });
  const j: unknown = await r.json();
  if (!Array.isArray(j)) return [];
  return j
    .map((x: { display_name?: unknown; lat?: unknown; lon?: unknown }) => ({ name: String(x?.display_name ?? "").slice(0, 200), lat: Number(x?.lat), lng: Number(x?.lon) }))
    .filter((x) => x.name && Number.isFinite(x.lat) && Number.isFinite(x.lng) && Math.abs(x.lat) <= 90 && Math.abs(x.lng) <= 180);
}
