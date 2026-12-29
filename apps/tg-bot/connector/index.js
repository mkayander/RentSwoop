const integer = { type: "integer", minimum: 1 };
const schema = (properties, required = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const string = { type: "string", minLength: 1, maxLength: 1800 };
const row = schema(
  {
    Event: string,
    Kind: { enum: ["Mail", "Home"], type: "string" },
    Subject: string,
    Observed: string,
    Basis: { enum: ["Live", "Review"], type: "string" },
    Detail: string,
  },
  ["Event", "Kind", "Subject", "Observed", "Basis", "Detail"],
);
const tools = [
  {
    name: "journal_status",
    description:
      "Verify paired RentSwoop D1 access and get current revision, count and digest. No journal changes.",
    inputSchema: schema({}),
    annotations: { readOnlyHint: true },
  },
  {
    name: "journal_read",
    description:
      "Read up to 50 redacted events at an exact revision. Optionally select a Subject. Follow next until null. Restart if revision changes.",
    inputSchema: schema(
      {
        revision: integer,
        subject: string,
        offset: { type: "integer", minimum: 0 },
      },
      ["revision"],
    ),
    annotations: { readOnlyHint: true },
  },
  {
    name: "journal_append",
    description:
      "Commit up to 25 validated RentSwoop journal events at the expected revision. Do not include raw email, personal information, URLs or notes. Reconcile by original key after errors. No apartment edits or Telegram delivery.",
    inputSchema: schema(
      {
        revision: integer,
        rows: { type: "array", items: row, minItems: 1, maxItems: 25 },
      },
      ["revision", "rows"],
    ),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
];
const enc = new TextEncoder();
const encode = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
export async function call(env, name, args, send = fetch) {
  if (
    !tools.some((t) => t.name === name) ||
    !args ||
    typeof args !== "object" ||
    Array.isArray(args)
  )
    throw Error("Invalid operation");
  const action = name.slice(8);
  if (!env.RS_ORIGIN || !env.RS_KEY || !env.RS_WORKSPACE)
    return { paired: false };
  const url = new URL("/api/rental/v1", env.RS_ORIGIN);
  if (url.protocol !== "https:" || url.origin !== env.RS_ORIGIN)
    throw Error("Invalid target");
  const raw = JSON.stringify({ ...args, action });
  if (enc.encode(raw).length > 65536) throw Error("Oversize");
  const key = await crypto.subtle.importKey(
    "pkcs8",
    Uint8Array.from(atob(env.RS_KEY), (v) => v.charCodeAt(0)),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const time = String(Date.now()),
    nonce = crypto.randomUUID().replaceAll("-", "");
  const data = [
    "RentSwoop/1",
    "POST",
    url.href,
    env.RS_WORKSPACE,
    time,
    nonce,
    raw,
  ].join("\n");
  const signature = encode(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      enc.encode(data),
    ),
  );
  const response = await send(url.href, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-rs-nonce": nonce,
      "x-rs-time": time,
      "x-rs-signature": signature,
    },
    body: raw,
    redirect: "manual",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) return { error: response.status, reconcile: true };
  const result = await response.json();
  if (
    !Number.isSafeInteger(result.revision) ||
    !/^[0-9a-f]{64}$/.test(result.digest)
  )
    throw Error("Invalid receipt");
  return result;
}
// An MCP error can still be an HTTP 200. Emit fixed labels only.
export function outcome(name, result) {
  if (!tools.some((t) => t.name === name)) return "invalid";
  if (!result || result.error || result.paired === false)
    return name + " unconfirmed";
  if (
    !Number.isSafeInteger(result.revision) ||
    result.revision < 1 ||
    !/^[0-9a-f]{64}$/.test(result.digest) ||
    !["merge", "probe", "direct"].includes(result.mode)
  )
    return name + " unconfirmed";
  if (name === "journal_append") {
    if (
      !Number.isSafeInteger(result.added) ||
      result.added < 0 ||
      result.added > 25
    )
      return name + " unconfirmed";
    return name + (result.added === 0 ? " unchanged" : " committed");
  }
  if (name === "journal_read") {
    if (!Array.isArray(result.rows)) return name + " unconfirmed";
    if (result.next === null) return name + " last";
    if (!Number.isSafeInteger(result.next) || result.next < 1)
      return name + " unconfirmed";
    return name + " more";
  }
  return name + " " + result.mode;
}
// Keep the Site audit independent of the paired journal and provider sampling.
async function record(env, operation, result) {
  const label = outcome(operation, result);
  console.info("RentSwoop " + label);
  const db = env.DB;
  if (!db) return;
  try {
    await db.batch([
      db
        .prepare(
          "INSERT INTO connector_outcomes (recorded_ms,label) VALUES (?,?)",
        )
        .bind(Date.now(), label),
      db.prepare(
        "DELETE FROM connector_outcomes WHERE rowid <= (SELECT rowid FROM connector_outcomes ORDER BY rowid DESC LIMIT 1 OFFSET 256)",
      ),
    ]);
  } catch {
    // Losing telemetry cannot turn a committed append into a failed tool call.
    console.warn("RentSwoop outcome storage unavailable");
  }
}
const headers = {
  "cache-control": "no-store",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
};
const page = (paired) =>
  new Response(
    `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RentSwoop Direct</title><style>body{background:#102e36;color:#f8fffb;font:1.08rem/1.6 system-ui;margin:0}main{max-width:39rem;padding:13vh 7vw;margin:auto}small{color:#86eac8;letter-spacing:.13em;font-weight:650}h1{font-size:clamp(2rem,7vw,3.8rem);line-height:1.1;letter-spacing:-.05em}p{color:#c6ddd9}code{color:white}footer{margin-top:3rem;padding-top:1.2rem;border-top:1px solid #47716d}</style><main><small>RENTSWOOP / DIRECT</small><h1>Журнал квартир</h1><p>Приватное подключение ChatGPT к журналу RentSwoop в Cloudflare D1. Каталог квартир и оценки остаются в Notion.</p><footer>${paired ? "Адрес сервера настроен. Для проверки связи вызовите <code>journal_status</code> в ChatGPT." : "Ожидается подключение сервера RentSwoop."}</footer></main></html>`,
    { headers: { ...headers, "content-type": "text/html; charset=utf-8" } },
  );
export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (req.method === "GET" && path === "/") return page(!!env.RS_ORIGIN);
    if (req.method !== "POST" || path !== "/mcp")
      return new Response(null, { status: 404 });
    let id = null,
      operation;
    const rpc = (body) =>
      Response.json({ jsonrpc: "2.0", id, ...body }, { headers });
    try {
      if (
        !req.headers.get("content-type")?.includes("application/json") ||
        Number(req.headers.get("content-length")) > 100000
      )
        return new Response(null, { status: 400 });
      const msg = await req.json();
      id = msg.id ?? null;
      if (msg.method === "notifications/initialized")
        return new Response(null, { status: 202 });
      const identity = { name: "rentswoop-direct", version: "1.0.0" };
      if (msg.method === "server/discover")
        return rpc({
          result: {
            supportedVersions: ["2026-07-28"],
            capabilities: { tools: {} },
            serverInfo: identity,
          },
        });
      if (msg.method === "initialize")
        return rpc({
          result: {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: identity,
          },
        });
      if (msg.method === "tools/list") return rpc({ result: { tools } });
      if (msg.method !== "tools/call")
        return rpc({ error: { code: -32601, message: "Method not found" } });
      if (
        !env.RS_OWNER ||
        !req.headers.get("oai-authenticated-user-id") ||
        req.headers.get("oai-authenticated-user-email")?.toLowerCase() !==
          env.RS_OWNER.toLowerCase()
      )
        return rpc({
          error: { code: -32001, message: "Owner access required" },
        });
      operation = msg.params.name;
      const result = await call(
        env,
        msg.params.name,
        msg.params.arguments ?? {},
      );
      await record(env, operation, result);
      return rpc({
        result: {
          content: [{ type: "text", text: JSON.stringify(result) }],
          isError: !!result.error || result.paired === false,
        },
      });
    } catch {
      if (operation) await record(env, operation);
      return rpc({
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: "Unable to confirm. Read status and reconcile original keys before retrying.",
            },
          ],
        },
      });
    }
  },
};
