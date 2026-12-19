import { parseEventLogs } from "viem";
import { err, json, notReady, options } from "@/lib/api";
import { lensEscrowAbi } from "@/lib/abi";
import { ESCROW_ADDRESS, publicClient, txUrl } from "@/lib/chain";

export const OPTIONS = options;

/** Verifies a funding transaction on Monad and returns the task id it created. */
export async function GET(_req: Request, ctx: { params: Promise<{ hash: string }> }) {
  const nr = notReady();
  if (nr) return nr;
  const { hash } = await ctx.params;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) return err("Invalid tx hash");
  try {
    const rc = await publicClient.getTransactionReceipt({ hash: hash as `0x${string}` });
    if (rc.status !== "success") return json({ payment: "failed", tx_hash: hash }, 200);
    const ev = parseEventLogs({ abi: lensEscrowAbi, logs: rc.logs.filter((l) => l.address.toLowerCase() === ESCROW_ADDRESS.toLowerCase()), eventName: "TaskCreated" })[0];
    if (!ev) return err("Transaction did not create a LENS task", 422);
    // A confirmed receipt never changes, so it can be cached.
    return json({ payment: "confirmed", task_id: ev.args.id.toString(), tx_hash: hash, explorer_url: txUrl(hash), block: rc.blockNumber.toString() }, 200, "public, max-age=3600");
  } catch {
    return json({ payment: "pending", tx_hash: hash }, 202);
  }
}
