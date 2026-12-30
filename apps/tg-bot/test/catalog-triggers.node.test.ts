import { createHash } from "node:crypto";
import { expect, test, vi } from "vitest";
import {
  confirmTrigger,
  auditTriggers,
  type TriggerPins,
} from "../scripts/catalog-triggers.ts";
import { hash } from "../scripts/installation.ts";
import type { Audit } from "../scripts/install-scheduler.ts";
import {
  execute,
  type Edit,
  type Item,
  type CatalogStore,
} from "../lib/catalog-api.ts";

const origin = "https://trial.example.test";
const target = {
  household: "demo",
  workspace: "local",
  installation: "sample",
  epoch: 2,
};
const actors = ["mail", "discovery", "reviewer", "recovery", "photo"] as const;
const source = {
  url: "https://www.idealista.com/inmueble/1/",
  title: "Example",
  created: "2026-01-01",
  edited: "2026-01-02",
  firstSeen: null,
  rent: 1000,
};
function fixture(role: (typeof actors)[number]) {
  const i = actors.indexOf(role);
  const token = "rsc1_" + String(i).repeat(64);
  const access = { target, origin, role, token };
  const task =
    role === "mail" ? "mail" : role === "photo" ? "photos" : "review";
  const run = { id: "run-" + task, source: "simulated" as const };
  const base = {
    listing: "idealista:1",
    page: String(i).repeat(32),
    expected: 0,
    replay: "event-" + role,
  };
  const edit: Edit =
    role === "reviewer"
      ? {
          ...base,
          expected: 2,
          op: "complete",
          state: "Failed",
          result: "No evidence",
        }
      : role === "photo"
        ? {
            ...base,
            expected: 1,
            op: "photo",
            url: "https://img1.idealista.com/blur/abc.jpg",
          }
        : { ...base, op: "intake", source };
  const item: Item = {
    ...base,
    version: edit.expected + 1,
    created: source.created,
    edited: source.edited,
    home: base.page,
    inactive: false,
    fields: {
      "Listing ID": base.listing,
      ...(edit.op === "photo"
        ? { "Photo URL": edit.url }
        : edit.op === "complete"
          ? { State: edit.state, Result: edit.result }
          : {
              Apartment: source.title,
              URL: source.url,
              Rent: source.rent,
              "First seen": null,
            }),
    },
  };
  const store: CatalogStore = {
    page: async (q) => {
      expect(q.exact).toBe(base.page);
      expect(q.op).toBe(role === "reviewer" ? "queue" : "read");
      return { total: 1, watermark: 7, after: null, items: [item] };
    },
    apply: vi.fn<CatalogStore["apply"]>(),
    receipt: async (replay) => ({
      page: base.page,
      version: edit.expected + 1,
      replay,
    }),
  };
  const transport = vi.fn<typeof fetch>(async (_, init) => {
    const { command } = JSON.parse(init?.body as string);
    return Response.json(await execute(store, role, command));
  });
  const pin = {
    task,
    digest: hash(task),
    grant: createHash("sha256").update(token).digest("hex"),
    command: hash(edit),
    run: run.id,
  };
  return { access, edit, run, transport, store, item, pin };
}

