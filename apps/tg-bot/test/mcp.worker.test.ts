/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import {
  createExecutionContext,
  waitOnExecutionContext,
} from "cloudflare:test";
import { expect, test } from "vitest";
import worker, { type McpEnv } from "../src/mcp.ts";
import schema from "../mcp/owner.sql?raw";
const origin = "https://mcp.example.org",
  resource = origin + "/mcp";
const config = {
  ...env,
  MCP_ORIGIN: origin,
  RS_KEY: "",
  RS_ORIGIN: "",
  RS_WORKSPACE: "",
} as unknown as McpEnv;
const send = async (path: string, init?: RequestInit) => {
  const ctx = createExecutionContext();
  const result = await worker.fetch(
    new Request(origin + path, init),
    config,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return result;
};
const post = (data: unknown, headers = {}) => ({
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(data),
});
const msg = { method: "tools/call", id: 1, params: { name: "journal_status" } };
test("MCP discovery is public but Site headers never grant access", async () => {
  expect((await send("/mcp")).status).toBe(405);
  expect((await send("/mcp", post({ method: "tools/list" }))).status).toBe(200);
  const res = await send(
    "/mcp",
    post(msg, {
      "oai-authenticated-user-id": "owner",
      "oai-authenticated-user-email": "owner",
    }),
  );
  expect(res.status).toBe(401);
  expect(res.headers.get("www-authenticate")).toContain(
    "oauth-protected-resource",
  );
  expect(
    await (await send("/.well-known/oauth-protected-resource/mcp")).json(),
  ).toMatchObject({ resource });
  expect(
    await (await send("/.well-known/oauth-authorization-server")).json(),
  ).toMatchObject({
    issuer: origin,
    authorization_response_iss_parameter_supported: true,
  });
});
test("ChatGPT DCR, consent, single-use owner pairing, scoped PKCE exchange and renewal", async () => {
  for (const sql of schema.split(";").filter((s) => s.trim()))
    await config.DB.prepare(sql).run();
  const redirect_uri = "https://chatgpt.com/connector_platform_oauth_redirect";
  const register = (url: string) =>
    send(
      "/register",
      post({
        redirect_uris: [url],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        client_name: "ChatGPT",
      }),
    );
  expect((await register("https://other.example.org")).status).toBe(400);
  const registered = await register(redirect_uri);
  expect(registered.status).toBe(201);
  const { client_id } = await registered.json<{ client_id: string }>();
  const code_verifier = "x".repeat(64),
    owner = "a".repeat(64);
  const hash = async (s: string) =>
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    );
  await config.DB.prepare("INSERT INTO owner_pairing VALUES(1,?,?)")
    .bind(
      Array.from(await hash(owner), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join(""),
      Date.now() + 60000,
    )
    .run();
  const query = new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri,
    scope: "journal offline_access",
    state: "abc",
    resource,
    code_challenge_method: "S256",
    code_challenge: btoa(String.fromCharCode(...(await hash(code_verifier))))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", ""),
  });
  const approve = async (code: string, source = origin, decision = "allow") => {
    const page = await send("/authorize?" + query);
    expect(page.status).toBe(200);
    expect(page.headers.get("referrer-policy")).toBe("strict-origin");
    const handle =
      (await page.text()).match(/name="handle" value="([^"]+)"/)?.[1] ?? "";
    const cookie = page.headers.get("set-cookie")?.split(";")[0] ?? "";
    return send("/authorize", {
      method: "POST",
      headers: { origin: source, cookie },
      body: new URLSearchParams({ code, handle, decision }),
    });
  };
  expect((await approve(owner, "https://other.example.org")).status).toBe(403);
  expect((await approve(owner, "null")).status).toBe(403);
  expect((await approve(owner, origin, "deny")).status).toBe(303);
  expect((await approve("b".repeat(64))).status).toBe(403);
  const result = await approve(owner);
  expect(result.status).toBe(303);
  expect(result.headers.get("referrer-policy")).toBe("no-referrer");
  expect((await approve(owner)).status).toBe(403);
  const code =
    new URL(result.headers.get("location") ?? "").searchParams.get("code") ??
    "";
  const exchange = async (params: Record<string, string>) => {
    const response = await send("/token", {
      method: "POST",
      body: new URLSearchParams({ ...params, client_id, resource }),
    });
    expect(response.status).toBe(200);
    return response.json<{ access_token: string; refresh_token: string }>();
  };
  const grant = await exchange({
    grant_type: "authorization_code",
    code,
    code_verifier,
    redirect_uri,
  });
  const refreshed = await exchange({
    grant_type: "refresh_token",
    refresh_token: grant.refresh_token,
  });
  const allowed = await send(
    "/mcp",
    post(msg, { authorization: "Bearer " + refreshed.access_token }),
  );
  expect(allowed.status).toBe(200);
  expect(await allowed.text()).toContain("paired");
  expect(
    (await config.DB.prepare("SELECT count(*) AS n FROM last_exchange").first())
      ?.n,
  ).toBe(2);
});
