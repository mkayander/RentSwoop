import { hash, templates, type Profile, type State } from "./installation.ts";
import { schedulerStep, type Audit } from "./install-scheduler.ts";

type Template = ReturnType<typeof templates>[number];
type Operation = "prepare" | "pause" | "enable";
export type ProviderAudit = Audit & {
  principal: string;
  revision: string;
  write: boolean;
  exclusive: boolean;
  managed: string[];
  change?: {
    request: string;
    task: string | null;
    revision: string;
    outcome: "applied" | "rejected";
  };
};
type Change = {
  target: string;
  profile: string;
  previous?: string;
  principal: string;
  installation: string;
  role: string;
  operation: Operation;
  revision: string;
  id: string | null;
  expected: string | null;
  desired: string;
  paused: boolean;
  template?: Template;
};
export type SchedulerCheckpoint = {
  account: string;
  previous?: string;
  pending?: { request: string; change: Change };
};

function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Scheduler handoff held");
}
function token(value: unknown) {
  return typeof value === "string" && /^[a-zA-Z0-9._:-]{1,160}$/.test(value);
}

function inspectRole(
  p: Profile,
  state: State,
  inventory: unknown,
  prior: SchedulerCheckpoint | undefined,
  role: string,
  pause: boolean,
  now: number,
) {
  check(
    p.mode === "automated" &&
      state.worker === true &&
      !state.pending &&
      /^[a-f0-9]{32}$/.test(state.sources.inventory ?? "") &&
      /^[a-f0-9]{32}$/.test(state.sources.queue ?? "") &&
      state.sources.inventory !== state.sources.queue &&
      (!p.inventory || p.inventory === state.sources.inventory) &&
      (!p.queue || p.queue === state.sources.queue) &&
      state.target === hash([p.account, p.bot, p.installation]),
  );
  // An old optional task can still run after its profile option was removed.
  // Permit pausing that exact managed task, never preparing or enabling it.
  const template = templates(
    role === "photos" && pause ? { ...p, photos: true } : p,
    state.sources,
  ).find((t) => t.role === role);
  check(template);
  const report = schedulerStep(template, state.target, inventory, now);
  const audit = inventory as ProviderAudit;
  check(
    report.status !== "failed" &&
      report.status !== "unsupported" &&
      audit.version === 2 &&
      token(audit.principal) &&
      token(audit.revision) &&
      audit.exclusive === true &&
      Array.isArray(audit.managed) &&
      audit.managed.every(token) &&
      new Set(audit.tasks.map((t) => t.id)).size === audit.tasks.length &&
      new Set(audit.managed).size === audit.managed.length &&
      audit.managed.every((id) =>
        audit.tasks.some(
          (t) => t.id === id && t.installation === p.installation,
        ),
      ),
  );
  // An unrelated household may have its own jobs. Within this installation,
  // a complete audit must not contradict its own exclusive ownership claim.
  // Leave an exact pause and pending receipt reconciliation available.
  if (!pause && !prior?.pending) {
    const roles = new Set<string>();
    for (const task of audit.tasks) {
      check(task.installation);
      if (task.installation !== p.installation) continue;
      check(!roles.has(task.role) && audit.managed.includes(task.id));
      roles.add(task.role);
    }
  }
  if (!pause && !p.photos && !prior?.pending)
    check(
      !audit.tasks.some(
        (t) =>
          t.installation === p.installation && t.role === "photos" && !t.paused,
      ),
    );
  const account = hash([state.target, audit.principal]);
  if (prior !== undefined)
    check(
      prior &&
        prior.account === account &&
        Object.keys(prior).every((k) =>
          ["account", "previous", "pending"].includes(k),
        ) &&
        (prior.previous === undefined ||
          (typeof prior.previous === "string" &&
            /^[a-f0-9]{64}$/.test(prior.previous))) &&
        (prior.pending === undefined || prior.pending?.change),
    );
  const current = audit.tasks.find(
    (t) => t.installation === p.installation && t.role === role,
  );
  if (current) check(audit.managed.includes(current.id) && token(current.id));
  return { audit, current, account, template, report };
}

