import { test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { previewDraft } from "@rentswoop/housing/setup";
import {
  hash,
  planner,
  templates,
  type State,
} from "../scripts/installation.ts";
import { prepareProfile } from "../scripts/install-prepare.ts";
import { provision } from "../scripts/install-cloud.ts";
import { recoverDatabase } from "../scripts/install-recovery.ts";
import { workspace, type Api } from "../scripts/install-workspace.ts";
import {
  handoff,
  submitHandoff,
  disconnectPlan,
  type SchedulerCheckpoint,
} from "../scripts/install-handoff.ts";
import { schedulerStep } from "../scripts/install-scheduler.ts";
import { householdScheduler } from "./household-scheduler.ts";

const restart = <T>(value: T): T => JSON.parse(JSON.stringify(value));

test.each(["en", "ru"])(
  "offline automated household journey in %s survives two lost replies",
  async (language) => {
    let time = 1700000000000;
    const now = () => ++time;
    const draft = {
      version: 1,
      language,
      mode: "automated",
      areas: ["River"],
      budget: 1200,
      requirePets: true,
      zone: "Europe/Madrid",
      officeMinutes: null,
      beachMinutes: 20,
    };
    const binding = {
      version: 1,
      issuedAt: now(),
      account: "a".repeat(32),
      installation: "sample",
      bot: "12345",
      parent: "b".repeat(32),
      operators: ["example.org"],
      schedule: "09:00",
      mailFilter: "label:Example",
      reviewer: "primary",
      rights: true,
    };
    const preview = previewDraft(draft);
    expect(preview.examples.some((e) => e.result === "matched")).toBe(true);
    const prepared = prepareProfile(draft, binding, binding.account, now());
    const { profile: p, approval } = prepareProfile(
      restart(draft),
      binding,
      binding.account,
      now(),
    );
    expect(approval).toBe(prepared.approval);
    expect(p).toMatchObject(preview.profile);
    let state: State = {
      target: hash([p.account, p.bot, p.installation]),
      sources: {},
    };
    const sources = new Map<string, unknown>();
    const notion: Api = (async (
      path: string,
      method?: string,
      body?: { initial_data_source: { properties: Record<string, object> } },
    ) => {
      if (path.startsWith("blocks/"))
        return {
          has_more: false,
          results: [...sources.keys()].map(() => ({ type: "child_database" })),
        };
      if (path === "databases" && method === "POST" && body) {
        const id = String(sources.size + 1).repeat(32);
        const properties = Object.fromEntries(
          Object.entries(body.initial_data_source.properties).map(
            ([field, definition]) => [
              field,
              { type: Object.keys(definition)[0] },
            ],
          ),
        );
        sources.set("data_sources/" + id, { id, properties });
        return { data_sources: [{ id }] };
      }
      if (sources.has(path) && !method) return sources.get(path);
      throw Error("Unexpected workspace call");
    }) as Api;
    for (const role of ["inventory", "queue"]) {
      const plan = planner(p, state);
      await workspace(p, state, plan.step, notion);
      expect(plan.result().next).toBe(role);
      expect(plan.result().approval).toBeTruthy();
      await plan.runs.get(role)!();
    }
    const checked = planner(p, state);
    await workspace(p, state, checked.step, notion);
    expect(checked.result().exit).toBe(0);
    expect(sources.size).toBe(2);

    const db = new DatabaseSync(":memory:");
    const uuid = "aaaaaaaa-bbbb-4444-8111-aaaaaaaaaaaa";
    const database = { uuid, name: "rentswoop-" + p.bot };
    let creates = 0,
      deployed = false;
    type Service = Parameters<typeof provision>[3];
    const service: Service = {
      template: JSON.parse(
        readFileSync(new URL("../wrangler.json", import.meta.url), "utf8"),
      ),
      schema: readFileSync(new URL("../schema.sql", import.meta.url), "utf8"),
      token: "fixture",
      notion: "fixture",
      request: async () => {
        throw Error("Unexpected request");
      },
      ask: async () => {
        throw Error("Pairing requires an owner");
      },
      telegram: (async (method: string) => {
        if (method === "getMe") return { id: Number(p.bot) };
        if (method === "getWebhookInfo") return { url: "" };
        throw Error("Unexpected Telegram call");
      }) as Service["telegram"],
      cloud: (async (path: string, method?: string, body?: { sql: string }) => {
        if (path === "workers/subdomain") return { subdomain: "fixture" };
        if (path.endsWith("/settings"))
          return deployed
            ? {
                bindings: [
                  { name: "DB", id: uuid },
                  { name: "NOTION_SOURCE", text: state.sources.inventory },
                  { name: "INSTALLATION", text: p.installation },
                ],
              }
            : null;
        if (path.endsWith("/schedules") && !method) return { schedules: [] };
        if (path === "d1/database" && method === "POST") {
          creates++;
          throw Error("Lost create response");
        }
        if (path.startsWith("d1/database?")) return creates ? [database] : [];
        if (path === "d1/database/" + uuid && creates === 1) return database;
        if (path.endsWith("/query") && body?.sql.startsWith("SELECT"))
          return [{ success: true, results: db.prepare(body.sql).all() }];
        throw Error("Unexpected cloud call");
      }) as Api,
      write: (config) => {
        expect(config.triggers.crons).toEqual([]);
        service.live = config;
      },
      run: ([cmd]) => {
        if (cmd === "d1") db.exec(service.schema);
        else if (cmd === "deploy") deployed = true;
        else throw Error("Unexpected write");
        return "";
      },
    };
    async function planCloud() {
      const plan = planner(p, state);
      await provision(p, state, plan.step, service);
      return plan;
    }
    try {
      const start = await planCloud();
      expect(start.result().next).toBe("database");
      const creationApproval = start.result().approval!;
      state.pending = "database";
      state.databaseRequest = {
        attempt: "aaaaaaaa-1111-4444-8222-bbbbbbbbbbbb",
        plan: creationApproval,
        profile: hash([p, state.sources]),
      };
      await expect(start.runs.get("database")!()).rejects.toThrow(
        "Lost create response",
      );
      state = restart(state);
      await expect(planCloud()).rejects.toThrow("ambiguous database");
      const recovery = await recoverDatabase(p, state, uuid, service.cloud);
      state = (
        await recoverDatabase(p, state, uuid, service.cloud, recovery.approval)
      ).checkpoint!;
      for (const step of ["bindings", "schema", "worker"]) {
        const plan = await planCloud();
        expect(plan.result().next).toBe(step);
        expect(plan.result().approval).toBeTruthy();
        await plan.runs.get(step)!();
      }
      expect((await planCloud()).result().next).toBe("pair");
      expect(creates).toBe(1);
      expect(state.worker).toBe(true);
    } finally {
      db.close();
    }

    // Separate scheduler sandbox. No pairing, activation or real trigger.
    const host = householdScheduler(p, state, now);
    let prior: SchedulerCheckpoint | undefined;
    async function change(
      role: string,
      op: string,
      interrupted?: SchedulerCheckpoint,
    ) {
      const plan = interrupted
        ? { checkpoint: interrupted, approval: interrupted.pending?.request }
        : handoff(p, state, await host.inspect(), prior, role, op, now());
      const saved = restart(plan.checkpoint!);
      expect(saved.pending!.request).toBe(plan.approval);
      expect(await submitHandoff(p, state, restart(saved), host, now)).toBe(
        "confirmed",
      );
      const confirmed = handoff(
        p,
        state,
        await host.inspect(),
        saved,
        role,
        op,
        now(),
      );
      expect(confirmed.status).toBe("confirmed");
      prior = restart(confirmed.checkpoint!);
    }
    const before = await host.inspect();
    const staged = (role: string) =>
      handoff(p, state, before, undefined, role, "prepare", now()).checkpoint!
        .pending!;
    const duplicate = staged("mail"),
      competing = staged("review");
    const pending = handoff(
      p,
      state,
      before,
      undefined,
      "mail",
      "prepare",
      now(),
    ).checkpoint!;
    host.loseNextReply();
    await expect(submitHandoff(p, state, pending, host, now)).rejects.toThrow(
      "Lost reply",
    );
    await change("mail", "prepare", restart(pending));
    await host.applyOnce(duplicate.request, duplicate.change);
    await expect(
      host.applyOnce(competing.request, competing.change),
    ).rejects.toThrow("Stale change");

    expect(host.writes()).toBe(1);
    expect(() => host.simulate("mail")).toThrow("No running task");
    await change("review", "prepare");
    await change("mail", "enable");
    await change("review", "enable");
    const statuses = async () => {
      const audit = await host.inspect();
      return templates(p, state.sources).map(
        (t) => schedulerStep(t, state.target, audit, now()).status,
      );
    };
    expect(await statuses()).toEqual(["configured", "configured"]);
    host.simulate("mail");
    expect(await statuses()).toEqual(["observed", "configured"]);
    host.simulate("review");
    expect(await statuses()).toEqual(["observed", "observed"]);
    await change("mail", "pause");
    await change("review", "pause");
    expect(
      disconnectPlan(p, state, await host.inspect(), prior, now()).exit,
    ).toBe(0);
    host.revoke();
    const revoked = await host.inspect();
    expect(() =>
      handoff(p, state, revoked, prior, "mail", "enable", now()),
    ).toThrow("held");
    expect(host.writes()).toBe(6);
  },
);
