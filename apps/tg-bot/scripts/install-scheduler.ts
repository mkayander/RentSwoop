import { archiveInstructions } from "./mail-archive.ts";
import {
  hash,
  taskStatus,
  type Task,
  type templates,
  type Step,
} from "./installation.ts";

type Template = ReturnType<typeof templates>[number];
type Trigger = "gmail" | "clock";
type Observation = Omit<Task, "observed"> & {
  trigger: Trigger;
  paused: boolean;
  configuredAt: number;
  receipt?: {
    id: string;
    trigger: Trigger;
    task: string;
    digest: string;
    at: number;
    success: boolean;
  };
};
export type Audit = {
  version: 2;
  target: string;
  inspectedAt: number;
  complete: boolean;
  gmail: boolean;
  clock: boolean;
  tasks: Observation[];
};

// Optional private operator inventory. Never promote a configuration or manual
// run to a successful original event. Legacy task arrays keep their v1 meaning.
export function schedulerStep(
  template: Template,
  target: string,
  inventory: unknown,
  now: number,
) {
  const digest = hash(template);
  const trigger = template.role === "mail" ? "gmail" : "clock";
  const permissions =
    trigger === "gmail"
      ? [
          "matching new mail",
          "catalog read and insert",
          ...(template.prompt.endsWith(archiveInstructions)
            ? ["Gmail labels and message modification"]
            : []),
        ]
      : ["timed execution", "read originals", "update authorized fields"];
  function report(
    state: string,
    decision: Step["decision"],
    status: Step["status"],
  ) {
    return {
      decision,
      status,
      details: { digest, trigger, state, permissions },
    };
  }
  if (!inventory) return report("limited", "skip", "unsupported");
  let tasks: Task[];
  if (Array.isArray(inventory)) tasks = inventory;
  else {
    const data = inventory as Audit;
    if (
      data.version !== 2 ||
      data.target !== target ||
      !Array.isArray(data.tasks)
    )
      return report("wrong target", "skip", "failed");
    if (
      data.complete !== true ||
      data[trigger] !== true ||
      !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(data.inspectedAt) ||
      data.inspectedAt <= 0 ||
      data.inspectedAt > now ||
      now - data.inspectedAt > 3600000
    )
      return report("limited", "skip", "unsupported");
    const receipts = new Set<string>();
    tasks = [];
    for (const entry of data.tasks) {
      if (
        !entry ||
        typeof entry.installation !== "string" ||
        (entry.installation !== "" &&
          !/^[a-z0-9-]{1,32}$/.test(entry.installation)) ||
        !["mail", "review", "photos"].includes(entry.role) ||
        typeof entry.id !== "string" ||
        !entry.id.trim() ||
        typeof entry.paused !== "boolean" ||
        !Number.isSafeInteger(entry.configuredAt) ||
        entry.configuredAt <= 0 ||
        entry.configuredAt > data.inspectedAt ||
        entry.trigger !== (entry.role === "mail" ? "gmail" : "clock") ||
        typeof entry.digest !== "string" ||
        !/^[a-f0-9]{64}$/.test(entry.digest)
      )
        return report("invalid inventory", "skip", "failed");
      const r = entry.receipt;
      if (r) {
        if (typeof r.id !== "string" || !r.id.trim() || receipts.has(r.id))
          return report("ambiguous receipt", "skip", "failed");
        receipts.add(r.id);
      }
      const observed = Boolean(
        r &&
        r.task === entry.id &&
        r.trigger === entry.trigger &&
        r.digest === entry.digest &&
        r.success === true &&
        Number.isSafeInteger(r.at) &&
        r.at >= entry.configuredAt &&
        r.at <= data.inspectedAt,
      );
      tasks.push({ ...entry, observed });
    }
    if (taskStatus(template, tasks) === "ambiguous")
      return report("ambiguous", "skip", "failed");
    if (
      data.tasks.some(
        (t) =>
          t.installation === template.installation &&
          t.role === template.role &&
          t.paused,
      )
    )
      return report("paused", "skip", "awaiting user");
  }
  const status = taskStatus(template, tasks);
  if (status === "ambiguous") return report(status, "skip", "failed");
  if (status === "create" || status === "change")
    return report(status, status, "awaiting user");
  return report(
    status === "configured" ? "awaiting first run" : status,
    "reuse",
    status,
  );
}
