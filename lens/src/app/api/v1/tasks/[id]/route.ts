import { err, json, notReady, options, parseId, serializeTask } from "@/lib/api";
import { fetchTask } from "@/lib/tasks";

export const OPTIONS = options;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const nr = notReady();
  if (nr) return nr;
  const id = parseId((await ctx.params).id);
  if (id === null) return err("Invalid id");
  try { return json(serializeTask(await fetchTask(id), new URL(req.url).origin)); } catch { return err("Task not found", 404); }
}
