"use client";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, ChevronRight, Clock, History, Sparkles, LocateFixed, Radio, Users, MapPin, Search, Video, X } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { CreateRequest } from "@/components/create-request";
import { GoLive } from "@/components/go-live";
import { useGateFix } from "@/components/location-gate";
import type { LatLng } from "@/components/map-view";
import { Button, ErrorNote, Logo, Sheet } from "@/components/ui";
import { ConnectDialog, WalletButton } from "@/components/wallet-button";
import { escrowConfigured, fmtMON, short } from "@/lib/chain";
import { channelsConfigured, useStreams, type Stream } from "@/lib/channels";
import { useBroadcasterPresence, type Presence } from "@/lib/presence";
import { reverseGeocode, searchPlaces, useGeolocation, useNow, useTasks } from "@/lib/hooks";
import { distanceKm, fmtDistance, isActive, providerShare, type Task } from "@/lib/tasks";
import { errMsg, useWallet } from "@/lib/wallet";

const MapView = dynamic(() => import("@/components/map-view"), { ssr: false, loading: () => <div className="absolute inset-0 bg-ink" /> });

export default function MainMap() {
  const params = useSearchParams();
  const router = useRouter();
  const w = useWallet();
  const [mode, setMode] = useState<"request" | "earn">(params.get("mode") === "earn" ? "earn" : "request");
  const gateFix = useGateFix();
  const { pos: livePos, error: geoError } = useGeolocation(true);
  const pos = livePos ?? gateFix; // start from the fix the location gate already has, no waiting
  const { tasks, error: tasksError } = useTasks(4000);
  const now = useNow(5000) / 1000;
  const [picked, setPicked] = useState<LatLng | null>(null);
  const [place, setPlace] = useState<string | null>(null);
  const [fly, setFly] = useState<LatLng | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ name: string; lat: number; lng: number }[]>([]);
  const [connect, setConnect] = useState(false);
  const [focus, setFocus] = useState<Task | null>(null);
  const [accepting, setAccepting] = useState<bigint | null>(null);
  const [acceptErr, setAcceptErr] = useState<string>();
  const [centered, setCentered] = useState(false);
  const allStreams = useStreams(5000);
  const liveOnChain = useMemo(() => allStreams.filter((s) => s.live), [allStreams]);
  const presence = useBroadcasterPresence(liveOnChain.map((s) => s.id));
  const isMine = (s: Stream) => s.broadcaster.toLowerCase() === w.address?.toLowerCase();
  // Open on-chain but broadcaster gone (tab closed without ending) → hide from everyone else.
  const streams = useMemo(() => liveOnChain.filter((s) => presence[s.id.toString()] === "online"), [liveOnChain, presence]);
  const myStreams = useMemo(() => liveOnChain.filter((s) => s.broadcaster.toLowerCase() === w.address?.toLowerCase()), [liveOnChain, w.address]);

  useEffect(() => {
    if (pos && !centered) { setFly({ lat: pos.lat, lng: pos.lng }); setCentered(true); }
  }, [pos, centered]);

  useEffect(() => {
    if (!picked) return;
    setPlace(null);
    reverseGeocode(picked.lat, picked.lng).then(setPlace);
  }, [picked]);

  const open = useMemo(() => tasks.filter((t) => t.status === "Open" && t.acceptDeadline > now), [tasks, now]);
  const mine = useMemo(
    () => (w.address ? tasks.filter((t) => isActive(t) && [t.requester, t.provider].some((a) => a.toLowerCase() === w.address!.toLowerCase())) : []),
    [tasks, w.address]
  );
  const nearby = useMemo(() => {
    const list = open.filter((t) => !w.address || t.requester.toLowerCase() !== w.address.toLowerCase());
    return list.map((t) => ({ t, d: pos ? distanceKm(pos, t) : null })).sort((a, b) => (a.d ?? 0) - (b.d ?? 0));
  }, [open, pos, w.address]);

  async function doSearch(e: React.FormEvent) {
    e.preventDefault();
    if (query.trim().length < 2) return;
    setResults(await searchPlaces(query.trim()).catch(() => []));
  }

  async function accept(t: Task) {
    if (!w.address) return setConnect(true);
    setAccepting(t.id);
    setAcceptErr(undefined);
    try {
      const hash = await w.write("acceptTask", [t.id]);
      localStorage.setItem(`lens.tx.accepted.${t.id}`, hash);
      router.push(`/task/${t.id}`);
    } catch (e) {
      setAcceptErr(errMsg(e));
      setAccepting(null);
    }
  }

  // The location gate guarantees a fix before this page renders, so the map opens where the user is.
  const [center] = useState<LatLng>(() => (pos ? { lat: pos.lat, lng: pos.lng } : { lat: 0, lng: 0 }));

  return (
    <main className="relative h-dvh w-full overflow-hidden">
      <MapView
        center={center}
        zoom={16}
        me={pos}
        tasks={mode === "earn" ? open : [...open, ...mine.filter((t) => t.status !== "Open")]}
        picked={mode === "request" ? picked : null}
        flyTo={fly}
        onPick={mode === "request" ? (p) => { setPicked(p); setResults([]); } : undefined}
        streams={streams}
        onStreamClick={(st) => router.push(`/live/${st.id}`)}
        onTaskClick={(t) => { if (mode === "earn") setFocus(t); else router.push(`/task/${t.id}`); }}
      />

      {/* Top bar */}
      <div className="absolute left-0 right-0 top-0 z-[600] flex items-center gap-2 px-3 pt-[max(12px,env(safe-area-inset-top))] md:px-4">
        <div className="flex h-9 items-center rounded-xl border border-line bg-panel/95 px-3 backdrop-blur-md"><Logo size={18} withWord={false} /></div>
        <div className="grid h-9 grid-cols-2 rounded-xl border border-line bg-panel/95 p-0.5 text-sm backdrop-blur-md">
          {(["request", "earn"] as const).map((m) => (
            <button key={m} onClick={() => { setMode(m); setFocus(null); }} className={`rounded-[10px] px-3 font-medium transition ${mode === m ? "bg-mint text-ink" : "text-muted"}`}>
              {m === "request" ? "Request" : "Earn"}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <Link href="/moments" className="flex h-9 items-center gap-1.5 rounded-xl border border-line bg-panel/95 px-3 text-sm text-muted backdrop-blur-md hover:text-fg" aria-label="Moments"><Sparkles className="size-4" /><span className="hidden sm:inline">Moments</span></Link>
        <Link href="/history" className="flex size-9 items-center justify-center rounded-xl border border-line bg-panel/95 text-muted backdrop-blur-md hover:text-fg" aria-label="History"><History className="size-4" /></Link>
        <WalletButton />
      </div>

      {/* Search (request mode) */}
      {mode === "request" && (
        <div className="absolute left-3 right-3 top-[calc(max(12px,env(safe-area-inset-top))+48px)] z-[590] md:left-auto md:right-4 md:w-[360px]">
          <form onSubmit={doSearch} className="flex h-11 items-center gap-2 rounded-xl border border-line bg-panel/95 px-3 backdrop-blur-md">
            <Search className="size-4 text-muted" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a place" className="flex-1 bg-transparent text-[15px] outline-none placeholder:text-dim" />
            {query && <button type="button" onClick={() => { setQuery(""); setResults([]); }}><X className="size-4 text-muted" /></button>}
          </form>
          {results.length > 0 && (
            <div className="mt-1.5 overflow-hidden rounded-xl border border-line bg-panel">
              {results.map((r, i) => (
                <button key={i} onClick={() => { const p = { lat: r.lat, lng: r.lng }; setPicked(p); setFly(p); setResults([]); }} className="flex w-full items-start gap-2 px-3 py-2.5 text-left text-sm hover:bg-panel-2">
                  <MapPin className="mt-0.5 size-4 shrink-0 text-muted" /><span className="line-clamp-2">{r.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Recenter */}
      {pos && (
        <button onClick={() => setFly({ lat: pos.lat, lng: pos.lng })} className="absolute bottom-[calc(72dvh+12px)] right-3 z-[550] hidden size-11 items-center justify-center rounded-xl border border-line bg-panel/95 text-fg backdrop-blur-md md:bottom-4 md:right-4 md:flex" aria-label="My location">
          <LocateFixed className="size-5" />
        </button>
      )}

      <Sheet>
        {!escrowConfigured && <div className="px-5 pt-3"><ErrorNote>Contract not deployed yet. Set NEXT_PUBLIC_ESCROW_ADDRESS.</ErrorNote></div>}
        {mine.length > 0 && (
          <div className="px-5 pt-3">
            {mine.map((t) => (
              <Link key={t.id.toString()} href={`/task/${t.id}`} className="mb-2 flex items-center gap-3 rounded-2xl border border-mint/30 bg-mint/5 p-3">
                <span className={t.status === "Live" ? "live-dot" : "size-2 rounded-full bg-mint"} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{t.description}</div>
                  <div className="text-xs text-muted">{t.status === "Open" ? "Waiting for a provider" : t.status === "Live" ? "Live now" : t.status === "Submitted" ? "Photo ready for review" : "Accepted — tap to open"}</div>
                </div>
                <ChevronRight className="size-4 text-muted" />
              </Link>
            ))}
          </div>
        )}

        <AnimatePresence mode="wait">
          {mode === "request" ? (
            <motion.div key="req" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              {picked ? (
                <CreateRequest spot={picked} place={place} onNeedWallet={() => setConnect(true)} />
              ) : (
                <div className="px-5 pb-3 pt-3">
                  <div className="text-xl font-semibold">Where do you want to look?</div>
                  <p className="mt-1 text-sm text-muted">Tap anywhere on the map, or search a place.</p>
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <Button variant="ghost" disabled={!pos} onClick={() => { if (pos) { const p = { lat: pos.lat, lng: pos.lng }; setPicked(p); setFly(p); } }}><LocateFixed className="size-4" />Near me</Button>
                    <Button variant="ghost" onClick={() => setMode("earn")}>Earn instead</Button>
                  </div>
                  {streams.filter((st) => !isMine(st)).length > 0 && <LiveNow streams={streams.filter((st) => !isMine(st))} me={w.address} pos={pos} presence={presence} />}
                  {myStreams.length > 0 && <LiveNow streams={myStreams} me={w.address} pos={pos} presence={presence} />}
                  <div className="mt-4 text-xs text-dim">{open.length} open request{open.length === 1 ? "" : "s"} on the network right now</div>
                </div>
              )}
            </motion.div>
          ) : (
            <motion.div key="earn" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="px-5 pb-3 pt-3">
              <div className="flex items-end justify-between">
                <div>
                  <div className="text-xl font-semibold">Missions near you</div>
                  <p className="mt-0.5 text-sm text-muted">{pos ? `GPS ±${Math.round(pos.accuracy)} m` : geoError || "Locating you…"}</p>
                </div>
                <span className="text-sm tabular text-muted">{nearby.length}</span>
              </div>
              {tasksError && <div className="mt-3"><ErrorNote>{tasksError}</ErrorNote></div>}
              {channelsConfigured && <div className="mt-4"><GoLive pos={pos} onNeedWallet={() => setConnect(true)} /></div>}
              {myStreams.length > 0 && <LiveNow streams={myStreams} me={w.address} pos={pos} presence={presence} />}
              <div className="mt-4 space-y-2">
                {nearby.length === 0 && (
                  <div className="rounded-2xl border border-dashed border-line p-6 text-center text-sm text-muted">
                    No open missions yet. New requests appear here instantly.
                  </div>
                )}
                {nearby.map(({ t, d }) => (
                  <MissionCard key={t.id.toString()} t={t} d={d} now={now} focused={focus?.id === t.id} busy={accepting === t.id} onFocus={() => { setFocus(t); setFly({ lat: t.lat, lng: t.lng }); }} onAccept={() => accept(t)} />
                ))}
              </div>
              <div className="mt-3"><ErrorNote>{acceptErr}</ErrorNote></div>
            </motion.div>
          )}
        </AnimatePresence>
      </Sheet>
      <ConnectDialog open={connect} onClose={() => setConnect(false)} />
    </main>
  );
}

function MissionCard({ t, d, now, focused, busy, onFocus, onAccept }: { t: Task; d: number | null; now: number; focused: boolean; busy: boolean; onFocus: () => void; onAccept: () => void }) {
  const mins = Math.max(0, Math.round((t.acceptDeadline - now) / 60));
  return (
    <div onClick={onFocus} className={`cursor-pointer rounded-2xl border p-4 transition ${focused ? "border-mint/60 bg-mint/5" : "border-line bg-panel-2 hover:border-line-2"}`}>
      <div className="flex items-center gap-2 text-xs text-muted">
        {t.kind === "live" ? <Video className="size-3.5 text-mint" /> : <Camera className="size-3.5" />}
        <span>{t.kind === "live" ? `Live · up to ${t.maxDuration}s` : "Photo"}</span>
        <span>·</span>
        <span>{d === null ? "—" : fmtDistance(d)}</span>
        <span className="ml-auto flex items-center gap-1"><Clock className="size-3" />{mins}m left</span>
      </div>
      <div className="mt-2 text-[15px] leading-snug">{t.description}</div>
      <div className="mt-3 flex items-center justify-between">
        <div>
          <div className="text-lg font-semibold tabular text-mint">{fmtMON(providerShare(t.budget))} <span className="text-xs font-normal text-muted">MON max</span></div>
          {t.kind === "live" && <div className="text-xs text-muted tabular">{fmtMON(providerShare(t.ratePerSecond), 5)} / sec</div>}
        </div>
        <Button size="sm" loading={busy} onClick={(e) => { e.stopPropagation(); onAccept(); }}>Accept Mission</Button>
      </div>
    </div>
  );
}

function LiveNow({ streams, me, pos, presence }: { streams: Stream[]; me?: string | null; pos: { lat: number; lng: number } | null; presence: Record<string, Presence> }) {
  return (
    <div className="mt-4">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-live"><Radio className="size-3.5" />Live now</div>
      <div className="space-y-2">
        {streams.map((st) => {
          const yours = st.broadcaster.toLowerCase() === me?.toLowerCase();
          return (
            <Link key={st.id.toString()} href={`/live/${st.id}`} className="flex items-center gap-3 rounded-2xl border border-line bg-panel-2 p-3 hover:border-line-2">
              <span className="live-dot" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{st.description}</div>
                <div className="text-xs text-muted">{yours ? (presence[st.id.toString()] === "online" ? "Your stream" : "Your stream · offline — open to resume or end it") : short(st.broadcaster)} · {fmtMON(st.ratePerSecond, 4)} MON/s{pos ? ` · ${fmtDistance(distanceKm(pos, st))}` : ""}</div>
              </div>
              <span className="flex items-center gap-1 text-xs tabular text-muted"><Users className="size-3.5" />{st.activeViewers}</span>
              <ChevronRight className="size-4 text-muted" />
            </Link>
          );
        })}
      </div>
    </div>
  );
}
