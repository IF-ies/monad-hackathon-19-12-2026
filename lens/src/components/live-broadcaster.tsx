"use client";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Hand, Minus, Plus, RotateCw, Camera, Loader2, RefreshCw, Square, Wifi, WifiOff } from "lucide-react";
import type { DataConnection, MediaConnection } from "peerjs";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatEther, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { asMsg, CMD_LABEL, createPeer, isCmd, providerPeerId, requesterPeerId, type Cmd, type Msg } from "@/lib/rtc";
import { isNonce, newNonce, providerBindingMessage, providerChallengeMessage, requesterChallengeMessage, signedBy, verifyReceipt, verifyStart } from "@/lib/session-key";
import type { Task } from "@/lib/tasks";
import { errMsg, useWallet } from "@/lib/wallet";
import { Button, Counter, ErrorNote, TestnetBadge } from "./ui";

type State = "idle" | "starting" | "calling" | "live" | "stalled" | "ended";
type Receipt = { seconds: number; sig: Hex };

/** Provider side: streams the phone camera and collects the requester's signed per-second receipts. */
export function LiveBroadcaster({ task, onSettled }: { task: Task; onSettled: (hash?: Hex) => void }) {
  const w = useWallet();
  const wRef = useRef(w);
  useEffect(() => { wRef.current = w; }, [w]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<Awaited<ReturnType<typeof createPeer>> | null>(null);
  const callRef = useRef<MediaConnection | null>(null);
  const dataRef = useRef<DataConnection | null>(null);
  const receiptRef = useRef<Receipt | null>(null);
  // Per-session ephemeral key, bound to the provider wallet by one signature; answers the viewer's challenges.
  const ephRef = useRef<{ account: PrivateKeyAccount; binding: Hex } | null>(null);
  const startedOnChain = useRef(false);
  const stopRef = useRef(false);
  const goingLive = useRef(false);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [state, setState] = useState<State>("idle");
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [settling, setSettling] = useState(false);
  const [requesterEnded, setRequesterEnded] = useState(false);
  const [command, setCommand] = useState<{ cmd: Cmd; at: number } | null>(null);
  const clearCommand = useCallback(() => setCommand(null), []);
  const [err, setErr] = useState<string>();

  const rate = Number(formatEther(task.ratePerSecond)) * 0.9;
  const maxEarn = rate * task.maxDuration;
  const earned = (receipt?.seconds ?? 0) * rate;

  const dialRef = useRef<() => void>(() => {});
  const retry = useCallback(() => {
    if (retryRef.current || stopRef.current) return;
    retryRef.current = setTimeout(() => { retryRef.current = null; dialRef.current(); }, 2500);
  }, []);

  const dial = useCallback(() => {
    const peer = peerRef.current;
    const eph = ephRef.current;
    if (!peer || !eph || !streamRef.current || stopRef.current) return;
    if (dataRef.current?.open && callRef.current?.open) return;
    const target = requesterPeerId(task.id);
    setState((s) => (s === "live" ? s : "calling"));
    dataRef.current?.close();
    const c = peer.connect(target, { reliable: true });
    dataRef.current = c;
    const myNonce = newNonce();
    let authed = false; // the peer proved it holds this task's session key
    c.on("open", () => {
      c.send({ type: "hello", role: "provider", eph: eph.account.address, binding: eph.binding, nonce: myNonce } satisfies Msg);
    });
    c.on("data", async (raw) => {
      const m = asMsg(raw);
      if (!m || dataRef.current !== c || stopRef.current) return;
      if (!authed) {
        // Nothing (video included) goes to a peer before it proves it is the requester: peer ids are guessable.
        if (m.type !== "auth" || !isNonce(m.nonce)) return;
        if (!(await signedBy(requesterChallengeMessage(task.id, myNonce), m.sig, task.sessionKey))) return c.close();
        if (authed || dataRef.current !== c || stopRef.current || !streamRef.current) return;
        authed = true;
        c.send({ type: "proof", sig: await eph.account.signMessage({ message: providerChallengeMessage(task.id, m.nonce) }) } satisfies Msg);
        callRef.current?.close();
        const call = peer.call(target, streamRef.current);
        callRef.current = call;
        call.on("close", () => { if (!stopRef.current && callRef.current === call) { setState("stalled"); retry(); } });
        return;
      }
      if (m.type === "cmd") {
        if (!isCmd(m.cmd)) return;
        setCommand({ cmd: m.cmd, at: Date.now() });
        navigator.vibrate?.(120);
      } else if (m.type === "receipt") {
        const s = m.seconds;
        if (!Number.isInteger(s) || s <= (receiptRef.current?.seconds ?? 0) || s > task.maxDuration) return;
        // Only keep receipts the contract will accept, so a bad one can never replace a good one.
        if (!(await verifyReceipt(task.sessionKey, task.id, s, m.sig))) return;
        if (s <= (receiptRef.current?.seconds ?? 0)) return; // a newer one landed while verifying
        receiptRef.current = { seconds: s, sig: m.sig };
        setReceipt(receiptRef.current);
        setState("live");
      } else if (m.type === "start" && !startedOnChain.current && wRef.current.mode === "lens") {
        if (!(await verifyStart(task.sessionKey, task.id, m.sig)) || startedOnChain.current) return;
        startedOnChain.current = true; // record the start on-chain (no popup with LENS Wallet)
        wRef.current.write("startSession", [task.id, m.sig]).catch(() => { startedOnChain.current = false; });
      } else if (m.type === "end" && m.by === "requester") {
        stopRef.current = true;
        setRequesterEnded(true);
        setState("ended");
        const s = m.seconds;
        if (typeof s === "number" && Number.isInteger(s) && s > (receiptRef.current?.seconds ?? 0) && s <= task.maxDuration && (await verifyReceipt(task.sessionKey, task.id, s, m.sig))) {
          receiptRef.current = { seconds: s, sig: m.sig! };
          setReceipt(receiptRef.current);
        }
        void claimRef.current?.(); // finalize now with the best receipt we hold
      } else if (m.type === "settled") {
        // Don't trust a peer-supplied tx hash: just re-read the task from the chain.
        onSettled();
      }
    });
    c.on("close", () => { if (!stopRef.current && dataRef.current === c) { setState("stalled"); retry(); } });
    c.on("error", () => { if (!stopRef.current && dataRef.current === c) retry(); });
  }, [task.id, task.sessionKey, task.maxDuration, onSettled, retry]);

  useEffect(() => { dialRef.current = dial; }, [dial]);

  const stopTracks = () => streamRef.current?.getTracks().forEach((t) => t.stop());

  async function goLive() {
    if (goingLive.current) return;
    goingLive.current = true;
    setErr(undefined);
    setState("starting");
    try {
      if (!ephRef.current) {
        const account = privateKeyToAccount(generatePrivateKey()); // memory only, never stored or sent
        const binding = await w.signMessage(providerBindingMessage(task.id, account.address));
        ephRef.current = { account, binding };
      }
      if (stopRef.current) return;
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      if (stopRef.current) { stream.getTracks().forEach((t) => t.stop()); return; } // unmounted while the prompt was open
      streamRef.current = stream;
      if (videoRef.current) { videoRef.current.srcObject = stream; videoRef.current.play().catch(() => {}); }
      const peer = await createPeer(providerPeerId(task.id));
      if (stopRef.current) { peer.destroy(); stopTracks(); return; }
      peerRef.current = peer;
      peer.on("open", () => dialRef.current());
      peer.on("error", (e) => {
        if (e.type === "peer-unavailable") retry(); // requester not online yet
        else if (e.type === "unavailable-id") setErr("This mission is already streaming from another tab (or its channel id is taken).");
        else if (e.type === "network" || e.type === "server-error") { setErr("Signaling network issue — retrying…"); retry(); }
      });
      peer.on("disconnected", () => { if (!stopRef.current && !peer.destroyed) peer.reconnect(); });
    } catch (e) {
      stopTracks();
      streamRef.current = null;
      peerRef.current?.destroy();
      peerRef.current = null;
      setState("idle");
      setErr((e as Error).name === "NotAllowedError" ? "Camera permission denied." : errMsg(e));
    } finally {
      goingLive.current = false;
    }
  }

  async function flip() {
    const next = facing === "environment" ? "user" : "environment";
    let s: MediaStream | null = null;
    try {
      s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: next } }, audio: false });
      if (stopRef.current) { s.getTracks().forEach((t) => t.stop()); return; }
      const track = s.getVideoTracks()[0];
      const sender = callRef.current?.peerConnection?.getSenders().find((x) => x.track?.kind === "video");
      await sender?.replaceTrack(track);
      stopTracks();
      streamRef.current = s;
      if (videoRef.current) videoRef.current.srcObject = s;
      setFacing(next);
    } catch (e) {
      s?.getTracks().forEach((t) => t.stop()); // don't leave a second camera open
      setErr((e as Error).message);
    }
  }

  const claimRef = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => { claimRef.current = endAndClaim; });
  async function endAndClaim() {
    if (settling) return;
    stopRef.current = true;
    setSettling(true);
    setErr(undefined);
    if (dataRef.current?.open) dataRef.current.send({ type: "end", by: "provider" } satisfies Msg);
    callRef.current?.close();
    setState("ended");
    try {
      const r = receiptRef.current;
      const hash = await w.write("settleSession", [task.id, r?.seconds ?? 0, r?.sig ?? "0x"]);
      localStorage.setItem(`lens.tx.settled.${task.id}`, hash);
      if (dataRef.current?.open) dataRef.current.send({ type: "settled", hash } satisfies Msg);
      onSettled(hash);
    } catch (e) {
      setErr(errMsg(e));
      setSettling(false);
    }
  }

  useEffect(() => {
    stopRef.current = false;
    return () => {
      stopRef.current = true;
      if (retryRef.current) clearTimeout(retryRef.current);
      retryRef.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      callRef.current?.close();
      dataRef.current?.close();
      peerRef.current?.destroy();
      peerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (state !== "ended") return;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    if (videoRef.current) videoRef.current.srcObject = null;
  }, [state]);

  const mm = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  const secs = receipt?.seconds ?? 0;

  return (
    <div className="flex h-dvh flex-col bg-ink md:flex-row">
      <div className="relative flex-1 bg-black">
        <video ref={videoRef} playsInline muted autoPlay className={`absolute inset-0 h-full w-full object-cover ${facing === "user" ? "-scale-x-100" : ""}`} />
        <CommandOverlay command={command} onDone={clearCommand} />
        {state === "idle" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-8 text-center">
            <div className="flex size-16 items-center justify-center rounded-2xl bg-mint/10"><Camera className="size-7 text-mint" /></div>
            <div className="max-w-xs text-sm text-muted">Point your camera at what was requested. Avoid filming faces up close or private spaces. Nothing is recorded.</div>
          </div>
        )}
        {(state === "calling" || state === "starting" || state === "stalled") && (
          <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-xl bg-panel/90 px-3 py-2 text-xs text-muted">
            {state === "stalled" ? <WifiOff className="size-4 text-warn" /> : <Loader2 className="size-4 animate-spin text-mint" />}
            {state === "stalled" ? "Reconnecting — billing paused" : "Waiting for the viewer to connect…"}
          </div>
        )}
        <div className="absolute left-4 right-4 top-[max(16px,env(safe-area-inset-top))] flex items-center gap-2">
          {state === "live" ? (
            <span className="flex items-center gap-1.5 rounded-lg bg-live px-2 py-1 text-xs font-semibold text-white"><span className="size-1.5 rounded-full bg-white" />LIVE</span>
          ) : (
            <span className="rounded-lg bg-panel/80 px-2 py-1 text-xs text-muted">{state === "ended" ? "ENDED" : "STANDBY"}</span>
          )}
          <span className="rounded-lg bg-panel/80 px-2 py-1 font-mono text-xs tabular">{mm(secs)} / {mm(task.maxDuration)}</span>
          <span className="ml-auto flex items-center gap-1 rounded-lg bg-panel/80 px-2 py-1 text-xs text-muted">{state === "live" ? <Wifi className="size-3.5 text-mint" /> : <WifiOff className="size-3.5" />}</span>
          {state !== "idle" && state !== "ended" && (
            <button onClick={flip} className="flex size-9 items-center justify-center rounded-lg bg-panel/80 text-fg" aria-label="Switch camera"><RefreshCw className="size-4" /></button>
          )}
        </div>
      </div>

      <motion.aside initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="border-t border-line bg-panel p-5 pb-[max(20px,env(safe-area-inset-bottom))] md:w-[380px] md:border-l md:border-t-0">
        <div className="flex items-center justify-between">
          <span className="text-xs uppercase tracking-wider text-muted">Mission</span>
          <TestnetBadge />
        </div>
        <div className="mt-1 line-clamp-2 text-sm">{task.description}</div>
        <div className="mt-5">
          <div className="text-[11px] uppercase tracking-wider text-muted">You earned</div>
          <div className="relative mt-1 text-5xl font-semibold text-mint">
            <Counter value={earned} />
            <AnimatePresence>
              {secs > 0 && (
                <motion.span key={secs} initial={{ opacity: 1, y: 0 }} animate={{ opacity: 0, y: -26 }} transition={{ duration: 0.9 }} className="absolute -top-1 right-0 font-mono text-sm font-medium text-mint">
                  +{rate.toFixed(4)}
                </motion.span>
              )}
            </AnimatePresence>
          </div>
          <div className="mt-1 text-xs text-dim">MON secured by {secs} signed receipt{secs === 1 ? "" : "s"} · max {maxEarn.toFixed(4)}</div>
        </div>
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-panel-2">
          <motion.div className="h-full bg-mint" initial={{ width: 0 }} animate={{ width: `${(secs / task.maxDuration) * 100}%` }} transition={{ duration: 0.6 }} />
        </div>
        <div className="mt-4"><ErrorNote>{err}</ErrorNote></div>
        {state === "idle" ? (
          <Button size="lg" className="mt-4 w-full" onClick={goLive}><Camera className="size-4" />Go Live</Button>
        ) : requesterEnded ? (
          <div className="mt-4 space-y-2">
            <div className="flex items-center justify-center gap-2 rounded-xl bg-panel-2 py-3 text-sm text-muted"><Loader2 className="size-4 animate-spin" />Viewer ended — settling on Monad…</div>
            {secs > 0 && <Button variant="ghost" className="w-full" loading={settling} onClick={endAndClaim}>Claim now instead</Button>}
          </div>
        ) : (
          <Button variant="danger" size="lg" className="mt-4 w-full" loading={settling} onClick={endAndClaim} disabled={state === "starting"}>
            {!settling && <Square className="size-4 fill-current" />}
            {settling ? "Claiming on Monad…" : "End Session & Claim"}
          </Button>
        )}
      </motion.aside>
    </div>
  );
}

