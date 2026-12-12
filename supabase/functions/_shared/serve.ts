// Request wrapper: CORS for the app's own origin, JSON errors.
import { corsHeaders, errorResponse } from "./http.ts";
import { getSettings } from "./settings.ts";

export function wrap(handler: (req: Request) => Promise<Response>, opts: { cors?: boolean } = {}) {
  return async (req: Request): Promise<Response> => {
    let cors: Record<string, string> = {};
    if (opts.cors) {
      const settings = await getSettings().catch(() => null);
      const allowed = settings?.app_url ? [settings.app_url.replace(/\/$/, "")] : [];
      cors = corsHeaders(req.headers.get("origin"), allowed);
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    }
    try {
      const res = await handler(req);
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
      return out;
    } catch (e) {
      return errorResponse(e, cors);
    }
  };
}
