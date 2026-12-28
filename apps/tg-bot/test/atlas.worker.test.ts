import { env } from "cloudflare:workers";
import { expect, vi, test, afterEach } from "vitest";
import { parseAtlas } from "@rentswoop/housing/atlas";
import { atlasLink } from "../src/atlas-link.ts";
import worker, { type Env } from "../src/worker.ts";
import schema from "../schema.sql?raw";

const origin = "https://example.org";
const token = "112233:synthetic";
const password = "p".repeat(32);
const owner = 123;
const credentials = (value = password) => "Basic " + btoa("atlas:" + value);
const encoder = new TextEncoder();
async function hmac(secret: BufferSource, data: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    secret,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", key, encoder.encode(data));
}
async function sign(reference?: string, id = owner, age = 0) {
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000) - age),
    ...(reference ? { start_param: reference } : {}),
    user: JSON.stringify({ id }),
  });
  const secret = await hmac(encoder.encode("WebAppData"), token);
  const digest = await hmac(
    secret,
    Array.from(params, ([k, v]) => k + "=" + v).join("\n"),
  );
  params.set(
    "hash",
    Array.from(new Uint8Array(digest), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join(""),
  );
  return params.toString();
}
function listing(n: number) {
  return {
    id: String(n).repeat(32),
    url: "https://example.test/hidden",
    properties: {
      Apartment: { title: [{ plain_text: "private title" }] },
      URL: { url: "https://example.test/flat/" + n },
      "Listing ID": { rich_text: [{ plain_text: "demo:" + n }] },
      "First seen": { date: { start: new Date().toISOString() } },
      Stage: { select: { name: "New" } },
      Check: { select: { name: "Verified" } },
      Rent: { number: 800 + 100 * n },
      Fees: { number: n === 1 ? 10 : null },
      Garage: { select: { name: "Included" } },
      Beds: { number: 3 },
      Useful: { number: 85 },
      "Office transit": { number: 10 },
      "Beach transit": { number: 12 },
    },
  };
}
afterEach(() => vi.unstubAllGlobals());
async function setup() {
  const DB = (env as { DB: D1Database }).DB;
  await DB.exec(schema.replaceAll(/\s+/g, " ").replaceAll("; ", ";\n").trim());
  const e = {
    DB,
    ATLAS_PASSWORD: password,
    ATLAS_PHOTOS: "on",
    ATLAS_KEY: "s".repeat(32),
    ATLAS_BOT: "ExampleBot",
    ATLAS_ORIGIN: origin,
    OWNER_ID: String(owner),
    CHAT: "-7",
    GROUP_SIZE: "2",
    START: "2020-01-01",
    TOKEN: token,
    NOTION: "synthetic",
    NOTION_SOURCE: "homes",
    VERIFICATION_SOURCE: "queue",
    HOOK: "secret",
    COMMAND_HOOK: "commands",
  } satisfies Env;
  const rows = [listing(1), listing(2)];
  const sent: {
    chat_id: string | number;
    reply_markup: { inline_keyboard: { web_app: { url: string } }[][] };
  }[] = [];
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const path = url as string;
    if (path.includes("/homes/query?"))
      return Response.json({ results: rows, has_more: false });
    if (path.includes("/queue/query?"))
      return Response.json({ results: [], has_more: false });
    if (path.endsWith("/sendMessage")) {
      sent.push(JSON.parse(init?.body as string));
      return Response.json({ ok: true, result: { message_id: sent.length } });
    }
    throw Error("Unexpected request");
  });
  vi.stubGlobal("fetch", fetcher);
  const request = (path: string, init?: RequestInit) =>
    worker.fetch(new Request(origin + path, init), e);
  const get = (path = "/api/atlas", authorization = credentials()) =>
    request(path, { headers: { authorization } });
  const launch = (body: string, ref?: string) =>
    request("/api/atlas/launch", {
      method: "POST",
      body,
      headers: { Origin: origin, ...(ref ? { "X-Atlas-Ref": ref } : {}) },
    });
  const ref = async (n: number) => {
    const url = new URL((await atlasLink(e, listing(n)))!);
    return (url.searchParams.get("start") ?? url.searchParams.get("startapp"))!;
  };
  const command = (
    text: string,
    update: number,
    id = owner,
    secret = e.COMMAND_HOOK,
  ) =>
    request("/telegram", {
      method: "POST",
      headers: { "X-Telegram-Bot-Api-Secret-Token": secret },
      body: JSON.stringify({
        update_id: update,
        message: {
          text,
          chat: { type: "private", id },
          from: { id, is_bot: false },
        },
      }),
    });
  return { e, rows, sent, fetcher, get, launch, ref, command, request };
}

test("Atlas Basic authentication gates every inventory and photo read", async () => {
  const { get, fetcher } = await setup();
  for (const authorization of ["", "Basic invalid", credentials("wrong")]) {
    const denied = await get("/api/atlas", authorization);
    expect(denied.status).toBe(401);
  }
  const path = "/api/atlas/photo/" + "f".repeat(32);
  expect((await get(path, "")).status).toBe(401);
  expect(fetcher).not.toHaveBeenCalled();
  const response = await get();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const body = await response.json<{ snapshot?: unknown }>();
  const snapshot = parseAtlas(body.snapshot ?? body);
  expect(snapshot.homes).toHaveLength(2);
  expect(snapshot.homes.some((h) => h.floor)).toBe(true);
  expect(JSON.stringify(body)).not.toMatch(
    /private title|example.test|demo:|synthetic/,
  );
  expect((await get(path)).status).toBe(404);
});

