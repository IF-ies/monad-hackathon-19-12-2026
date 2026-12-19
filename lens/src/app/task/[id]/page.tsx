"use client";
import { ArrowLeft, Camera, Clock, Lock, Loader2, Video } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import type { Hex } from "viem";
import { LiveBroadcaster } from "@/components/live-broadcaster";
import { LiveViewer } from "@/components/live-viewer";
import { PaymentSummary } from "@/components/payment-summary";
import { PhotoCapture, PhotoReview } from "@/components/photo-task";
import { Button, ErrorNote, TestnetBadge } from "@/components/ui";
import { ConnectDialog, WalletButton } from "@/components/wallet-button";
import { fmtMON, short, txUrl } from "@/lib/chain";
import { useGeolocation, useNow, useTask } from "@/lib/hooks";
import { distanceKm, fmtDistance, providerShare, type Task } from "@/lib/tasks";
import { errMsg, useWallet } from "@/lib/wallet";
import { policyViolation } from "@/lib/policy";

const MapView = dynamic(() => import("@/components/map-view"), { ssr: false, loading: () => <div className="absolute inset-0 bg-ink" /> });

export default function TaskPage() {
  const params = useParams<{ id: string }>();
  const id = /^\d+$/.test(params.id) ? BigInt(params.id) : null;
  const { task, error, reload } = useTask(id, 1500);
  const w = useWallet();
  const [settledHash, setSettledHash] = useState<Hex | null>(null);
  const onSettled = useCallback((h?: Hex) => { if (h) setSettledHash(h); reload(); }, [reload]);

  if (!task) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-muted">
        {error ? <ErrorNote>Task not found on-chain.</ErrorNote> : <Loader2 className="size-6 animate-spin text-mint" />}
      </div>
    );
  }

  const me = w.address?.toLowerCase();
  const role = me && me === task.requester.toLowerCase() ? "requester" : me && me === task.provider.toLowerCase() ? "provider" : "viewer";
  const done = task.status === "Completed" || task.status === "Cancelled" || task.status === "Expired";

  // Requester ended and recorded a claim: the provider settles with its receipt (instantly, if online);
  // otherwise anyone can finalize at the claim once the provider's answer window has passed.
  if (!done && task.kind === "live" && task.endedAt > 0 && (task.status === "Accepted" || task.status === "Live")) {
    return <Shell><ClaimPending task={task} role={role} onChange={reload} /></Shell>;
  }

  if (done || settledHash) {
    if (!done) return <Settling hash={settledHash!} />;
    return <PaymentSummary task={task} hint={settledHash} />;
  }

  if (task.status === "Open") return role === "requester" ? <Searching task={task} onChange={reload} /> : <MissionDetail task={task} onChange={reload} />;

  if (task.kind === "live" && (task.status === "Accepted" || task.status === "Live")) {
    if (role === "requester") return <LiveViewer task={task} onSettled={onSettled} />;
    if (role === "provider") return <LiveBroadcaster task={task} onSettled={onSettled} />;
  }
  if (task.kind === "photo") {
    if (task.status === "Accepted" && role === "provider") return <Shell><PhotoCapture task={task} onDone={reload} /></Shell>;
    if (task.status === "Submitted" && role !== "viewer") return <Shell><PhotoReview task={task} canApprove={role === "requester"} onDone={reload} /></Shell>;
    if (task.status === "Accepted" && role === "requester") return <Shell><Waiting text="A provider accepted. Waiting for the photo…" task={task} /></Shell>;
  }
  return <Shell><Waiting text={`This task is ${task.status.toLowerCase()}.`} task={task} /></Shell>;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <div className="flex items-center justify-between px-4 pt-[max(12px,env(safe-area-inset-top))]">
        <Link href="/app" className="flex size-9 items-center justify-center rounded-xl border border-line bg-panel text-muted hover:text-fg"><ArrowLeft className="size-4" /></Link>
        <WalletButton />
      </div>
      {children}
    </div>
  );
}

