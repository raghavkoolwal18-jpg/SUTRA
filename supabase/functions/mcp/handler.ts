// Remote MCP server (Streamable HTTP, JSON responses) so Claude / Claude Duet can use the Command Center.
// Add in Claude: Customize → Connectors → Add custom connector → this URL, sign-in "API key",
// header "authorization" = "Bearer <agent key>".
import { requireAgent } from "../_shared/auth.ts";
import { logEvent } from "../_shared/events.ts";
import { HttpError } from "../_shared/http.ts";
import { noteDuetActive } from "../_shared/operator.ts";
import { INSTRUCTIONS, TOOLS } from "./tools.ts";

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_TEXT = 140_000;

interface RpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

function rpcResult(id: RpcRequest["id"], result: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}
function rpcError(id: RpcRequest["id"], code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

async function callTool(name: string, args: Record<string, unknown>) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
  await logEvent("agent_call", "agent", { method: "MCP", path: `mcp:${name}` });
  await noteDuetActive(); // if the backup had taken over, Duet takes back over now
  try {
    const result = await tool.run(args ?? {});
    let text = JSON.stringify(result ?? { ok: true });
    if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT) + `… [truncated: ask for fewer items with limit/offset]`;
    return { content: [{ type: "text", text }] };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { content: [{ type: "text", text: `Error: ${msg}` }], isError: true };
  }
}

async function handleOne(msg: RpcRequest): Promise<unknown | null> {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcError(msg?.id ?? null, -32600, "Invalid request");
  const isNotification = msg.id === undefined || msg.id === null;
  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return rpcResult(msg.id, {
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "sutra-command-center", title: "SUTRA B2B Command Center", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(msg.id, {});
    case "tools/list":
      return rpcResult(msg.id, {
        tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { title: t.title, ...t.annotations } })),
      });
    case "tools/call":
      return rpcResult(msg.id, await callTool(String(msg.params?.name ?? ""), (msg.params?.arguments ?? {}) as Record<string, unknown>));
    case "resources/list":
      return rpcResult(msg.id, { resources: [] });
    case "resources/templates/list":
      return rpcResult(msg.id, { resourceTemplates: [] });
    case "prompts/list":
      return rpcResult(msg.id, { prompts: [] });
    default:
      if (isNotification || msg.method.startsWith("notifications/")) return null;
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function handler(req: Request): Promise<Response> {
  if (req.method === "GET" || req.method === "DELETE") {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    await requireAgent(req);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 401;
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unauthorized" }), {
      status,
      headers: { "Content-Type": "application/json", ...(status === 401 ? { "WWW-Authenticate": 'Bearer error="invalid_token"' } : {}) },
    });
  }
  let payload: RpcRequest | RpcRequest[];
  try {
    payload = await req.json();
  } catch {
    return Response.json(rpcError(null, -32700, "Parse error"), { status: 400 });
  }
  const batch = Array.isArray(payload);
  const results = (await Promise.all((batch ? payload as RpcRequest[] : [payload as RpcRequest]).map(handleOne))).filter((r) => r !== null);
  if (!results.length) return new Response(null, { status: 202 });
  return Response.json(batch ? results : results[0], { headers: { "Cache-Control": "no-store" } });
}