test("signed owner launch binds a selected home across reordering and rejects replay, invalid and missing targets", async () => {
  const { rows, fetcher, ref, launch } = await setup();
  const selected = await ref(2);
  expect(selected).toBeTruthy();
  const valid = await sign(selected);
  for (const body of [
    "",
    valid + "x",
    await sign(selected, 456),
    await sign(selected, owner, 301),
    await sign("invalid"),
  ]) {
    expect((await launch(body)).ok).toBe(false);
  }
  expect(fetcher).not.toHaveBeenCalled();
  rows.reverse();
  const opened = await launch(valid);
  expect(opened.status).toBe(200);
  const result = await opened.json<{ key: string; snapshot: unknown }>();
  expect(
    parseAtlas(result.snapshot).homes.find((h) => h.key === result.key)?.monthly
      .rent,
  ).toBe(1000);
  expect((await launch(valid)).status).toBe(403);
  expect((await launch(await sign(await ref(3)))).status).toBe(404);
});

test("a fresh private chat launch without a selected home opens the top pick", async () => {
  const { launch } = await setup();
  const response = await launch(await sign());
  expect(response.status).toBe(200);
  const result = await response.json<{ key: string; snapshot: unknown }>();
  expect(result.key).toBe(parseAtlas(result.snapshot).homes[0].key);
});

test("owner-only private commands deliver a Web App button once and keep credentials out of links", async () => {
  const { command, sent, ref } = await setup();
  expect((await command("/atlas", 1, owner, "wrong")).status).toBe(404);
  await command("/atlas", 2, 456);
  expect(sent).toHaveLength(0);
  await command("/atlas", 3);
  await command("/atlas", 3);
  const selected = await ref(2);
  await command("/start " + selected, 4);
  expect(sent).toHaveLength(2);
  for (const reply of sent) {
    expect(String(reply.chat_id)).toBe(String(owner));
    const url = new URL(reply.reply_markup.inline_keyboard[0][0].web_app.url);
    expect(url.origin).toBe(origin);
    expect(url.searchParams.get("ref")).toBe(
      reply === sent[0] ? null : selected,
    );
    expect(url.href).not.toContain(password);
    expect(url.href).not.toContain(token);
  }
});

test("owner launch from the private chat carries an opaque header and consumes the signature once", async () => {
  const { launch, ref } = await setup();
  const selected = await ref(2);
  expect(selected).toMatch(/^a[a-z0-9]{62}$/);
  const body = await sign(undefined, owner, 6);
  expect((await launch(body, selected + "x")).status).toBe(403);
  const response = await launch(body, selected);
  expect(response.status).toBe(200);
  expect((await response.json<{ key: string }>()).key).toBe(
    selected.slice(1, 33),
  );
  expect((await launch(body)).status).toBe(403);
});

test("Basic sign-in, same-origin and failed catalog traversal never leak incomplete data", async () => {
  const { e, get, request, fetcher } = await setup();
  const login = await get("/atlas-login");
  expect(login.status).toBe(303);
  expect(login.headers.get("Location")).toBe("/atlas/?private=1");
  expect((await get("/api/atlas?a=b")).status).toBe(404);
  expect(
    (
      await request("/api/atlas", {
        headers: {
          authorization: credentials(),
          Origin: "https://other.invalid",
        },
      })
    ).status,
  ).toBe(403);
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(
    Response.json({ results: [listing(1)], has_more: true }),
  );
  const failed = await get();
  expect(failed.status).toBe(503);
  expect(await failed.text()).toBe("");
  e.ATLAS_KEY = "short";
  expect((await get()).status).toBe(404);
});

test("the native Worker request accepts cover transport and never follows upstream redirects", async () => {
  const { rows, get, fetcher } = await setup();
  Object.assign(rows[0].properties, {
    URL: { url: "https://www.idealista.com/inmueble/123/" },
    "Listing ID": { rich_text: [{ plain_text: "idealista:123" }] },
    "Photo URL": { url: "https://img3.idealista.com/blur/WEB_DETAIL/0/id.jpg" },
  });
  const { extras } = await (
    await get()
  ).json<{ extras: Record<string, { photo: boolean }> }>();
  const [key] = Object.keys(extras);
  expect(extras[key].photo).toBe(true);
  const path = "/api/atlas/photo/" + key;
  const bytes = Uint8Array.of(255, 216, 255, 1, 255, 217);
  let redirect = "";
  fetcher.mockImplementationOnce(async (input, init) => {
    redirect = new Request(input, init).redirect;
    return new Response(bytes, { headers: { "Content-Type": "image/jpeg" } });
  });
  const result = await get(path);
  expect(result.status).toBe(200);
  expect(redirect).toBe("manual");
  expect(new Uint8Array(await result.arrayBuffer())).toEqual(bytes);
  fetcher.mockResolvedValueOnce(
    Response.redirect("https://example.test/other", 302),
  );
  expect((await get(path)).status).toBe(404);
});
