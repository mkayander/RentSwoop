import { garageRange } from "@rentswoop/housing/cost-evidence";
import { enrichedExtras } from "@rentswoop/housing/enrichment";
import { defaultPolicy } from "@rentswoop/housing";
import { rank, shortlist } from "@rentswoop/housing/ranking";
import { projectAtlas } from "@rentswoop/housing/atlas";
import {
  atlasIdentity,
  atlasMac,
  signer,
  hex,
  equal,
  resolveRef,
} from "./atlas-link.ts";
import { listingOrigin } from "@rentswoop/housing/location";
import { insight, surveyRecords } from "./atlas-insights.ts";
import { photoLoader } from "./atlas-photo.ts";
import type { Env } from "./transport.ts";
import { loadEvidence } from "./evidence.ts";
import { apartments } from "./scan-query.ts";

async function authorize(req: Request, e: Env, now: number, secret: string) {
  if (Number(req.headers.get("Content-Length")) > 16384) return;
  const raw = await req.text();
  if (!raw || raw.length > 16384) return;
  const params = new URLSearchParams(raw);
  if (params.size !== new Set(params.keys()).size) return;
  const hash = params.get("hash") ?? "";
  params.delete("hash");
  params.sort();
  const data = Array.from(params, ([k, v]) => k + "=" + v).join("\n");
  const sign = await signer(await (await signer("WebAppData"))(e.TOKEN));
  if (!equal(hash, hex(await sign(data)))) return;
  const at = Number(params.get("auth_date"));
  if (!Number.isSafeInteger(at) || at > now || now - at > 300) return;
  try {
    const id = JSON.parse(params.get("user") ?? "").id;
    if (!Number.isSafeInteger(id) || String(id) !== (e.OWNER_ID || e.MAX))
      return;
  } catch {
    return;
  }
  const ref = params.get("start_param") ?? req.headers.get("X-Atlas-Ref");
  const key = ref === null ? "" : await resolveRef(ref, secret, now);
  if (key === undefined) return;
  const [, claimed] = await e.DB.batch([
    e.DB.prepare("DELETE FROM atlas_launches WHERE expires<?").bind(now),
    e.DB.prepare(
      "INSERT OR IGNORE INTO atlas_launches(signature,expires) VALUES(?,?)",
    ).bind(hash, at + 300),
  ]);
  if (claimed.meta.changes) return { key };
}
// Short-lived authorized cover references only, scoped to this installation.
// A cold isolate revalidates the inventory. No credential or snapshot is cached.
let covers = new Map<string, ReturnType<typeof photoLoader>>();
let coversUntil = 0,
  installation = "";
let requests = 0,
  reset = 0;
