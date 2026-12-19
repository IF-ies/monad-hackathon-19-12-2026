import { err, json, notReady, options, taskResult } from "@/lib/api";
import { fetchTask } from "@/lib/tasks";

export const OPTIONS = options;

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const nr = notReady();
  if (nr) return nr;
  const { id } = await ctx.params;
  if (!/^\d+$/.test(id)) return err("Invalid id");
  try { return json(await taskResult(await fetchTask(BigInt(id)))); } catch { return err("Task not found", 404); }
}
