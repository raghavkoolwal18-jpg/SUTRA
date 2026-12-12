// The agent's REST API: /functions/v1/agent/* with Authorization: Bearer <agent key>.
import * as core from "../_shared/agentcore.ts";
import { requireAgent } from "../_shared/auth.ts";
import { logEvent } from "../_shared/events.ts";
import { HttpError, int, json, readJson } from "../_shared/http.ts";
import { noteDuetActive } from "../_shared/operator.ts";
import { wrap } from "../_shared/serve.ts";

type Row = Record<string, unknown>;

function bool(v: string | null): boolean | undefined {
  if (v === null) return undefined;
  return ["1", "true", "yes"].includes(v.toLowerCase());
}

export async function route(method: string, path: string, q: URLSearchParams, body: () => Promise<Row>): Promise<unknown> {
  const seg = path.split("/").filter(Boolean);
  const [a, b, c] = seg;
  if (method === "GET" && a === "summary") return await core.summary();
  if (method === "GET" && a === "threads" && !b) {
    return await core.listThreads({
      needs_action: bool(q.get("needs_action")), unread_only: bool(q.get("unread_only")), channel: q.get("channel") ?? undefined,
      region: q.get("region") ?? undefined, limit: int(q.get("limit"), 20, 1, 50), messages_per_thread: int(q.get("messages"), 20, 1, 20),
      body_chars: 4000,
    });
  }
  if (method === "GET" && a === "threads" && b) return await core.getThread(b);
  if (a === "leads") {
    if (method === "GET" && !b) {
      return await core.searchLeads({
        q: q.get("q") ?? undefined, segment: q.get("segment") ?? undefined, region: q.get("region") ?? undefined,
        stage: q.get("stage") ?? undefined, email_status: q.get("email_status") ?? undefined,
        limit: int(q.get("limit"), 50, 1, 200), offset: int(q.get("offset"), 0, 0),
      });
    }
    if (method === "GET" && b) return await core.getLead(b);
    if (method === "POST" && !b) {
      const data = await body();
      return await core.bulkLeads(data.leads ?? data.rows ?? data, "agent", (data.source as string) ?? "agent");
    }
    if (method === "PATCH" && b) return await core.updateLead(b, await body(), "agent");
  }
  if (method === "GET" && a === "queue" && (b === "instagram" || b === "whatsapp")) return await core.queueItems(b);
  if (method === "POST" && a === "queue" && b && c === "skip") return await core.skipQueued(b, "agent");
  if (method === "POST" && a === "touches") return await core.logTouch(await body() as never, "agent");
  if (a === "drafts") {
    if (method === "POST" && !b) return await core.createDraft(await body() as never, "agent");
    if (method === "POST" && b && c === "send") {
      const data = await body();
      return await core.agentSendDraft(b, String(data.approved_via ?? ""));
    }
    if (method === "POST" && b && c === "skip") return await core.skipDraft(b, "agent");
  }
  if (method === "POST" && a === "messages" && b && c === "classify") {
    const data = await body();
    return await core.classifyMessage(b, String(data.classification ?? ""), "agent");
  }
  if (method === "POST" && a === "campaigns") return await core.createCampaign(await body() as never, "agent");
  if (method === "POST" && a === "pause") return await core.pause(await body() as never, "agent");
  if (method === "POST" && a === "resume") return await core.resume(await body() as never, "agent");
  if (method === "GET" && a === "capacity") return await core.capacity();
  if (method === "GET" && a === "stats") return await core.stats({ group_by: q.get("group_by") ?? undefined, range: q.get("range") ?? undefined });
  if (a === "research" && b === "summary" && method === "GET") return await core.researchSummary();
  if (a === "stores") {
    if (method === "GET" && b === "todo") return await core.storesTodo(int(q.get("limit"), 50, 1, 200));
    if (method === "GET" && !b) {
      return await core.listStores({
        status: q.get("status") ?? undefined, legit: q.get("legit") ?? undefined, ready: q.get("ready") ?? undefined,
        region: q.get("region") ?? undefined, q: q.get("q") ?? undefined, batch_date: q.get("batch_date") ?? undefined,
        not_pushed: bool(q.get("not_pushed")), limit: int(q.get("limit"), 50, 1, 500), offset: int(q.get("offset"), 0, 0),
      });
    }
    if (method === "POST" && b === "bulk") {
      const data = await body();
      return await core.bulkStores(data.stores ?? data.rows ?? data, "agent");
    }
    if (method === "POST" && b === "check-duplicates") {
      const data = await body();
      return await core.checkStoreDuplicates(data.stores ?? data.rows ?? data);
    }
    if (method === "POST" && b === "push") {
      const data = await body();
      return await core.pushStores(data.store_ids, (data.campaign_id as string) ?? null, "agent");
    }
    if (method === "PATCH" && b) return await core.patchStore(b, await body(), "agent");
  }
  throw new HttpError(404, `No route for ${method} /agent/${seg.join("/")}`);
}

export const handler = wrap(async (req) => {
  await requireAgent(req);
  const url = new URL(req.url);
  const path = url.pathname.replace(/^.*?\/agent(?=\/|$)/, "");
  await logEvent("agent_call", "agent", { method: req.method, path });
  await noteDuetActive();
  const result = await route(req.method, path, url.searchParams, () => readJson<Row>(req));
  return json(result);
}, { cors: true });
