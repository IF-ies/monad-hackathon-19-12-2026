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
const IDEAS = ["How crowded is it?", "Check the weather", "Is it open?", "Show the view"];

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
    if (!desc.trim()) return setErr("Add a description");
    if (violation) return setErr(violation);
    if (w.balance !== undefined && w.balance < total) return setErr("Insufficient MON balance");
    setBusy(true);
    try {
      const sessionKey = kind === "live" ? createSessionKey() : "0x0000000000000000000000000000000000000000";
      const hash = await w.write(
        "createTask",
        [kind === "live" ? 0 : 1, Math.round(spot.lat * 1e6), Math.round(spot.lng * 1e6), kind === "live" ? parseEther(rate) : 0n, kind === "live" ? duration : 0, 900, sessionKey, desc.trim()],
        total
      );
      // write() already saw status === success; the fallback transport may hit a lagging RPC, so wait rather than get.
      const rc = await publicClient.waitForTransactionReceipt({ hash });
      const ev = parseEventLogs({ abi: lensEscrowAbi, logs: rc.logs, eventName: "TaskCreated" })[0];
      if (!ev) throw new Error("Funded, but the task id could not be read. Find it in History.");
      localStorage.setItem(`lens.tx.created.${ev.args.id}`, hash);
      router.push(`/task/${ev.args.id}`);
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 px-5 pb-3 pt-3">
      <div className="flex items-center gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-mint/30 bg-mint/12"><MapPin className="size-4 text-mint" /></div>
        <div className="min-w-0">
          <div className="truncate font-semibold">{place || "Pinned spot"}</div>
          <div className="font-mono text-xs text-muted">{spot.lat.toFixed(5)}, {spot.lng.toFixed(5)}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-line bg-panel-2 p-1">
        {(["live", "photo"] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setKind(k)}
            className={`flex h-11 items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-opacity ${
              kind === k ? "border border-line-2 bg-panel text-fg" : "text-muted hover:opacity-85"
            }`}
          >
            {k === "live" ? <Video className="size-4 text-mint" /> : <Camera className="size-4 text-mint" />}
            {k === "live" ? "Live View" : "Photo"}
          </button>
        ))}
      </div>

      <div>
        <label className="text-xs font-semibold uppercase tracking-wider text-muted">What to show</label>
        <textarea
          value={desc}
          onChange={(e) => setDesc(e.target.value.slice(0, 280))}
          rows={2}
          placeholder="Describe the view…"
          className="mt-1.5 w-full resize-none rounded-xl border border-line-2 bg-panel-2 px-3.5 py-2.5 text-[15px] text-fg outline-none placeholder:text-muted focus:border-mint"
        />
        {!desc && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {IDEAS.map((i) => (
              <button
                key={i}
                type="button"
                onClick={() => setDesc(i)}
                className="min-h-11 rounded-xl border border-line-2 bg-panel-2 px-3 text-xs font-medium text-muted transition-opacity hover:opacity-90"
              >
                {i}
              </button>
            ))}
          </div>
        )}
      </div>

      {kind === "live" ? (
        <>
          <div>
            <label className="text-xs font-semibold uppercase tracking-wider text-muted">Max duration</label>
            <div className="mt-1.5 flex flex-wrap gap-2">{DURATIONS.map((d) => <Chip key={d} active={duration === d} onClick={() => setDuration(d)}>{d < 60 ? `${d}s` : `${d / 60}m`}</Chip>)}</div>
          </div>
          <div>
            <label className="text-xs font-semibold uppercase tracking-wider text-muted">MON / second</label>
            <div className="mt-1.5 flex flex-wrap gap-2">{RATES.map((r) => <Chip key={r} active={rate === r} onClick={() => setRate(r)}>{r}</Chip>)}</div>
          </div>
        </>
      ) : (
        <div>
          <label className="text-xs font-semibold uppercase tracking-wider text-muted">Price (MON)</label>
          <div className="mt-1.5 flex flex-wrap gap-2">{PRICES.map((p) => <Chip key={p} active={price === p} onClick={() => setPrice(p)}>{p}</Chip>)}</div>
        </div>
      )}

      <div className="rounded-2xl border border-line bg-ink/80 p-4">
        <div className="flex items-center justify-between text-xs font-medium">
          <span className="text-muted">{kind === "live" ? "Max locked" : "Locked price"}</span>
          <TestnetBadge />
        </div>
        <div className="mt-1 text-3xl font-semibold tabular">{fmtMON(total)} <span className="text-base text-muted">MON</span></div>
        <div className="mt-2.5 space-y-1 text-xs text-muted">
          {kind === "live" && <div className="flex justify-between"><span>{rate} × {duration}s</span><span>Pay per second</span></div>}
          <div className="flex justify-between"><span>Provider (90%)</span><span className="tabular">{fmtMON(providerShare(total))} MON</span></div>
          <div className="flex justify-between"><span>Unused funds</span><span>Auto-refunded</span></div>
        </div>
      </div>

      <ErrorNote>{err || violation}</ErrorNote>
      <Button size="lg" className="w-full" loading={busy} onClick={submit}>
        {w.address ? (busy ? "Locking funds…" : "Confirm & Fund") : "Connect Wallet"}
      </Button>
    </div>
  );
}
