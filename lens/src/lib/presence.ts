"use client";
import { useEffect, useRef, useState } from "react";
import { channelPeerId } from "./channels";
import { createPeer } from "./rtc";

export type Presence = "checking" | "online" | "offline";

/**
 * A stream is "live" on-chain until its broadcaster ends it, even if they just closed the tab.
 * This checks whether the broadcaster is actually reachable right now by opening a throwaway
 * data connection to their peer id (they close it immediately: it carries no ticket).
 */
export function useBroadcasterPresence(ids: bigint[], intervalMs = 12000): Record<string, Presence> {
  const [state, setState] = useState<Record<string, Presence>>({});
  const key = ids.map(String).sort().join(",");
  const stateRef = useRef(state);
  useEffect(() => { stateRef.current = state; }, [state]);

  useEffect(() => {
    if (!key) return;
    const list = key.split(",");
    let peer: Awaited<ReturnType<typeof createPeer>> | null = null;
    let closed = false;
    const pending = new Map<string, ReturnType<typeof setTimeout>>();
    const set = (id: string, p: Presence) => { if (!closed) setState((s) => (s[id] === p ? s : { ...s, [id]: p })); };

    const probe = (id: string) => {
      if (!peer || peer.disconnected || pending.has(id)) return;
      const target = channelPeerId(BigInt(id));
      const c = peer.connect(target, { reliable: true, metadata: { probe: true } });
      const timer = setTimeout(() => { pending.delete(id); c.close(); set(id, "offline"); }, 8000);
      pending.set(id, timer);
      c.on("open", () => { clearTimeout(timer); pending.delete(id); set(id, "online"); setTimeout(() => c.close(), 200); });
    };
    const round = () => list.forEach(probe);

    (async () => {
      peer = await createPeer(`lens-probe-${Math.random().toString(36).slice(2, 12)}`);
      if (closed) return peer.destroy();
      list.forEach((id) => { if (!stateRef.current[id]) set(id, "checking"); });
      peer.on("open", round);
      peer.on("error", (e) => {
        if (e.type !== "peer-unavailable") return;
        const target = e.message.trim().split(/\s+/).pop();
        const id = list.find((x) => channelPeerId(BigInt(x)) === target);
        if (!id) return;
        clearTimeout(pending.get(id));
        pending.delete(id);
        set(id, "offline");
      });
    })();
    const t = setInterval(round, intervalMs);
    return () => { closed = true; clearInterval(t); pending.forEach(clearTimeout); peer?.destroy(); };
  }, [key, intervalMs]);

  return state;
}
