import { err, json, notReady, options, parseId, taskResult } from "@/lib/api";
import { fetchTask } from "@/lib/tasks";

export const OPTIONS = options;

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const nr = notReady();
  if (nr) return nr;
  const id = parseId((await ctx.params).id);
  if (id === null) return err("Invalid id");
  try { return json(await taskResult(await fetchTask(id))); } catch { return err("Task not found", 404); }
}
