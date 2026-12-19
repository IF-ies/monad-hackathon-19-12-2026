"use client";
import { Radio } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { encodeFunctionData, parseEther } from "viem";
import { lensChannelsAbi } from "@/lib/channels-abi";
import { CHANNELS_ADDRESS, ticketFromTx } from "@/lib/channels";
import type { Geo } from "@/lib/hooks";
import { policyViolation } from "@/lib/policy";
import { maskProfanity } from "@/lib/profanity";
import { errMsg, useWallet } from "@/lib/wallet";
import { Button, Chip, ErrorNote } from "./ui";

const RATES = ["0.0002", "0.0005", "0.001", "0.002"];

/** Open a public stream at your real GPS position; anyone can join and pay per second. */
export function GoLive({ pos, onNeedWallet }: { pos: Geo | null; onNeedWallet: () => void }) {
  const w = useWallet();
  const router = useRouter();
  const [desc, setDesc] = useState("");
  const [rate, setRate] = useState("0.0005");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();

  async function open() {
    if (!w.address) return onNeedWallet();
    if (!pos) return setErr("Location needed");
    // Same cleanup as chat (no control / zero-width / bidi-override chars); the contract caps the title at 280 bytes.
    const text = desc.replace(/\s+/g, " ").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "").trim();
    if (text.length < 4) return setErr("Add a title");
    if (new TextEncoder().encode(text).length > 280) return setErr("Title is too long");
    if (maskProfanity(text) !== text) return setErr("Please keep the title clean");
    const bad = policyViolation(text);
    if (bad) return setErr(bad);
    setBusy(true);
    setErr(undefined);
    try {
      const hash = await w.sendRaw({
        to: CHANNELS_ADDRESS,
        data: encodeFunctionData({ abi: lensChannelsAbi, functionName: "openStream", args: [Math.round(pos.lat * 1e6), Math.round(pos.lng * 1e6), parseEther(rate), text] }),
        value: 0n,
      });
      router.push(`/live/${await ticketFromTx(hash)}`);
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-live/40 bg-panel-2 p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 font-semibold"><Radio className="size-4 text-live" />Go live</div>
        <span className="text-xs text-muted">Earn per second</span>
      </div>
      <input
        value={desc}
        onChange={(e) => setDesc(e.target.value)}
        maxLength={280}
        placeholder="Stream title"
        className="mt-3 h-11 w-full rounded-xl border border-line-2 bg-ink px-3.5 text-[15px] text-fg outline-none placeholder:text-muted focus:border-mint"
      />
      <div className="mt-3 text-xs font-semibold uppercase tracking-wider text-muted">MON / second</div>
      <div className="mt-1.5 flex flex-wrap gap-2">{RATES.map((r) => <Chip key={r} active={rate === r} onClick={() => setRate(r)}>{r}</Chip>)}</div>
      <div className="mt-3"><ErrorNote>{err}</ErrorNote></div>
      <Button variant="ghost" className="mt-3 w-full border-live/50 bg-live/12 font-semibold text-fg" loading={busy} onClick={open}>
        <Radio className="size-4 text-live" />{w.address ? "Go Live" : "Connect Wallet"}
      </Button>
    </div>
  );
}