function Settling({ hash }: { hash: Hex }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
      <Loader2 className="size-7 animate-spin text-mint" />
      <div className="font-medium">Confirming settlement on Monad…</div>
      <a href={txUrl(hash)} target="_blank" rel="noreferrer" className="font-mono text-xs text-muted hover:text-mint">{short(hash, 10)}</a>
    </div>
  );
}

function Waiting({ text, task }: { text: string; task: Task }) {
  return (
    <div className="mx-auto max-w-md px-5 py-10 text-center">
      <Loader2 className="mx-auto size-6 animate-spin text-mint" />
      <div className="mt-3">{text}</div>
      <div className="mt-1 text-sm text-muted">{task.description}</div>
    </div>
  );
}

function Searching({ task, onChange }: { task: Task; onChange: () => void }) {
  const w = useWallet();
  const now = useNow(1000) / 1000;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const left = Math.max(0, Math.floor(task.acceptDeadline - now));
  const expired = left === 0;

  async function act(fn: "cancelTask" | "expireTask") {
    setBusy(true);
    setErr(undefined);
    try { await w.write(fn, [task.id]); onChange(); } catch (e) { setErr(errMsg(e)); setBusy(false); }
  }

  return (
    <main className="relative h-dvh overflow-hidden">
      <MapView center={task} zoom={16} picked={task} interactive={false} />
      <div className="pointer-events-none absolute inset-0 z-[450]">
        {[0, 1, 2].map((i) => <div key={i} className="radar-ring" style={{ top: "40%", animationDelay: `${i}s` }} />)}
      </div>
      <div className="absolute left-3 right-3 top-[max(12px,env(safe-area-inset-top))] z-[600] flex items-center justify-between">
        <Link href="/app" className="flex size-9 items-center justify-center rounded-xl border border-line bg-panel/95 text-muted"><ArrowLeft className="size-4" /></Link>
        <WalletButton />
      </div>
      <div className="absolute bottom-0 left-0 right-0 z-[600] rounded-t-3xl border-t border-line bg-panel p-5 pb-[max(20px,env(safe-area-inset-bottom))] md:bottom-4 md:left-4 md:right-auto md:w-[400px] md:rounded-3xl md:border">
        <div className="flex items-center gap-2 text-sm text-mint">
          <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-mint opacity-75" /><span className="relative inline-flex size-2 rounded-full bg-mint" /></span>
          {expired ? "No one accepted in time" : "Searching for a provider nearby"}
        </div>
        <div className="mt-2 text-lg leading-snug">{task.description}</div>
        <div className="mt-4 flex items-center gap-3 rounded-2xl border border-line bg-ink/60 p-3">
          <Lock className="size-4 text-mint" />
          <div className="flex-1">
            <div className="text-xs text-muted">Locked in escrow on Monad</div>
            <div className="font-semibold tabular">{fmtMON(task.budget)} MON</div>
          </div>
          <TestnetBadge />
        </div>
        <div className="mt-3 flex items-center justify-between text-xs text-muted">
          <span className="flex items-center gap-1"><Clock className="size-3.5" />{expired ? "Expired" : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left to accept`}</span>
          <FundingLink task={task} />
        </div>
        <div className="mt-3"><ErrorNote>{err}</ErrorNote></div>
        {expired ? (
          <Button size="lg" className="mt-3 w-full" loading={busy} onClick={() => act("expireTask")}>Recover funds</Button>
        ) : (
          <Button variant="outline" size="lg" className="mt-3 w-full" loading={busy} onClick={() => act("cancelTask")}>Cancel Request</Button>
        )}
      </div>
    </main>
  );
}

function FundingLink({ task }: { task: Task }) {
  const h = typeof window !== "undefined" ? localStorage.getItem(`lens.tx.created.${task.id}`) : null;
  if (!h) return null;
  return <a href={txUrl(h)} target="_blank" rel="noreferrer" className="font-mono hover:text-mint">tx {short(h, 4)} ↗</a>;
}

function MissionDetail({ task, onChange }: { task: Task; onChange: () => void }) {
  const w = useWallet();
  const router = useRouter();
  const { pos } = useGeolocation(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const [connect, setConnect] = useState(false);

  async function accept() {
    if (!w.address) return setConnect(true);
    const bad = policyViolation(task.description);
    if (bad) return setErr(bad); // the contract cannot check text: refuse requests that skipped the UI check
    setBusy(true);
    setErr(undefined);
    try { await w.write("acceptTask", [task.id]); onChange(); router.refresh(); } catch (e) { setErr(errMsg(e)); setBusy(false); }
  }

  return (
    <main className="relative h-dvh overflow-hidden">
      <MapView center={task} zoom={15} me={pos} tasks={[task]} />
      <div className="absolute left-3 right-3 top-[max(12px,env(safe-area-inset-top))] z-[600] flex items-center justify-between">
        <Link href="/app?mode=earn" className="flex size-9 items-center justify-center rounded-xl border border-line bg-panel/95 text-muted"><ArrowLeft className="size-4" /></Link>
        <WalletButton />
      </div>
      <div className="absolute bottom-0 left-0 right-0 z-[600] rounded-t-3xl border-t border-line bg-panel p-5 pb-[max(20px,env(safe-area-inset-bottom))] md:bottom-4 md:left-4 md:right-auto md:w-[400px] md:rounded-3xl md:border">
        <div className="flex items-center gap-2 text-xs text-muted">
          {task.kind === "live" ? <Video className="size-3.5 text-mint" /> : <Camera className="size-3.5" />}
          {task.kind === "live" ? `Live view · up to ${task.maxDuration}s` : "Photo task"}
          {pos && <span>· {fmtDistance(distanceKm(pos, task))} away</span>}
        </div>
        <div className="mt-2 text-lg leading-snug">{task.description}</div>
        <div className="mt-4 text-3xl font-semibold tabular text-mint">{fmtMON(providerShare(task.budget))} <span className="text-sm font-normal text-muted">MON max</span></div>
        <div className="mt-3"><ErrorNote>{err}</ErrorNote></div>
        <Button size="lg" className="mt-4 w-full" loading={busy} onClick={accept}>Accept Mission</Button>
      </div>
      <ConnectDialog open={connect} onClose={() => setConnect(false)} />
    </main>
  );
}

const CLAIM_WINDOW = 300; // LensEscrow.CLAIM_WINDOW

function ClaimPending({ task, role, onChange }: { task: Task; role: "requester" | "provider" | "viewer"; onChange: () => void }) {
  const w = useWallet();
  const now = useNow(1000) / 1000;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const left = Math.max(0, Math.ceil(task.endedAt + CLAIM_WINDOW - now));
  const spent = task.ratePerSecond * BigInt(task.usedSeconds);
  const canFinalize = role === "provider" || left === 0;

  async function finalize() {
    setBusy(true);
    setErr(undefined);
    try {
      // seconds 0 + no signature = settle at the requester's recorded claim (the provider may pass a better receipt).
      if (role === "provider" || role === "requester") await w.write("settleSession", [task.id, 0, "0x"]);
      else await w.write("expireTask", [task.id]);
      onChange();
    } catch (e) { setErr(errMsg(e)); setBusy(false); }
  }

  return (
    <div className="mx-auto max-w-md px-5 py-10 text-center">
      <Loader2 className="mx-auto size-6 animate-spin text-mint" />
      <div className="mt-3 font-medium">Session ended — settling on Monad</div>
      <div className="mt-1 text-sm text-muted">
        The viewer reported <span className="text-fg tabular">{task.usedSeconds}s</span> ({fmtMON(spent)} MON).
        {role === "provider"
          ? " Collect now, or wait — the provider is always paid at least this."
          : left > 0
            ? ` Waiting for the provider to confirm; if they don't, it can be finalized in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}.`
            : " The provider didn't answer in time — finalize it at the reported seconds."}
      </div>
      <div className="mt-4"><ErrorNote>{err}</ErrorNote></div>
      {canFinalize && (w.address || role !== "viewer") && (
        <Button size="lg" className="mt-4 w-full" loading={busy} onClick={finalize}>{role === "provider" ? "Collect payment now" : "Finalize settlement"}</Button>
      )}
    </div>
  );
}
