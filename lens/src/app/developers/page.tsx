"use client";
import { ArrowUpRight, Loader2, Play, Wallet } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { Address, Hex } from "viem";
import { Button, ErrorNote, Logo, TestnetBadge } from "@/components/ui";
import { ConnectDialog, WalletButton } from "@/components/wallet-button";
import { short, txUrl } from "@/lib/chain";
import { storeSessionKey } from "@/lib/session-key";
import { errMsg, useWallet } from "@/lib/wallet";

const SAMPLE = {
  type: "live",
  latitude: 38.72,
  longitude: 35.48,
  description: "Show me the current crowd level",
  duration: 30,
  budget: "0.03",
  currency: "TEST_MON",
};

const ENDPOINTS = [
  ["POST", "/api/v1/tasks", "Create a task. Returns the funding tx to sign."],
  ["GET", "/api/v1/tx/:hash", "Verify payment, get the task id."],
  ["GET", "/api/v1/tasks/:id", "Task status, read from Monad."],
  ["GET", "/api/v1/tasks/:id/result", "Photo or live-session result + settlement tx."],
  ["GET", "/api/v1/tasks?lat=&lng=&status=open", "Open tasks near a point."],
];

function Code({ children }: { children: string }) {
  return <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap break-all rounded-xl border border-line bg-ink p-4 font-mono text-[12.5px] leading-relaxed text-[#c9ced6]">{children}</pre>;
}

export default function Developers() {
  const w = useWallet();
  const [body, setBody] = useState(JSON.stringify(SAMPLE, null, 2));
  const [res, setRes] = useState<string>("");
  const [status, setStatus] = useState<number | null>(null);
  const [created, setCreated] = useState<{ payment: { to: Address; value: string; data: Hex }; session?: { private_key: Hex } | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const [err, setErr] = useState<string>();
  const [taskId, setTaskId] = useState<string | null>(null);
  const [fundTx, setFundTx] = useState<Hex | null>(null);
  const [live, setLive] = useState<string>("");
  const [connect, setConnect] = useState(false);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  async function send() {
    setBusy(true);
    setErr(undefined);
    setCreated(null);
    setTaskId(null);
    setFundTx(null);
    setLive("");
    try {
      const r = await fetch("/api/v1/tasks", { method: "POST", headers: { "content-type": "application/json" }, body });
      const j = await r.json();
      setStatus(r.status);
      setRes(JSON.stringify(j, null, 2));
      if (r.ok) setCreated(j);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    if (!created) return;
    if (!w.address) return setConnect(true);
    setPaying(true);
    setErr(undefined);
    try {
      if (created.session?.private_key) storeSessionKey(created.session.private_key); // lets this browser watch the live task
      const hash = await w.sendRaw({ to: created.payment.to, data: created.payment.data, value: BigInt(created.payment.value) });
      setFundTx(hash);
      const r = await fetch(`/api/v1/tx/${hash}`);
      const j = await r.json();
      setStatus(r.status);
      setRes(`GET /api/v1/tx/${short(hash, 6)}\n\n` + JSON.stringify(j, null, 2));
      if (j.task_id) {
        setTaskId(j.task_id);
        localStorage.setItem(`lens.tx.created.${j.task_id}`, hash);
      }
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setPaying(false);
    }
  }

  useEffect(() => {
    if (!taskId) return;
    const tick = async () => {
      const r = await fetch(`/api/v1/tasks/${taskId}`);
      setLive(JSON.stringify(await r.json(), null, 2));
    };
    tick();
    poll.current = setInterval(tick, 2500);
    return () => { if (poll.current) clearInterval(poll.current); };
  }, [taskId]);

  const curl = `curl -X POST ${origin || "https://<host>"}/api/v1/tasks \\\n  -H "content-type: application/json" \\\n  -d '${JSON.stringify(SAMPLE)}'`;

  return (
    <main className="mx-auto min-h-dvh w-full max-w-6xl px-5 pb-12 pt-[max(16px,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-3"><Logo size={18} /><span className="text-sm text-muted">/ Human API</span></div>
        <div className="flex items-center gap-2"><Link href="/app" className="hidden text-sm text-muted hover:text-fg md:block">Open app</Link><WalletButton /></div>
      </header>

      <section className="mt-10 max-w-2xl">
        <div className="flex items-center gap-2"><h1 className="text-3xl font-semibold tracking-tight">Give your AI eyes on the real world</h1></div>
        <p className="mt-3 text-muted">One REST call asks a human nearby to show a place live or take a photo. Payment is locked in escrow on Monad before the task goes live, and the result comes back with an on-chain settlement.</p>
      </section>

      <section className="mt-8 grid gap-2 md:grid-cols-2">
        {ENDPOINTS.map(([m, p, d]) => (
          <div key={p} className="flex items-start gap-3 rounded-xl border border-line bg-panel px-4 py-3">
            <span className={`mt-0.5 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold ${m === "POST" ? "bg-mint/15 text-mint" : "bg-[#4d9bff]/15 text-[#8fbfff]"}`}>{m}</span>
            <div className="min-w-0"><div className="truncate font-mono text-sm">{p}</div><div className="text-xs text-muted">{d}</div></div>
          </div>
        ))}
      </section>

      <section className="mt-10 grid gap-6 lg:grid-cols-2">
        <div>
          <div className="mb-2 flex items-center justify-between">
            <div className="font-medium">Playground</div>
            <span className="font-mono text-xs text-muted">POST /api/v1/tasks</span>
          </div>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} spellCheck={false} rows={11} className="w-full rounded-xl border border-line bg-ink p-4 font-mono text-[12.5px] leading-relaxed outline-none focus:border-mint/60" />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={send} loading={busy}><Play className="size-4" />Send request</Button>
            {created && !taskId && (
              <Button variant="outline" onClick={pay} loading={paying}><Wallet className="size-4" />{w.address ? "Fund with connected wallet" : "Connect wallet to fund"}</Button>
            )}
            {taskId && <Link href={`/task/${taskId}`}><Button variant="outline">Open task #{taskId} <ArrowUpRight className="size-4" /></Button></Link>}
          </div>
          <div className="mt-3"><ErrorNote>{err}</ErrorNote></div>
          <div className="mt-6 mb-2 text-sm text-muted">cURL</div>
          <Code>{curl}</Code>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <div className="font-medium">Response</div>
            <div className="flex items-center gap-2">{status && <span className={`font-mono text-xs ${status < 300 ? "text-mint" : "text-live"}`}>{status}</span>}<TestnetBadge /></div>
          </div>
          <Code>{res || "// Send a request to see the response"}</Code>
          {fundTx && (
            <a href={txUrl(fundTx)} target="_blank" rel="noreferrer" className="mt-2 flex items-center gap-1 font-mono text-xs text-muted hover:text-mint">Funding tx {short(fundTx, 8)} <ArrowUpRight className="size-3.5" /></a>
          )}
          {taskId && (
            <>
              <div className="mb-2 mt-6 flex items-center gap-2 text-sm text-muted"><Loader2 className="size-3.5 animate-spin text-mint" />Live status · GET /api/v1/tasks/{taskId}</div>
              <Code>{live || "…"}</Code>
            </>
          )}
        </div>
      </section>
      <ConnectDialog open={connect} onClose={() => setConnect(false)} />
    </main>
  );
}