export async function atlasApi(req: Request, e: Env) {
  const url = new URL(req.url);
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
  });
  const end = (status: number) => new Response(null, { status, headers });
  const secret = e.ATLAS_KEY;
  if (
    !secret ||
    secret.length < 32 ||
    url.search ||
    (e.ATLAS_ORIGIN && url.origin !== e.ATLAS_ORIGIN)
  )
    return end(404);
  const launch = req.method === "POST" && url.pathname === "/api/atlas/launch";
  const photo =
    e.ATLAS_PHOTOS === "on" && req.method === "GET"
      ? /^\/api\/atlas\/photo\/([a-f0-9]{32})$/.exec(url.pathname)?.[1]
      : undefined;
  const login = url.pathname === "/atlas-login";
  if (
    !launch &&
    !photo &&
    !(req.method === "GET" && (login || url.pathname === "/api/atlas"))
  )
    return end(404);
  if (
    (req.headers.has("origin") && req.headers.get("origin") !== url.origin) ||
    (!login &&
      req.headers.has("Sec-Fetch-Site") &&
      req.headers.get("Sec-Fetch-Site") !== "same-origin")
  )
    return end(403);
  const now = Date.now();
  if (now >= reset) {
    requests = 0;
    reset = now + 60000;
  }
  if (++requests > 90) return end(429);
  try {
    const session = launch
      ? await authorize(req, e, Math.floor(now / 1000), secret)
      : undefined;
    if (launch && !session) return end(403);
    if (!launch) {
      if (
        !e.ATLAS_PASSWORD ||
        e.ATLAS_PASSWORD.length < 32 ||
        !equal(
          req.headers.get("Authorization") ?? "",
          "Basic " + btoa("atlas:" + e.ATLAS_PASSWORD),
        )
      ) {
        headers.set("WWW-Authenticate", 'Basic realm="RentSwoop"');
        return end(401);
      }
      if (login) {
        headers.set("Location", "/atlas/?private=1");
        return end(303);
      }
    }
    const scope = JSON.stringify([
      e.NOTION_SOURCE,
      e.CATALOG_SELECTION,
      url.origin,
      e.OWNER_ID ?? e.MAX,
    ]);
    const jpeg = async (load: ReturnType<typeof photoLoader>) => {
      const bytes = await load?.();
      if (!bytes) return end(404);
      headers.set("Content-Type", "image/jpeg");
      return new Response(bytes, { headers });
    };
    if (
      photo &&
      scope === installation &&
      now < coversUntil &&
      covers.has(photo)
    )
      return await jpeg(covers.get(photo));
    const rows = await apartments(e, false, true, "optional");
    const ev = await loadEvidence(e, rows, now);
    const ranked = rank(
      rows,
      { ...defaultPolicy, ...e.SEARCH_POLICY },
      now,
      e.RATING_PROPERTY || "Rating",
      ev.reviews,
    );
    const mac = await atlasMac(secret);
    const keys = new Map(
      await Promise.all(
        shortlist(ranked).map(
          async (x) => [x, await mac(atlasIdentity(x.row.id, x.id))] as const,
        ),
      ),
    );
    const snapshot = projectAtlas(
      ranked,
      now,
      ev.status === "ok" && !ev.invalid,
      (x) => keys.get(x)!,
      (x) => ev.status === "ok" && ev.held(x.row),
    );
    const key = session?.key || snapshot.homes[0]?.key;
    if (launch && !snapshot.homes.some((h) => h.key === key)) return end(404);
    const extras: Record<
      string,
      {
        photo?: boolean;
        enrichment?: ReturnType<typeof enrichedExtras>;
        insights?: ReturnType<typeof insight>;
      }
    > = {};
    const records = e.ATLAS_SURVEYS
      ? surveyRecords(e.ATLAS_SURVEYS)
      : undefined;
    const next = new Map<string, ReturnType<typeof photoLoader>>();
    const homes = new Map(snapshot.homes.map((h) => [h.key, h]));
    const range = garageRange(rows, now);
    for (const [x, k] of keys) {
      const cover =
        !launch && e.ATLAS_PHOTOS === "on" ? photoLoader(x.row) : undefined;
      if (cover) next.set(k, cover);
      const precision = listingOrigin(x.row, now).precision;
      const home = homes.get(k);
      const insights =
        records &&
        home &&
        (precision === "neighborhood" || precision === "building")
          ? insight(home, records.get(k), now)
          : undefined;
      const enrichment = enrichedExtras(x.row, now, range, home?.trips);
      if (cover || insights || enrichment)
        extras[k] = { photo: !!cover, insights, enrichment };
    }
    if (!launch) {
      installation = scope;
      covers = next;
      coversUntil = now + 300000;
    }
    if (photo) return await jpeg(next.get(photo));
    const body = JSON.stringify({
      snapshot,
      extras,
      key: launch ? key : undefined,
    });
    if (new TextEncoder().encode(body).length > 4194304) return end(503);
    headers.set("Content-Type", "application/json");
    return new Response(body, { headers });
  } catch {
    return end(503);
  }
}
