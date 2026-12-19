"use client";
import L from "leaflet";
import { useEffect } from "react";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";
import type { Task } from "@/lib/tasks";

export type LatLng = { lat: number; lng: number };

const pin = (cls: string) => L.divIcon({ className: "", html: `<div class="lens-pin ${cls}"><span class="ring"></span><span class="dot"></span></div>`, iconSize: [18, 18], iconAnchor: [9, 9] });
const meIcon = L.divIcon({ className: "", html: `<div class="lens-me"></div>`, iconSize: [16, 16], iconAnchor: [8, 8] });
const targetIcon = L.divIcon({ className: "", html: `<div class="lens-target"></div>`, iconSize: [22, 22], iconAnchor: [11, 11] });

function Fly({ to, zoom }: { to?: LatLng | null; zoom?: number }) {
  const map = useMap();
  useEffect(() => {
    if (to) map.flyTo([to.lat, to.lng], zoom ?? Math.max(map.getZoom(), 15), { duration: 0.8 });
  }, [to?.lat, to?.lng]); // eslint-disable-line react-hooks/exhaustive-deps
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
      {tasks.map((t) => (
        <Marker
          key={t.id.toString()}
          position={[t.lat, t.lng]}
          icon={pin(t.status === "Live" ? "live" : t.kind === "photo" ? "photo" : "")}
          eventHandlers={{ click: () => onTaskClick?.(t) }}
        />
      ))}
    </MapContainer>
  );
}
