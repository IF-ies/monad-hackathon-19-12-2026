"use client";
import { Camera, Check, Clock, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { bytesToHex } from "viem";
import { fetchPhoto, providerShare, type Task } from "@/lib/tasks";
import { fmtMON } from "@/lib/chain";
import { useNow } from "@/lib/hooks";
import { errMsg, useWallet } from "@/lib/wallet";
import { Button, ErrorNote, TestnetBadge } from "./ui";

const MAX_BYTES = 90_000;

async function compress(file: File): Promise<Blob> {
  const img = await createImageBitmap(file);
  let dim = 960;
  let q = 0.72;
  for (let i = 0; i < 8; i++) {
    const scale = Math.min(1, dim / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), "image/jpeg", q));
    if (blob.size <= MAX_BYTES) return blob;
    if (q > 0.45) q -= 0.12;
    else dim = Math.round(dim * 0.8);
  }
  throw new Error("Could not compress photo enough");
}

/** Provider: take a real photo in-app, store it on-chain as event data. */
export function PhotoCapture({ task, onDone }: { task: Task; onDone: () => void }) {
  const w = useWallet();
  const input = useRef<HTMLInputElement>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();

  async function pick(f?: File) {
    if (!f) return;
    setErr(undefined);
    try {
      const b = await compress(f);
      setBlob(b);
      setPreview((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(b); });
    } catch (e) { setErr((e as Error).message); }
  }

  async function submit() {
    if (!blob) return;
    setBusy(true);
    setErr(undefined);
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await w.write("submitPhoto", [task.id, bytesToHex(bytes), note.slice(0, 280)]);
      onDone();
    } catch (e) { setErr(errMsg(e)); setBusy(false); }
  }

  return (
    <div className="mx-auto w-full max-w-md space-y-4 px-5 py-6">
      <div className="flex items-center justify-between"><span className="text-xs font-semibold uppercase tracking-wider text-muted">Photo mission</span><TestnetBadge /></div>
      <div className="text-lg font-medium">{task.description}</div>
      <div className="text-sm text-muted">Earn <span className="font-semibold text-mint tabular">{fmtMON(providerShare(task.budget))} MON</span></div>
      <input ref={input} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
      {preview ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview} alt="Your photo" className="w-full rounded-2xl border border-line" />
      ) : (
        <button onClick={() => input.current?.click()} className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line-2 bg-panel font-medium text-fg transition-opacity hover:opacity-90">
          <Camera className="size-8 text-mint" />Take Photo
        </button>
      )}
      {preview && <Button variant="outline" className="w-full" onClick={() => input.current?.click()}>Retake Photo</Button>}
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note" className="h-11 w-full rounded-xl border border-line-2 bg-panel-2 px-3.5 text-fg outline-none placeholder:text-muted focus:border-mint" />
      <ErrorNote>{err}</ErrorNote>
      <Button size="lg" className="w-full" disabled={!blob} loading={busy} onClick={submit}>{busy ? "Submitting…" : "Submit Photo"}</Button>
      <p className="text-center text-xs text-muted">Stored on-chain</p>
    </div>
  );
}

/** Requester (or provider) view of a submitted photo. */
export function PhotoReview({ task, canApprove, onDone }: { task: Task; canApprove: boolean; onDone: () => void }) {
  const w = useWallet();
  const [photo, setPhoto] = useState<{ dataUrl: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();

  useEffect(() => { fetchPhoto(task).then(setPhoto).catch((e) => setErr(e.message)); }, [task.id, task.photoBlock]); // eslint-disable-line react-hooks/exhaustive-deps

  async function approve() {
    setBusy(true);
    setErr(undefined);
    try { await w.write("approvePhoto", [task.id]); onDone(); } catch (e) { setErr(errMsg(e)); setBusy(false); }
  }
  const claimAt = task.endedAt + 3600;
  const now = useNow(5000) / 1000;
  const canClaim = !canApprove && now > claimAt;

  return (
    <div className="mx-auto w-full max-w-md space-y-4 px-5 py-6">
      <div className="flex items-center justify-between"><span className="text-xs font-semibold uppercase tracking-wider text-muted">Photo review</span><TestnetBadge /></div>
      <div className="text-lg font-medium">{task.description}</div>
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photo.dataUrl} alt="Delivered" className="w-full rounded-2xl border border-line" />
      ) : (
        <div className="flex aspect-[4/3] items-center justify-center rounded-2xl border border-line bg-panel"><Loader2 className="size-6 animate-spin text-mint" /></div>
      )}
      {photo?.note && <div className="rounded-xl border border-line bg-panel-2 p-3 text-sm">{photo.note}</div>}
      <ErrorNote>{err}</ErrorNote>
      {canApprove ? (
        <Button size="lg" className="w-full" loading={busy} onClick={approve}><Check className="size-4" />Approve & Pay {fmtMON(task.budget)} MON</Button>
      ) : canClaim ? (
        <Button size="lg" className="w-full" loading={busy} onClick={async () => { setBusy(true); try { await w.write("claimPhoto", [task.id]); onDone(); } catch (e) { setErr(errMsg(e)); setBusy(false); } }}>Claim Payment</Button>
      ) : (
        <div className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line bg-panel-2 px-4 py-3 text-sm text-muted"><Clock className="size-4" />Awaiting approval</div>
      )}
    </div>
  );
}