async function evidence() {
  const at = Date.now() - 1000;
  const pins: TriggerPins = {
    origin,
    target,
    scheduler: hash("account"),
    since: at - 5,
    actors: Object.fromEntries(
      actors.map((a) => [a, fixture(a).pin]),
    ) as TriggerPins["actors"],
  };
  const inventory: Audit = {
    version: 2,
    target: pins.scheduler,
    inspectedAt: at + 10,
    complete: true,
    clock: true,
    gmail: true,
    tasks: ["mail", "review", "photos"].map((role) => {
      const trigger = role === "mail" ? "gmail" : "clock";
      return {
        id: role,
        role,
        installation: target.installation,
        trigger,
        digest: hash(role),
        paused: false,
        configuredAt: at - 100,
        receipt: {
          id: "run-" + role,
          task: role,
          trigger,
          at,
          digest: hash(role),
          success: true,
        },
      };
    }),
  };
  const proofs = await Promise.all(
    actors.map(async (actor) => {
      const { access, run, edit, transport, store } = fixture(actor);
      const proof = await confirmTrigger(access, run, edit, 3, transport);
      expect(proof).not.toBeNull();
      expect(transport).toHaveBeenCalledTimes(3);
      expect(store.apply).not.toHaveBeenCalled();
      return proof!;
    }),
  );
  return { pins, inventory, proofs };
}
test("five scoped readbacks can share a timed job without claiming unattended access or leaking private fields", async () => {
  const { pins, inventory, proofs } = await evidence();
  const report = auditTriggers(pins, inventory, proofs, "simulated");
  expect(report).toMatchObject({ state: "simulated", ownership: "unchanged" });
  expect(JSON.stringify([proofs, report])).not.toMatch(
    /rsc1_|idealista|No evidence|event-|Example/,
  );
  expect(auditTriggers(pins, inventory, proofs, "original").state).toBe(
    "blocked",
  );
  expect(
    auditTriggers(pins, inventory, proofs.slice(1), "simulated"),
  ).toMatchObject({
    state: "blocked",
    observations: expect.arrayContaining([
      { actor: "mail", state: "absent" },
      ...actors.slice(1).map((actor) => ({ actor, state: "simulated" })),
    ]),
  });
});
test("stale epoch, replayed run, revoked task, missing capabilities and conflicting owners hold the audit", async () => {
  const input = await evidence();
  for (const change of [
    ({ pins }) => {
      pins.target.epoch++;
    },
    ({ inventory }) => {
      inventory.tasks[0].receipt!.at -= 10;
    },
    ({ pins }) => {
      pins.actors.mail.grant = pins.actors.reviewer.grant;
    },
    ({ pins }) => {
      pins.actors.reviewer.command = hash("changed");
    },
    ({ inventory }) => {
      inventory.tasks[0].paused = true;
    },
    ({ inventory }) => {
      inventory.tasks[0].receipt!.id = "run-review";
    },
    ({ inventory }) => {
      inventory.tasks[0].receipt!.at = Date.now() + 10000;
    },
    ({ inventory }) => {
      inventory.tasks[1].receipt!.success = false;
    },
    ({ inventory }) => {
      inventory.tasks[2].digest = hash("custom");
    },
    ({ inventory }) => {
      inventory.gmail = false;
    },
    ({ inventory }) => {
      inventory.tasks.push({
        ...inventory.tasks[1],
        id: "second",
        receipt: undefined,
      });
    },
    ({ proofs }) => {
      proofs[0] = proofs[1];
    },
    ({ proofs }) => {
      proofs[1].checkedAt -= 3600001;
    },
  ] as ((i: typeof input) => void)[]) {
    const data = structuredClone(input);
    change(data);
    expect(
      auditTriggers(data.pins, data.inventory, data.proofs, "simulated").state,
    ).toBe("blocked");
  }
});
test("denial, loss, throttle, conflict and exhausted budget do not mutate or retry", async () => {
  const { access, edit, run, transport } = fixture("mail");
  const check = (budget = 3) =>
    confirmTrigger(access, run, edit, budget, transport);
  expect(await check(2)).toBeNull();
  const shadow = { ...access, shadowOnly: true };
  expect(await confirmTrigger(shadow, run, edit, 3, transport)).toBeNull();
  expect(transport).not.toHaveBeenCalled();
  for (const status of [401, 403, 409, 429]) {
    transport.mockResolvedValueOnce(new Response(null, { status }));
    expect(await check()).toBeNull();
    expect(transport).toHaveBeenCalledTimes(1);
    transport.mockClear();
  }
  transport.mockRejectedValueOnce(Error("private failure"));
  expect(await check()).toBeNull();
  expect(transport).toHaveBeenCalledTimes(1);
  expect(await check()).not.toBeNull();
});
test("a receipt cannot conceal a stale or changed row", async () => {
  for (const actor of actors) {
    const { edit, run, access, item, transport } = fixture(actor);
    const check = () => confirmTrigger(access, run, edit, 3, transport);
    item.version++;
    expect(await check()).toBeNull();
    item.version--;
    item.fields[
      actor === "photo" ? "Photo URL" : actor === "reviewer" ? "Result" : "Rent"
    ] = null;
    expect(await check()).toBeNull();
  }
});
