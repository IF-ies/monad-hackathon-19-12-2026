import type { Metadata } from "next";
import { formatEther } from "viem";
import { fetchTask } from "@/lib/tasks";
import MomentView from "./moment-view";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const t = /^\d+$/.test(id) ? await fetchTask(BigInt(id)).catch(() => null) : null;
  const title = t ? `“${t.description}” — seen live on LENS` : "LENS moment";
  const description = t
    ? t.kind === "live"
      ? `${t.usedSeconds}s live, ${Number(formatEther(t.providerPaid + t.feePaid)).toFixed(4)} MON paid by the second, settled on Monad.`
      : `Real-world photo, ${Number(formatEther(t.providerPaid + t.feePaid)).toFixed(4)} MON paid, verified on Monad.`
    : "The real world, on demand.";
  const image = `/api/og/${id}`;
  return {
    title,
    description,
    openGraph: { title, description, images: [{ url: image, width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MomentView id={id} />;
}