// A complete audit is supplied by the household's authenticated agent. An
// approval stages one conditional change. It never authenticates the caller.
export function handoff(
  p: Profile,
  state: State,
  inventory: unknown,
  prior: SchedulerCheckpoint | undefined,
  role: string,
  operation: string,
  now: number,
): {
  version: number;
  role: string;
  operation: string;
  permissions: string[];
  trigger: string;
  status: string;
  exit: number;
  approval?: string;
  checkpoint?: SchedulerCheckpoint;
} {
  check(
    operation === "prepare" || operation === "pause" || operation === "enable",
  );
  const { audit, current, account, template, report } = inspectRole(
    p,
    state,
    inventory,
    prior,
    role,
    operation === "pause",
    now,
  );
  const details = {
    version: 1,
    role,
    operation,
    permissions: report.details.permissions,
    trigger: report.details.trigger,
  };
  if (prior?.pending) {
    const { request, change } = prior.pending;
    check(
      change.profile === hash([p, state]) &&
        change.previous === prior.previous &&
        change.role === role &&
        change.operation === operation &&
        change.principal === audit.principal &&
        change.target === state.target &&
        change.installation === p.installation &&
        hash(change) === request,
    );
    const receipt = audit.change;
    if (
      receipt?.outcome === "rejected" &&
      receipt.request === request &&
      receipt.revision === audit.revision &&
      receipt.task === change.id &&
      (current?.id ?? null) === change.id &&
      (current?.digest ?? null) === change.expected &&
      (!current || current.paused === (operation !== "pause"))
    )
      return {
        ...details,
        status: "rejected",
        exit: 2,
        approval: hash([request, receipt]),
        checkpoint: { account, previous: request },
      };

    if (
      !current ||
      receipt?.outcome !== "applied" ||
      receipt.request !== request ||
      receipt.task !== current.id ||
      receipt.revision !== audit.revision ||
      audit.revision === change.revision ||
      (change.id !== null && current.id !== change.id) ||
      current.digest !== change.desired ||
      current.paused !== change.paused
    )
      return { ...details, status: "pending", exit: 2 };
    return {
      ...details,
      status: "confirmed",
      exit: 0,
      approval: hash([request, receipt]),
      checkpoint: { account, previous: request },
    };
  }
  check(audit.write === true && (operation === "pause" || p.rights === true));
  const desired = hash(template);
  if (operation === "prepare") {
    // Never modify an active job's filter, cadence or instructions.
    if (current?.digest === desired)
      return { ...details, status: report.details.state, exit: 0 };
    check(!current || current.paused);
  } else {
    check(current);
    if (operation === "enable") check(current.digest === desired);
    if (current.paused === (operation === "pause"))
      return { ...details, status: report.details.state, exit: 0 };
  }
  const change: Change = {
    target: state.target,
    profile: hash([p, state]),
    previous: prior?.previous,
    principal: audit.principal,
    installation: p.installation,
    role,
    operation,
    revision: audit.revision,
    id: current?.id ?? null,
    expected: current?.digest ?? null,
    desired: operation === "pause" ? current!.digest : desired,
    paused: operation !== "enable",
    ...(operation === "prepare" ? { template } : {}),
  };
  const request = hash(change);
  return {
    ...details,
    status: current ? "change" : "create",
    exit: 2,
    approval: request,
    checkpoint: {
      account,
      previous: prior?.previous,
      pending: { request, change },
    },
  };
}

// Only a host that can enforce both the expected revision and idempotency
// key atomically may implement this adapter. No implicit network fallback.
export async function submitHandoff(
  p: Profile,
  state: State,
  stored: SchedulerCheckpoint,
  host: {
    inspect: () => Promise<ProviderAudit>;
    applyOnce: (request: string, change: Change) => Promise<void>;
  },
  now = Date.now,
) {
  const pending = stored.pending;
  check(pending);
  const { role, operation } = pending.change;
  const before = await host.inspect();
  const receipt = handoff(p, state, before, stored, role, operation, now());
  if (receipt.status !== "pending") return receipt.status;
  // A receipt for this exact request that disagrees with the inventory
  // needs reconciliation. Even a nominally unchanged revision cannot justify
  // resubmission when the provider already claims an outcome.
  if (before.change?.request === pending.request) return "pending";
  const plan = handoff(
    p,
    state,
    before,
    { account: stored.account, previous: stored.previous },
    role,
    operation,
    now(),
  );
  check(plan.approval === pending.request && plan.checkpoint?.pending);
  await host.applyOnce(pending.request, plan.checkpoint.pending.change);
  return handoff(p, state, await host.inspect(), stored, role, operation, now())
    .status;
}

// Inventory only. Configuration cannot prove that in-flight work has drained
// or that provider authorization or the Worker schedule has been revoked.
export function disconnectPlan(
  p: Profile,
  state: State,
  inventory: unknown,
  prior: SchedulerCheckpoint | undefined,
  now: number,
) {
  check(prior && !prior.pending);
  const roles = ["mail", "review", "photos"].map((role) => {
    const { current, audit } = inspectRole(
      p,
      state,
      inventory,
      prior,
      role,
      true,
      now,
    );
    return {
      role,
      status: !current
        ? "absent"
        : current.paused
          ? "paused"
          : audit.write === true
            ? "pause_required"
            : "manual_pause_required",
    };
  });
  const manual = roles.some((r) => r.status === "manual_pause_required");
  const pending = manual || roles.some((r) => r.status === "pause_required");
  return {
    version: 1,
    roles,
    next: manual
      ? "pause_owned_tasks_in_provider"
      : pending
        ? "approve_each_pause"
        : "verify_drain_and_worker_schedule",
    exit: pending ? 2 : 0,
  };
}
