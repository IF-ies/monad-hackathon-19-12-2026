"use client";
import { Loader2, LocateFixed, MapPinOff } from "lucide-react";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Button, Logo } from "./ui";

export type Fix = { lat: number; lng: number; accuracy: number };
type Status = "checking" | "asking" | "ok" | "denied" | "error";

const Ctx = createContext<Fix | null>(null);
/** The first real GPS fix the gate obtained (null on pages that skip the gate). */
export const useGateFix = () => useContext(Ctx);

// Pages that must open without location: shared moment links (social previews) and the API docs.
const OPEN = [/^\/m\//, /^\/developers/];

/** LENS is location-based: the app opens only after the browser grants location, and starts at that spot. */
export function LocationGate({ children }: { children: ReactNode }) {
  const path = usePathname();
  const open = OPEN.some((re) => re.test(path));
  const [status, setStatus] = useState<Status>("checking");
  const [fix, setFix] = useState<Fix | null>(null);
  const [msg, setMsg] = useState<string>();

  const request = useCallback(() => {
    if (!navigator.geolocation) { setStatus("error"); setMsg("This browser cannot share location."); return; }
    setStatus("asking");
    navigator.geolocation.getCurrentPosition(
      (p) => { setFix({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }); setStatus("ok"); },
      (e) => {
        if (e.code === 1) setStatus("denied");
        else { setStatus("error"); setMsg(e.code === 3 ? "Getting your position took too long." : "Your position is not available right now."); }
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 }
    );
  }, []);

  useEffect(() => {
    if (open || status !== "checking") return;
    let perm: PermissionStatus | null = null;
    const onChange = () => { if (perm?.state === "granted") request(); else if (perm?.state === "denied") setStatus("denied"); };
    (async () => {
      try {
        perm = await navigator.permissions?.query({ name: "geolocation" as PermissionName });
        perm?.addEventListener("change", onChange);
        if (perm?.state === "denied") return setStatus("denied");
      } catch {}
      request(); // shows the browser's permission prompt on first visit
    })();
    return () => perm?.removeEventListener("change", onChange);
  }, [open, status, request]);

  if (open || status === "ok") return <Ctx.Provider value={fix}>{children}</Ctx.Provider>;

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 text-center">
      <Logo size={22} />
      {status === "checking" || status === "asking" ? (
        <>
          <div className="mt-10 flex size-16 items-center justify-center rounded-2xl bg-mint/10"><Loader2 className="size-7 animate-spin text-mint" /></div>
          <h1 className="mt-6 text-xl font-semibold">Allow location to continue</h1>
          <p className="mt-2 max-w-sm text-sm text-muted">LENS connects you with people at real places, so it needs to know where you are. Choose <span className="text-fg">Allow</span> in your browser&apos;s prompt.</p>
          <Button variant="ghost" className="mt-6" onClick={request}><LocateFixed className="size-4" />Ask again</Button>
        </>
      ) : (
        <>
          <div className="mt-10 flex size-16 items-center justify-center rounded-2xl bg-live/10"><MapPinOff className="size-7 text-live" /></div>
          <h1 className="mt-6 text-xl font-semibold">{status === "denied" ? "Location is required" : "Could not find you"}</h1>
          <p className="mt-2 max-w-sm text-sm text-muted">
            {status === "denied"
              ? "LENS only works with your real location. Location is blocked for this site: tap the icon next to the address bar, set Location to Allow, then try again."
              : msg}
          </p>
          <Button className="mt-6" onClick={() => (status === "denied" ? window.location.reload() : request())}><LocateFixed className="size-4" />Try again</Button>
        </>
      )}
    </main>
  );
}
