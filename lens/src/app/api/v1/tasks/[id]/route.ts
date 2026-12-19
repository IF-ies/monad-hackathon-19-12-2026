import { err, json, notReady, options, serializeTask } from "@/lib/api";
import { fetchTask } from "@/lib/tasks";

export const OPTIONS = options;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const nr = notReady();
  if (nr) return nr;
  const { id } = await ctx.params;
  if (!/^\d+$/.test(id)) return err("Invalid id");
  try { return json(serializeTask(await fetchTask(BigInt(id)), new URL(req.url).origin)); } catch { return err("Task not found", 404); }
}
