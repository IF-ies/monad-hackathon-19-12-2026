"use client";
import { Camera, MapPin, Video } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { parseEther, parseEventLogs } from "viem";
import { lensEscrowAbi } from "@/lib/abi";
import { fmtMON, publicClient } from "@/lib/chain";
import { policyViolation } from "@/lib/policy";
import { createSessionKey } from "@/lib/session-key";
import { providerShare } from "@/lib/tasks";
import { errMsg, useWallet } from "@/lib/wallet";
import { Button, Chip, ErrorNote, TestnetBadge } from "./ui";
import type { LatLng } from "./map-view";

const DURATIONS = [15, 30, 60, 120];
const RATES = ["0.0005", "0.001", "0.002", "0.005"];
const PRICES = ["0.005", "0.01", "0.02", "0.05"];
const IDEAS = ["How crowded is it right now?", "Show me the snow on the slopes", "Is the shop open? Show the entrance", "What does the beach look like?"];

export function CreateRequest({ spot, place, onNeedWallet }: { spot: LatLng; place?: string | null; onNeedWallet: () => void }) {
  const w = useWallet();
  const router = useRouter();
  const [kind, setKind] = useState<"live" | "photo">("live");
  const [desc, setDesc] = useState("");
  const [duration, setDuration] = useState(30);
  const [rate, setRate] = useState("0.001");
  const [price, setPrice] = useState("0.01");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();

  const total = useMemo(() => (kind === "live" ? parseEther(rate) * BigInt(duration) : parseEther(price)), [kind, rate, duration, price]);
  const violation = desc ? policyViolation(desc) : null;

  async function submit() {
    if (!w.address) return onNeedWallet();
    setErr(undefined);
    if (!desc.trim()) return setErr("Describe what you want to see.");
    if (violation) return setErr(violation);
    if (w.balance !== undefined && w.balance < total) return setErr("Not enough test MON in this wallet.");
    setBusy(true);
    try {
      const sessionKey = kind === "live" ? createSessionKey() : "0x0000000000000000000000000000000000000000";
      const hash = await w.write(
        "createTask",
        [kind === "live" ? 0 : 1, Math.round(spot.lat * 1e6), Math.round(spot.lng * 1e6), kind === "live" ? parseEther(rate) : 0n, kind === "live" ? duration : 0, 900, sessionKey, desc.trim()],
        total
      );
      const rc = await publicClient.getTransactionReceipt({ hash });
      const ev = parseEventLogs({ abi: lensEscrowAbi, logs: rc.logs, eventName: "TaskCreated" })[0];
      localStorage.setItem(`lens.tx.created.${ev.args.id}`, hash);
      router.push(`/task/${ev.args.id}`);
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5 px-5 pb-2 pt-3">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-mint/10"><MapPin className="size-4 text-mint" /></div>
        <div className="min-w-0">
          <div className="truncate font-medium">{place || "Selected location"}</div>
          <div className="font-mono text-xs text-muted">{spot.lat.toFixed(5)}, {spot.lng.toFixed(5)}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1 rounded-xl bg-panel-2 p-1">
        {(["live", "photo"] as const).map((k) => (
          <button key={k} onClick={() => setKind(k)} className={`flex h-10 items-center justify-center gap-2 rounded-lg text-sm font-medium transition ${kind === k ? "bg-line-2 text-fg" : "text-muted"}`}>
            {k === "live" ? <Video className="size-4" /> : <Camera className="size-4" />}
            {k === "live" ? "Live View" : "Photo Task"}
          </button>
        ))}
      </div>

      <div>
        <label className="text-xs uppercase tracking-wider text-muted">What do you want to see?</label>
        <textarea value={desc} onChange={(e) => setDesc(e.target.value.slice(0, 280))} rows={2} placeholder="e.g. How crowded is the entrance right now?" className="mt-2 w-full resize-none rounded-xl border border-line bg-panel-2 px-3 py-2.5 text-[15px] outline-none placeholder:text-dim focus:border-mint/60" />
        {!desc && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {IDEAS.map((i) => <button key={i} onClick={() => setDesc(i)} className="rounded-lg border border-line px-2 py-1 text-xs text-muted hover:text-fg">{i}</button>)}
          </div>
        )}
      </div>

      {kind === "live" ? (
        <>
          <div>
            <label className="text-xs uppercase tracking-wider text-muted">Max duration</label>
            <div className="mt-2 flex gap-2">{DURATIONS.map((d) => <Chip key={d} active={duration === d} onClick={() => setDuration(d)}>{d < 60 ? `${d}s` : `${d / 60} min`}</Chip>)}</div>
          </div>
          <div>
            <label className="text-xs uppercase tracking-wider text-muted">Price per second</label>
            <div className="mt-2 flex flex-wrap gap-2">{RATES.map((r) => <Chip key={r} active={rate === r} onClick={() => setRate(r)}>{r}</Chip>)}</div>
          </div>
        </>
      ) : (
        <div>
          <label className="text-xs uppercase tracking-wider text-muted">Fixed price</label>
          <div className="mt-2 flex flex-wrap gap-2">{PRICES.map((p) => <Chip key={p} active={price === p} onClick={() => setPrice(p)}>{p}</Chip>)}</div>
        </div>
      )}

      <div className="rounded-2xl border border-line bg-ink/60 p-4">
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted">{kind === "live" ? "Max budget (locked)" : "Price (locked)"}</span>
          <TestnetBadge />
        </div>
        <div className="mt-1 text-3xl font-semibold tabular">{fmtMON(total)} <span className="text-base text-muted">MON</span></div>
        <div className="mt-2 space-y-1 text-xs text-muted">
          {kind === "live" && <div className="flex justify-between"><span>{rate} MON × {duration}s</span><span>You only pay for seconds watched</span></div>}
          <div className="flex justify-between"><span>Provider earns (90%)</span><span className="tabular">{fmtMON(providerShare(total))}</span></div>
          <div className="flex justify-between"><span>Unused budget</span><span>Refunded automatically</span></div>
        </div>
      </div>

      <ErrorNote>{err || violation}</ErrorNote>
      <Button size="lg" className="w-full" loading={busy} onClick={submit}>
        {w.address ? (busy ? "Locking funds on Monad…" : "Confirm & Fund Task") : "Connect wallet to continue"}
      </Button>
    </div>
  );
}
