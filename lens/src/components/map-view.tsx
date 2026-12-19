"use client";
import L from "leaflet";
import { useEffect } from "react";
import { MapContainer, Marker, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
import { fmtMON } from "@/lib/chain";
import type { Stream } from "@/lib/channels";
import type { Task } from "@/lib/tasks";

export type LatLng = { lat: number; lng: number };

const pin = (cls: string) => L.divIcon({ className: "", html: `<div class="lens-pin ${cls}"><span class="ring"></span><span class="dot"></span></div>`, iconSize: [18, 18], iconAnchor: [9, 9] });
const chIcon = (n: number) => L.divIcon({ className: "", html: `<div class="lens-pin live"><span class="ring"></span><span class="dot"></span><span class="lens-badge">${n}</span></div>`, iconSize: [18, 18], iconAnchor: [9, 9] });
const pinClass = (t: Task) => (t.status === "Completed" ? "done" : t.status === "Live" ? "live" : t.kind === "photo" ? "photo" : "");
const clip = (s: string, n = 28) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const fmtDur = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);
// Short label shown above each pin.
function taskLabel(t: Task) {
  const kind = t.kind === "photo" ? "Photo" : "Live";
  if (t.status === "Completed") {
    const date = new Date((t.endedAt || t.createdAt) * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short" });
    return { title: t.description ? clip(t.description) : `${kind} done`, meta: `✓ ${t.kind === "live" ? fmtDur(t.usedSeconds) + " · " : ""}${fmtMON(t.providerPaid, 3)} MON · ${date}` };
  }
  return { title: t.description ? clip(t.description) : kind, meta: `${t.status} · ${fmtMON(t.budget, 3)} MON` };
}

const meIcon = L.divIcon({ className: "", html: `<div class="lens-me"></div>`, iconSize: [16, 16], iconAnchor: [8, 8] });
const targetIcon = L.divIcon({ className: "", html: `<div class="lens-target"></div>`, iconSize: [22, 22], iconAnchor: [11, 11] });

function Fly({ to, zoom }: { to?: LatLng | null; zoom?: number }) {
  const map = useMap();
  useEffect(() => {
    if (to) map.flyTo([to.lat, to.lng], zoom ?? Math.max(map.getZoom(), 15), { duration: 0.8 });
  }, [to?.lat, to?.lng]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

const LABEL_MIN_ZOOM = 13;
// Hides pin labels when zoomed out, and any label overlapping one already shown (active tasks win over completed).
function Declutter({ deps }: { deps: unknown }) {
  const map = useMap();
  useEffect(() => {
    const run = () => {
      const hideAll = map.getZoom() < LABEL_MIN_ZOOM;
      const labels = Array.from(map.getContainer().querySelectorAll<HTMLElement>(".lens-label"));
      labels.sort((a, b) => Number(a.classList.contains("done")) - Number(b.classList.contains("done")));
      const shown: DOMRect[] = [];
      for (const el of labels) {
        const r = el.getBoundingClientRect();
        const hit = hideAll || shown.some((s) => r.left < s.right && r.right > s.left && r.top < s.bottom && r.bottom > s.top);
        el.style.visibility = hit ? "hidden" : "";
        if (!hit) shown.push(r);
      }
    };
    run();
    map.on("zoomend moveend", run);
    return () => { map.off("zoomend moveend", run); };
  }, [map, deps]);
  return null;
}

function Picker({ onPick }: { onPick?: (p: LatLng) => void }) {
  useMapEvents({ click: (e) => onPick?.({ lat: e.latlng.lat, lng: e.latlng.lng }) });
  return null;
}

export default function MapView({
  center,
  zoom = 14,
  me,
  tasks = [],
  picked,
  flyTo,
  onPick,
  onTaskClick,
  streams = [],
  onStreamClick,
  interactive = true,
}: {
  center: LatLng;
  zoom?: number;
  me?: LatLng | null;
  tasks?: Task[];
  picked?: LatLng | null;
  flyTo?: LatLng | null;
  onPick?: (p: LatLng) => void;
  onTaskClick?: (t: Task) => void;
  streams?: Stream[];
  onStreamClick?: (s: Stream) => void;
  interactive?: boolean;
}) {
  return (
    <MapContainer
      center={[center.lat, center.lng]}
      zoom={zoom}
      className="absolute inset-0"
      zoomControl={false}
      attributionControl
      dragging={interactive}
      scrollWheelZoom={interactive}
      doubleClickZoom={interactive}
      touchZoom={interactive}
    >
      <TileLayer
        url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"
        attribution="Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors"
        maxNativeZoom={16}
        maxZoom={20}
      />
      <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}" maxNativeZoom={16} maxZoom={20} />
      <Fly to={flyTo} />
      <Picker onPick={onPick} />
      {me && <Marker position={[me.lat, me.lng]} icon={meIcon} />}
      {picked && <Marker position={[picked.lat, picked.lng]} icon={targetIcon} />}
      {tasks.map((t) => {
        const l = taskLabel(t);
        return (
          <Marker
            key={t.id.toString()}
            position={[t.lat, t.lng]}
            icon={pin(pinClass(t))}
            zIndexOffset={t.status === "Completed" ? -100 : 0}
            eventHandlers={{ click: () => onTaskClick?.(t) }}
          >
            <Tooltip permanent direction="top" offset={[0, -10]} className={`lens-label ${pinClass(t)}`}>
              <b>{l.title}</b>
              <span>{l.meta}</span>
            </Tooltip>
          </Marker>
        );
      })}
      <Declutter deps={tasks} />
      {streams.map((st) => (
        <Marker key={`ch${st.id}`} position={[st.lat, st.lng]} icon={chIcon(st.activeViewers)} zIndexOffset={500} eventHandlers={{ click: () => onStreamClick?.(st) }} />
      ))}
    </MapContainer>
  );
}
