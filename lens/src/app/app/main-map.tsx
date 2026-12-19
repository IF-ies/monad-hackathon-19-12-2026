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
import { policyViolation } from "@/lib/policy";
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
    let live = true; // a slow answer for an older pick must not label the new one
    reverseGeocode(picked.lat, picked.lng).then((p) => { if (live) setPlace(p); });
    return () => { live = false; };
  }, [picked]);

  // The contract cannot read text, so a request that skipped the UI policy check is hidden from everyone else here.
  const allowed = useMemo(() => tasks.filter((t) => !policyViolation(t.description)), [tasks]);
  const open = useMemo(() => allowed.filter((t) => t.status === "Open" && t.acceptDeadline > now), [allowed, now]);
  const done = useMemo(() => allowed.filter((t) => t.status === "Completed"), [allowed]);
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
        tasks={mode === "earn" ? open : [...done, ...open, ...mine.filter((t) => t.status !== "Open")]}
        picked={mode === "request" ? picked : null}
        flyTo={fly}
        onPick={mode === "request" ? (p) => { setPicked(p); setResults([]); } : undefined}
        streams={streams}
        onStreamClick={(st) => router.push(`/live/${st.id}`)}
        onTaskClick={(t) => { if (mode === "earn") setFocus(t); else router.push(`/task/${t.id}`); }}
      />

      {/* Top bar */}
      <div className="absolute left-0 right-0 top-0 z-[600] flex items-center gap-1.5 px-2.5 pt-[max(12px,env(safe-area-inset-top))] md:gap-2 md:px-4">
        <div className="flex h-11 min-w-11 items-center justify-center rounded-xl border border-line-2 bg-panel/95 px-2.5 backdrop-blur-md"><Logo size={18} withWord={false} /></div>
        <div className="grid h-11 grid-cols-2 rounded-xl border border-line-2 bg-panel/95 p-1 text-sm backdrop-blur-md">
          {(["request", "earn"] as const).map((m) => (
            <button key={m} onClick={() => { setMode(m); setFocus(null); }} className={`rounded-lg px-3 font-semibold transition-opacity ${mode === m ? "bg-mint text-ink" : "text-muted hover:opacity-85"}`}>
              {m === "request" ? "Request" : "Earn"}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <Link href="/moments" className="flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl border border-line-2 bg-panel/95 px-3 text-sm font-medium text-fg backdrop-blur-md transition-opacity hover:opacity-90" aria-label="Moments"><Sparkles className="size-4 text-mint" /><span className="hidden sm:inline">Moments</span></Link>
        <Link href="/history" className="flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl border border-line-2 bg-panel/95 px-3 text-sm font-medium text-fg backdrop-blur-md transition-opacity hover:opacity-90" aria-label="History"><History className="size-4 text-muted" /><span className="hidden md:inline">History</span></Link>
        <WalletButton />
      </div>

      {/* Search (request mode) */}
      {mode === "request" && (
        <div className="absolute left-2.5 right-2.5 top-[calc(max(12px,env(safe-area-inset-top))+54px)] z-[590] md:left-auto md:right-4 md:w-[360px]">
          <form onSubmit={doSearch} className="flex h-11 items-center gap-2 rounded-xl border border-line-2 bg-panel/95 pl-3.5 pr-1 backdrop-blur-md">
            <Search className="size-4 shrink-0 text-muted" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search place" className="flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-muted" />
            {query && (
              <button type="button" aria-label="Clear search" onClick={() => { setQuery(""); setResults([]); }} className="-mr-1 flex size-11 items-center justify-center rounded-xl text-muted transition-opacity hover:opacity-85">
                <X className="size-4" />
              </button>
            )}
          </form>
          {results.length > 0 && (
            <div className="mt-1.5 overflow-hidden rounded-xl border border-line-2 bg-panel shadow-xl">
              {results.map((r, i) => (
                <button key={i} onClick={() => { const p = { lat: r.lat, lng: r.lng }; setPicked(p); setFly(p); setResults([]); }} className="flex min-h-11 w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm hover:bg-panel-2">
                  <MapPin className="size-4 shrink-0 text-mint" /><span className="line-clamp-2">{r.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Recenter */}
      {pos && (
        <button onClick={() => setFly({ lat: pos.lat, lng: pos.lng })} className="absolute bottom-[calc(72dvh+12px)] right-3 z-[550] hidden size-11 items-center justify-center rounded-xl border border-line-2 bg-panel/95 text-fg backdrop-blur-md transition-opacity hover:opacity-90 md:bottom-4 md:right-4 md:flex" aria-label="My location">
          <LocateFixed className="size-5" />
        </button>
      )}

      <Sheet>
        {!escrowConfigured && <div className="px-5 pt-3"><ErrorNote>Escrow not configured</ErrorNote></div>}
        {mine.length > 0 && (
          <div className="px-5 pt-3">
            {mine.map((t) => (
              <Link key={t.id.toString()} href={`/task/${t.id}`} className="mb-2 flex min-h-14 items-center gap-3 rounded-2xl border border-mint/40 bg-mint/10 p-3.5 transition-opacity hover:opacity-90">
                <span className={t.status === "Live" ? "live-dot" : "size-2.5 rounded-full bg-mint"} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{t.description}</div>
                  <div className="text-xs text-muted">{t.status === "Open" ? "Finding provider" : t.status === "Live" ? "Live now" : t.status === "Submitted" ? "Review photo" : "Tap to open"}</div>
                </div>
                <ChevronRight className="size-4 text-fg" />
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
                <div className="px-5 pb-4 pt-3">
                  <div className="text-xl font-semibold">Pick a spot</div>
                  <p className="mt-1 text-sm text-muted">Tap the map</p>
                  <div className="mt-4 grid grid-cols-2 gap-2.5">
                    <Button disabled={!pos} onClick={() => { if (pos) { const p = { lat: pos.lat, lng: pos.lng }; setPicked(p); setFly(p); } }}><LocateFixed className="size-4" />Near Me</Button>
                    <Button variant="outline" onClick={() => setMode("earn")}>Earn Instead</Button>
                  </div>
                  {streams.filter((st) => !isMine(st)).length > 0 && <LiveNow streams={streams.filter((st) => !isMine(st))} me={w.address} pos={pos} presence={presence} />}
                  {myStreams.length > 0 && <LiveNow streams={myStreams} me={w.address} pos={pos} presence={presence} />}
                  <div className="mt-4 text-xs text-muted">{open.length} open nearby</div>
                </div>
              )}
            </motion.div>
          ) : (
            <motion.div key="earn" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="px-5 pb-4 pt-3">
              <div className="flex items-end justify-between">
                <div>
                  <div className="text-xl font-semibold">Nearby missions</div>
                  <p className="mt-0.5 text-sm text-muted">{pos ? `GPS ±${Math.round(pos.accuracy)} m` : geoError || "Locating…"}</p>
                </div>
                <span className="rounded-lg border border-line bg-panel-2 px-2.5 py-1 text-xs font-semibold tabular text-muted">{nearby.length}</span>
              </div>
              {tasksError && <div className="mt-3"><ErrorNote>{tasksError}</ErrorNote></div>}
              {channelsConfigured && <div className="mt-4"><GoLive pos={pos} onNeedWallet={() => setConnect(true)} /></div>}
              {myStreams.length > 0 && <LiveNow streams={myStreams} me={w.address} pos={pos} presence={presence} />}
              <div className="mt-4 space-y-2.5">
                {nearby.length === 0 && (
                  <div className="rounded-2xl border border-dashed border-line-2 p-6 text-center text-sm text-muted">
                    No missions nearby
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
    <div onClick={onFocus} className={`cursor-pointer rounded-2xl border p-4 transition-opacity ${focused ? "border-mint bg-mint/10" : "border-line-2 bg-panel-2 hover:opacity-95"}`}>
      <div className="flex items-center gap-2 text-xs font-medium text-muted">
        {t.kind === "live" ? <Video className="size-3.5 text-mint" /> : <Camera className="size-3.5 text-fg" />}
        <span>{t.kind === "live" ? `Live · ${t.maxDuration}s` : "Photo"}</span>
        <span>·</span>
        <span>{d === null ? "—" : fmtDistance(d)}</span>
        <span className="ml-auto flex items-center gap-1"><Clock className="size-3" />{mins}m</span>
      </div>
      <div className="mt-2 text-[15px] font-medium leading-snug">{t.description}</div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <div>
          <div className="text-lg font-semibold tabular text-mint">{fmtMON(providerShare(t.budget))} <span className="text-xs font-normal text-muted">MON</span></div>
          {t.kind === "live" && <div className="text-xs text-muted tabular">{fmtMON(providerShare(t.ratePerSecond), 5)} / s</div>}
        </div>
        <Button size="sm" loading={busy} onClick={(e) => { e.stopPropagation(); onAccept(); }}>Accept</Button>
      </div>
    </div>
  );
}

function LiveNow({ streams, me, pos, presence }: { streams: Stream[]; me?: string | null; pos: { lat: number; lng: number } | null; presence: Record<string, Presence> }) {
  return (
    <div className="mt-4">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-live"><Radio className="size-3.5" />Live now</div>
      <div className="space-y-2">
        {streams.map((st) => {
          const yours = st.broadcaster.toLowerCase() === me?.toLowerCase();
          return (
            <Link key={st.id.toString()} href={`/live/${st.id}`} className="flex min-h-14 items-center gap-3 rounded-2xl border border-line-2 bg-panel-2 p-3.5 transition-opacity hover:opacity-90">
              <span className="live-dot" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{st.description}</div>
                <div className="text-xs text-muted">{yours ? (presence[st.id.toString()] === "online" ? "You" : "You · offline") : short(st.broadcaster)} · {fmtMON(st.ratePerSecond, 4)} MON/s{pos ? ` · ${fmtDistance(distanceKm(pos, st))}` : ""}</div>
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
