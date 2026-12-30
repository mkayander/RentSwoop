import { createHash } from "node:crypto";
import { hash } from "./installation.ts";
import type { Audit } from "./install-scheduler.ts";
import type { Edit, Target, Item } from "../lib/catalog-api.ts";
import { remoteCatalog } from "./catalog-remote.ts";

const owners = {
  discovery: "review",
  mail: "mail",
  recovery: "review",
  reviewer: "review",
  photo: "photos",
} as const;
type Actor = keyof typeof owners;
type Access = Parameters<typeof remoteCatalog>[0];
type Proof = {
  source: "simulated" | "original";
  version: 1;
  actor: Actor;
  scope: string;
  grant: string;
  command: string;
  run: string;
  checkedAt: number;
};
type Pin = {
  task: string;
  digest: string;
  grant: string;
  command: string;
  run: string;
};
export type TriggerPins = {
  origin: string;
  target: Target;
  scheduler: string;
  since: number;
  actors: Record<Actor, Pin>;
};
const hex = (s: string) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const id = (s: string) => typeof s === "string" && s.trim().length > 0;
const scope = (origin: string, t: Target) =>
  hash([origin, t.installation, t.workspace, t.household, t.epoch]);

function matches(edit: Edit, row: Item) {
  const f = row.fields;
  if (row.inactive !== false || f["Listing ID"] !== edit.listing) return false;
  switch (edit.op) {
    case "photo":
      return id(edit.url) && f["Photo URL"] === edit.url;
    case "complete":
      return (
        ["Done", "Manual", "Blocked", "Failed", "Expired"].includes(
          edit.state,
        ) &&
        id(edit.result) &&
        f.State === edit.state &&
        f.Result === edit.result
      );
    case "intake": {
      const s = edit.source;
      return (
        id(s.title) &&
        id(s.url) &&
        f.Apartment === s.title &&
        f.URL === s.url &&
        row.edited === s.edited &&
        (edit.expected !== 0 ||
          (row.created === s.created && f["First seen"] === s.firstSeen)) &&
        Object.entries({
          Rent: s.rent,
          Fees: s.fees,
          Parking: s.parking,
          Beds: s.beds,
          Useful: s.useful,
        }).every(([k, v]) => v == null || (Number.isFinite(v) && f[k] === v))
      );
    }
    default:
      return false;
  }
}

// Run inside one authorized actor only. Never transfer its credential to
// the auditor or replay a write to discover whether it was committed.
export async function confirmTrigger(
  access: Access,
  run: { id: string; source: "simulated" | "original" },
  input: Edit,
  budget: number,
  transport: typeof fetch,
): Promise<Proof | null> {
  try {
    const config = structuredClone(access);
    const { role, origin, target, token } = config;
    const edit = structuredClone(input);
    run = structuredClone(run);
    if (
      ("shadowOnly" in config && config.shadowOnly !== false) ||
      !Object.hasOwn(owners, role) ||
      !id(run.id) ||
      (run.source !== "original" && run.source !== "simulated") ||
      !id(edit.replay) ||
      !id(edit.listing) ||
      !Number.isSafeInteger(edit.expected) ||
      edit.expected < 0 ||
      edit.op !==
        (role === "photo"
          ? "photo"
          : role === "reviewer"
            ? "complete"
            : "intake") ||
      !Number.isSafeInteger(budget) ||
      budget < 3 ||
      typeof transport !== "function"
    )
      return null;
    const client = remoteCatalog(config, 3, transport);
    const { current } = await client.confirm(edit);
    if (!matches(edit, current)) return null;
    return {
      version: 1,
      actor: role as Actor,
      scope: scope(origin, target),
      run: run.id,
      source: run.source,
      grant: createHash("sha256").update(token).digest("hex"),
      command: hash(edit),
      checkedAt: Date.now(),
    };
  } catch {
    return null;
  }
}

