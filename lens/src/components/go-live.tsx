"use client";
import { Radio } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { encodeFunctionData, parseEther } from "viem";
import { lensChannelsAbi } from "@/lib/channels-abi";
import { CHANNELS_ADDRESS, ticketFromTx } from "@/lib/channels";
import type { Geo } from "@/lib/hooks";
import { policyViolation } from "@/lib/policy";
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
    if (!pos) return setErr("We need your live location to place the stream on the map.");
    const text = desc.trim();
    if (text.length < 4) return setErr("Describe what you are showing.");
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
    <div className="rounded-2xl border border-live/40 bg-live/5 p-4">
      <div className="flex items-center gap-2 font-medium"><Radio className="size-4 text-live" />Go live publicly</div>
      <p className="mt-1 text-xs text-muted">Many people can watch at once — each one pays you by the second.</p>
      <input value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={280} placeholder="e.g. Sunset over Erciyes from the square" className="mt-3 h-11 w-full rounded-xl border border-line bg-ink px-3 text-[15px] outline-none placeholder:text-dim focus:border-line-2" />
      <div className="mt-3 text-xs text-muted">Price per viewer-second (MON)</div>
      <div className="mt-1.5 flex flex-wrap gap-2">{RATES.map((r) => <Chip key={r} active={rate === r} onClick={() => setRate(r)}>{r}</Chip>)}</div>
      <div className="mt-3"><ErrorNote>{err}</ErrorNote></div>
      <Button className="mt-3 w-full" loading={busy} onClick={open}>{w.address ? "Start public stream" : "Connect wallet"}</Button>
    </div>
  );
}
