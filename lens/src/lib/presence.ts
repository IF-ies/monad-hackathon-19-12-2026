"use client";
import { useEffect, useRef, useState } from "react";
import { channelPeerId } from "./channels";
import { createPeer } from "./rtc";

export type Presence = "checking" | "online" | "offline";

/**
 * A stream is "live" on-chain until its broadcaster ends it, even if they just closed the tab.
 * This checks whether the broadcaster is actually reachable right now by opening a throwaway
 * data connection to their peer id (they close it immediately: it carries no ticket).
 * Note: "online" means *someone* holds the peer id; viewers still authenticate the media path.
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
    const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; conn: { close: () => void } }>();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const set = (id: string, p: Presence) => { if (!closed) setState((s) => (s[id] === p ? s : { ...s, [id]: p })); };
    const finish = (id: string, p: Presence) => {
      const e = pending.get(id);
      if (!e) return;
      clearTimeout(e.timer);
      pending.delete(id);
      e.conn.close();
      set(id, p);
    };

    const probe = (id: string) => {
      if (!peer || peer.destroyed || peer.disconnected || !peer.open || pending.has(id)) return;
      const c = peer.connect(channelPeerId(BigInt(id)), { reliable: true, metadata: { probe: true } });
      if (!c) return;
      pending.set(id, { timer: setTimeout(() => finish(id, "offline"), 8000), conn: c });
      c.on("open", () => finish(id, "online"));
      c.on("error", () => finish(id, "offline"));
    };
    const round = () => list.forEach(probe);

    (async () => {
      try {
        peer = await createPeer(`lens-probe-${Math.random().toString(36).slice(2, 12)}`);
      } catch {
        return;
      }
      if (closed) return peer.destroy();
      list.forEach((id) => { if (!stateRef.current[id]) set(id, "checking"); });
      peer.on("open", round);
      peer.on("disconnected", () => {
        if (closed || peer?.destroyed) return;
        const t = setTimeout(() => { timers.delete(t); if (!closed && peer && !peer.destroyed) peer.reconnect(); }, 2000);
        timers.add(t);
      });
      peer.on("error", (e) => {
        if (e.type !== "peer-unavailable") return;
        const target = e.message.trim().split(/\s+/).pop();
        const id = list.find((x) => channelPeerId(BigInt(x)) === target);
        if (id) finish(id, "offline");
      });
    })();
    const t = setInterval(round, intervalMs);
    return () => {
      closed = true;
      clearInterval(t);
      timers.forEach(clearTimeout);
      pending.forEach((e) => { clearTimeout(e.timer); e.conn.close(); });
      pending.clear();
      peer?.destroy();
    };
  }, [key, intervalMs]);

  return state;
}