// Inspect existing installations only. Several phases of the same review
// task can share a run, but every phase needs an independent grant and edit.
export function auditTriggers(
  pins: TriggerPins,
  inventory: Audit,
  proofs: Proof[],
  source: "simulated" | "original",
  now = Date.now(),
) {
  const actors = Object.keys(owners) as Actor[];
  const blocked = {
    state: "blocked" as const,
    ownership: "unchanged" as const,
  };
  try {
    const { target } = pins;
    const { tasks, inspectedAt } = inventory;
    if (
      inventory.version !== 2 ||
      !hex(pins.scheduler) ||
      !Number.isSafeInteger(pins.since) ||
      pins.since <= 0 ||
      pins.since > inspectedAt ||
      inventory.target !== pins.scheduler ||
      inventory.complete !== true ||
      inventory.clock !== true ||
      inventory.gmail !== true ||
      !Number.isSafeInteger(inspectedAt) ||
      !Number.isSafeInteger(now) ||
      inspectedAt > now ||
      now - inspectedAt > 3600000 ||
      !Array.isArray(tasks) ||
      !Number.isSafeInteger(target.epoch) ||
      target.epoch < 1 ||
      ![target.installation, target.workspace, target.household].every(id) ||
      !Array.isArray(proofs) ||
      proofs.length > actors.length ||
      new Set(proofs.map((p) => p.actor)).size !== proofs.length ||
      proofs.some((p) => !Object.hasOwn(owners, p.actor)) ||
      new Set(tasks.map((t) => t.id)).size !== tasks.length ||
      new Set(actors.map((a) => pins.actors[a].grant)).size !== actors.length ||
      new Set(actors.map((a) => pins.actors[a].command)).size !==
        actors.length ||
      (source !== "original" && source !== "simulated")
    )
      return blocked;
    const observations = actors.map((actor) => {
      const pin = pins.actors[actor];
      const task = tasks.find((t) => t.id === pin.task);
      const proof = proofs.find((p) => p.actor === actor);
      const receipt = task?.receipt;
      const trigger = actor === "mail" ? "gmail" : "clock";
      if (!task || !proof || !receipt)
        return { actor, state: "absent" as const };
      if (
        !id(pin.task) ||
        !id(pin.run) ||
        !hex(pin.digest) ||
        !hex(pin.command) ||
        !hex(pin.grant) ||
        task.role !== owners[actor] ||
        task.installation !== target.installation ||
        task.digest !== pin.digest ||
        task.paused !== false ||
        task.trigger !== trigger ||
        tasks.some(
          (t) =>
            t !== task &&
            (t.receipt?.id === pin.run ||
              (t.role === task.role &&
                (!t.installation || t.installation === target.installation))),
        ) ||
        receipt.success !== true ||
        receipt.task !== pin.task ||
        receipt.trigger !== trigger ||
        receipt.digest !== pin.digest ||
        receipt.id !== pin.run ||
        !Number.isSafeInteger(task.configuredAt) ||
        task.configuredAt <= 0 ||
        !Number.isSafeInteger(receipt.at) ||
        receipt.at < task.configuredAt ||
        receipt.at < pins.since ||
        receipt.at > inspectedAt ||
        !Number.isSafeInteger(proof.checkedAt) ||
        proof.checkedAt < receipt.at ||
        proof.checkedAt > now ||
        now - proof.checkedAt > 3600000 ||
        proof.source !== source ||
        proof.version !== 1 ||
        proof.scope !== scope(pins.origin, target) ||
        proof.grant !== pin.grant ||
        proof.command !== pin.command ||
        proof.run !== pin.run
      )
        return { actor, state: "blocked" as const };
      return { actor, state: source };
    });
    return {
      state: observations.every((o) => o.state === source)
        ? source
        : ("blocked" as const),
      ownership: "unchanged" as const,
      observations,
    };
  } catch {
    return blocked;
  }
}
