import OAuthProvider, {
  type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import { rpcRequest, type SiteEnv } from "../connector/index.js";
import { bounded } from "./bounded.ts";
export type McpEnv = Omit<SiteEnv, "RS_OWNER"> & {
  DB: D1Database;
  MCP_ORIGIN: string;
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER?: OAuthHelpers;
};
const callback = "https://chatgpt.com/connector_platform_oauth_redirect";
const scopes = ["journal", "offline_access"];
const reject = (status = 400) =>
  new Response(null, { status, headers: { "cache-control": "no-store" } });
async function consent(req: Request, env: McpEnv) {
  const api = env.OAUTH_PROVIDER;
  if (!api || new URL(req.url).pathname !== "/authorize") return reject(404);
  if (req.method === "GET") {
    const auth = await api.parseAuthRequest(req);
    if (
      auth.redirectUri !== callback ||
      auth.codeChallengeMethod !== "S256" ||
      !auth.codeChallenge ||
      !auth.scope.includes("journal") ||
      auth.scope.some((s) => !scopes.includes(s)) ||
      (auth.resource && auth.resource !== env.MCP_ORIGIN + "/mcp")
    )
      return reject();
    const { handle, headers } = await api.beginConsent(auth);
    headers.set("cache-control", "no-store");
    headers.set("content-type", "text/html; charset=utf-8");
    headers.set(
      "content-security-policy",
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://chatgpt.com; style-src 'unsafe-inline'",
    );
    // A no-referrer form sends Origin: null. Keep the origin but strip OAuth parameters.
    headers.set("referrer-policy", "strict-origin");
    return new Response(
      `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect RentSwoop</title><style>body{background:#102e36;color:white;font:18px/1.5 system-ui;max-width:32rem;margin:10vh auto;padding:1rem}input,button{padding:.75rem;font:inherit;border:0;border-radius:.4rem}input{display:block;width:90%;margin:1rem 0}button{background:#86eac8}</style><main><h1>Connect RentSwoop</h1><p>Allow ChatGPT to read and append rental journal events, including during unattended runs. Continue only if you started this connection in your own ChatGPT account.</p><form method="post" action="/authorize"><input type="hidden" name="handle" value="${handle.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"><label>One-time owner code<input type="password" name="code" autocomplete="off"></label><button name="decision" value="allow">Connect</button> <button name="decision" value="deny">Cancel</button></form></main></html>`,
      { headers },
    );
  }
  if (
    req.method !== "POST" ||
    req.headers.get("origin") !== env.MCP_ORIGIN ||
    !req.headers
      .get("content-type")
      ?.startsWith("application/x-www-form-urlencoded")
  )
    return reject(403);
  const form = new URLSearchParams(await bounded(req));
  const handle = form.get("handle") ?? "";
  if (form.get("decision") === "deny") {
    const { headers, redirectTo } = await api.denyConsent(req, handle);
    headers.set("location", redirectTo);
    headers.set("referrer-policy", "no-referrer");
    return new Response(null, { status: 303, headers });
  }
  const code = form.get("code")?.trim() ?? "";
  if (form.get("decision") !== "allow" || !/^\w{64}$/.test(code))
    return reject(403);
  const approved = await api.approveConsent(req, handle);
  const digest = Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  const used = await env.DB.prepare(
    "DELETE FROM owner_pairing WHERE singleton=1 AND digest=? AND expires_ms>?",
  )
    .bind(digest, Date.now())
    .run();
  if (used.meta.changes !== 1) return reject(403);
  const { redirectTo } = await api.completeAuthorization({
    request: approved.request,
    userId: "owner",
    metadata: {},
    scope: approved.request.scope,
    props: { owner: true },
    revokeExistingGrants: true,
  });
  approved.headers.set("location", redirectTo);
  approved.headers.set("referrer-policy", "no-referrer");
  approved.headers.set("cache-control", "no-store");
  return new Response(null, { status: 303, headers: approved.headers });
}
export default {
  async fetch(req: Request, env: McpEnv, ctx: ExecutionContext) {
    try {
      const origin = env.MCP_ORIGIN,
        url = new URL(req.url);
      if (url.origin !== origin || url.protocol !== "https:")
        return reject(404);
      const resource = origin + "/mcp";
      const rpc = (request: Request, authorized: boolean) =>
        rpcRequest(
          request,
          { ...env, RS_OWNER: "" },
          authorized,
          "rentswoop-cloud",
        );
      if (url.pathname.startsWith("/mcp")) {
        if (url.href !== resource || req.method !== "POST") return reject(405);
        if (!req.headers.get("content-type")?.includes("application/json"))
          return reject();
        const raw = await bounded(req);
        const message = JSON.parse(raw);
        req = new Request(resource, {
          method: "POST",
          headers: req.headers,
          body: raw,
        });
        if (message.method !== "tools/call") return rpc(req, false);
      }
      const provider = new OAuthProvider<McpEnv>({
        apiRoute: "/mcp",
        apiHandler: {
          async fetch(request, _env, context) {
            return (context.props as { owner?: boolean })?.owner === true
              ? rpc(request, true)
              : reject(403);
          },
        },
        defaultHandler: { fetch: consent },
        authorizeEndpoint: "/authorize",
        tokenEndpoint: "/token",
        clientRegistrationEndpoint: "/register",
        clientRegistrationCallback({ clientMetadata }) {
          const uris = clientMetadata.redirect_uris;
          if (!Array.isArray(uris) || uris.length !== 1 || uris[0] !== callback)
            return { description: "Only the ChatGPT callback is allowed" };
        },
        clientIdMetadataDocumentEnabled: false,
        allowTokenExchangeGrant: false,
        resourceMetadata: {
          resource,
          authorization_servers: [origin],
        },
        scopesSupported: scopes,
        requiredScopes: ["journal"],
        accessTokenTTL: 600,
        refreshTokenTTL: 2592000,
        refreshTokenIdleTTL: 2592000,
        tokenExchangeCallback({ grantType }) {
          ctx.waitUntil(
            env.DB.prepare(
              "INSERT OR REPLACE INTO last_exchange(grant_type,recorded_ms) VALUES(?,?)",
            )
              .bind(grantType, Date.now())
              .run()
              .catch(() => undefined),
          );
        },
      });
      return await provider.fetch(req, env, ctx);
    } catch {
      return reject();
    }
  },
} satisfies ExportedHandler<McpEnv>;