const CMD_ICON: Record<Cmd, typeof ArrowUp> = { left: ArrowLeft, right: ArrowRight, up: ArrowUp, down: ArrowDown, closer: Plus, back: Minus, hold: Hand, pan: RotateCw };

/** Big, glanceable instruction from the viewer ("human drone"). */
export function CommandOverlay({ command, onDone }: { command: { cmd: Cmd; at: number } | null; onDone: () => void }) {
  useEffect(() => {
    if (!command) return;
    const t = setTimeout(onDone, 2600);
    return () => clearTimeout(t);
  }, [command, onDone]);
  const Icon = command ? CMD_ICON[command.cmd] : null;
  return (
    <AnimatePresence>
      {command && Icon && (
        <motion.div key={command.at} initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 1.1 }} transition={{ type: "spring", damping: 16 }} className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-4">
          <motion.div
            animate={command.cmd === "pan" ? { rotate: 360 } : command.cmd === "left" ? { x: [0, -18, 0] } : command.cmd === "right" ? { x: [0, 18, 0] } : command.cmd === "up" ? { y: [0, -18, 0] } : command.cmd === "down" ? { y: [0, 18, 0] } : { scale: [1, 1.12, 1] }}
            transition={{ duration: command.cmd === "pan" ? 1.6 : 0.8, repeat: Infinity, ease: "easeInOut" }}
            className="flex size-28 items-center justify-center rounded-full bg-mint text-ink shadow-[0_0_0_10px_rgba(92,255,177,.18)]"
          >
            <Icon className="size-14" strokeWidth={2.5} />
          </motion.div>
          <div className="rounded-xl bg-black/70 px-4 py-2 text-lg font-semibold text-white backdrop-blur-md">{CMD_LABEL[command.cmd]}</div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
