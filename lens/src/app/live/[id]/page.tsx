"use client";
import { Loader2 } from "lucide-react";
import { useParams } from "next/navigation";
import { ChannelBroadcaster } from "@/components/channel-broadcaster";
import { ChannelViewer } from "@/components/channel-viewer";
import { ErrorNote } from "@/components/ui";
import { useStream } from "@/lib/channels";
import { useWallet } from "@/lib/wallet";

export default function LivePage() {
  const { id } = useParams<{ id: string }>();
  const valid = /^\d+$/.test(id);
  const { stream, error, reload } = useStream(valid ? BigInt(id) : null, 4000);
  const w = useWallet();

  if (!valid || (error && !stream)) return <div className="mx-auto max-w-md p-8"><ErrorNote>Stream not found.</ErrorNote></div>;
  if (!stream) return <div className="flex h-dvh items-center justify-center"><Loader2 className="size-6 animate-spin text-mint" /></div>;
  const mine = w.address?.toLowerCase() === stream.broadcaster.toLowerCase();
  return (
    <main className="relative">
      {mine ? <ChannelBroadcaster stream={stream} reload={reload} /> : <ChannelViewer stream={stream} />}
    </main>
  );
}
