import type { AtlasExtras } from "./atlas-extras.ts";
import { URL } from "node:url";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { readFile } from "node:fs/promises";
import type { AtlasSnapshot } from "@rentswoop/housing/atlas";

type Access = {
  extras?: AtlasExtras;
  source?: { check: () => void; authorizePhoto: () => Promise<void> };
  origin: string;
  user: string;
  password: string;
  telegram?: { token: string; owner: string; secret: string };
};
export function mac(secret: string | Buffer, value: string) {
  return createHmac("sha256", secret).update(value).digest("hex");
}
function equal(a: string, b: string) {
  const buf = Buffer.from(a),
    other = Buffer.from(b);
  return buf.length === other.length && timingSafeEqual(buf, other);
}
export function launch(raw: string, app: Access["telegram"], now: number) {
  if (
    !app ||
    !app.token ||
    app.secret.length < 32 ||
    !/^[1-9]\d+$/.test(app.owner)
  )
    return;
  const params = new URLSearchParams(raw);
  if (params.size !== new Set(params.keys()).size) return;
  const hash = params.get("hash") ?? "";
  params.delete("hash");
  params.sort();
  const data = Array.from(params, ([key, value]) => key + "=" + value).join(
    "\n",
  );
  const secret = Buffer.from(mac("WebAppData", app.token), "hex");
  if (!equal(hash, mac(secret, data))) return;
  const date = Number(params.get("auth_date"));
  if (!Number.isSafeInteger(date) || date > now || now - date > 300) return;
  try {
    const id = JSON.parse(params.get("user") ?? "").id;
    if (!Number.isSafeInteger(id) || String(id) !== app.owner) return;
  } catch {
    return;
  }
  const value = params.get("start_param") ?? "";
  if (!/^[a-f0-9]{32}_\d{10}_[a-f0-9]{32}$/.test(value)) return;
  const [key, until, sig] = value.split("_");
  if (
    Number(until) <= now ||
    Number(until) > now + 86400 ||
    !equal(sig, mac(app.secret, "link:" + key + "_" + until).slice(0, 32))
  )
    return;
  return key;
}
export function encode(snapshot: AtlasSnapshot) {
  const json = JSON.stringify(snapshot);
  if (Buffer.byteLength(json) > 4 * 1024 * 1024)
    throw Error("Snapshot too large");
  return json;
}
async function body(req: IncomingMessage) {
  let raw = "";
  req.setEncoding("utf8");
  for await (const part of req) {
    raw += part;
    if (raw.length > 16384) throw Error("Oversized launch");
  }
  return raw;
}
const files: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript",
  css: "text/css",
  woff2: "font/woff2",
  gz: "application/octet-stream",
  txt: "text/plain",
};
export function atlasServer(
  access: Access,
  load: () => Promise<AtlasSnapshot>,
) {
  const origin = new URL(access.origin);
  if (
    origin.origin !== access.origin ||
    !(
      origin.protocol === "https:" ||
      (origin.hostname === "127.0.0.1" && origin.protocol === "http:")
    ) ||
    !/^[\w.-]+$/.test(access.user) ||
    access.password.length < 32
  )
    throw Error("Invalid Atlas config");
  let reset = 0,
    photoRequests = 0,
    requests = 0;
  const used = new Set<string>();
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const end = (status: number) => res.writeHead(status).end();
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self' https://web.telegram.org",
    );
    if (
      req.headers.host !== origin.host ||
      (req.headers.origin && req.headers.origin !== origin.origin)
    )
      return end(403);
    // The query parameter may accompany Telegram launches. Only signed initData selects a home.
    const path = req.url?.startsWith("/atlas/?") ? "/atlas/" : (req.url ?? "");
    if (req.method === "GET" && path === "/atlas-launch.js") {
      res.setHeader("Content-Type", "text/javascript");
      return res.end(
        await readFile(new URL("./atlas-launch.js", import.meta.url)),
      );
    }
    if (
      req.method === "GET" &&
      /^\/atlas\/(?:assets\/(?:city|-?\d_-?\d)\.json\.gz|[\w-]+\.(?:js|css|woff2)|index\.html|credits\.txt)?$/.test(
        path,
      )
    ) {
      const name = path === "/atlas/" ? path + "index.html" : path;
      const file = await readFile(
        new URL("../../website/dist-private" + name, import.meta.url),
      ).catch(() => undefined);
      if (!file) return end(404);
      res.setHeader("Content-Type", files[name.split(".").at(-1)!]);
      return res.end(file);
    }
    const mini = req.method === "POST" && path === "/api/atlas/launch";
    const photo =
      access.extras?.photos && req.method === "GET"
        ? /^\/api\/atlas\/photo\/([a-f0-9]{32})$/.exec(path)?.[1]
        : undefined;
    if (!mini && !photo && !(req.method === "GET" && path === "/api/atlas"))
      return end(404);
    if (
      req.headers["sec-fetch-site"] &&
      req.headers["sec-fetch-site"] !== "same-origin"
    )
      return end(403);
    const now = Math.floor(Date.now() / 1000);
    if (now >= reset) {
      reset = now + 60;
      requests = 0;
      photoRequests = 0;
    }
    if (photo ? ++photoRequests > 60 : ++requests > 30) return end(429);
    let key: string | undefined;
    if (mini) {
      const raw = await body(req);
      key = launch(raw, access.telegram, now);
      if (!key) return end(403);
      const hash = new URLSearchParams(raw).get("hash")!;
      if (used.has(hash)) return end(403);
      used.add(hash);
      setTimeout(() => used.delete(hash), 301000).unref();
    } else if (
      !equal(
        req.headers.authorization ?? "",
        "Basic " +
          Buffer.from(access.user + ":" + access.password).toString("base64"),
      )
    ) {
      res.setHeader(
        "WWW-Authenticate",
        'Basic realm="RentSwoop", charset="UTF-8"',
      );
      return end(401);
    }
    try {
      access.source?.check();
      if (photo) {
        const bytes = await access.extras?.photo(
          photo,
          Date.now(),
          access.source?.authorizePhoto,
        );
        access.source?.check();
        if (!bytes) return end(404);
        res.setHeader("Content-Type", "image/jpeg");
        res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
        return res.end(bytes);
      }
      const snapshot = await load();
      access.source?.check();
      if (key && !snapshot.homes.some((home) => home.key === key))
        return end(404);
      const json = encode(snapshot);
      res.setHeader("Content-Type", "application/json");
      if (access.extras) {
        const extras = access.extras.expose(snapshot, mini, Date.now());
        return res.end(JSON.stringify({ key, snapshot, extras }));
      }
      return res.end(
        key ? '{"key":"' + key + '","snapshot":' + json + "}" : json,
      );
    } catch {
      access.extras?.invalidate();
      return end(503);
    }
  };
  return createServer({ requestTimeout: 15000 }, (req, res) => {
    void handle(req, res).catch(() => res.writeHead(503).end());
  });
}
