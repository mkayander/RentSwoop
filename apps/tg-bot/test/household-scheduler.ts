import { hash, type Profile, type State } from "../scripts/installation.ts";
import {
  handoff,
  type SchedulerCheckpoint,
  type ProviderAudit,
} from "../scripts/install-handoff.ts";

type Pending = NonNullable<SchedulerCheckpoint["pending"]>;

// Test-only provider for a single synthetic household. The synchronous commit
// below represents one provider transaction. No credential or network fallback.
export function householdScheduler(
  profile: Profile,
  state: State,
  now: () => number,
) {
  const audit: ProviderAudit = {
    version: 2,
    principal: "synthetic",
    target: state.target,
    revision: "r0",
    inspectedAt: now(),
    complete: true,
    exclusive: true,
    clock: true,
    gmail: true,
    write: true,
    tasks: [],
    managed: [],
  };
  const applied = new Set<string>();
  const snapshot = () => structuredClone({ ...audit, inspectedAt: now() });
  let loseReply = false;
  return {
    inspect: async () => snapshot(),
    loseNextReply() {
      loseReply = true;
    },
    revoke() {
      audit.write = false;
    },
    writes: () => applied.size,
    async applyOnce(request: string, change: Pending["change"]) {
      if (!audit.write || hash(change) !== request) throw Error("Denied");
      if (applied.has(request)) return;
      // Rebuild using the current revision, grants and task identity at commit.
      const current = handoff(
        profile,
        state,
        snapshot(),
        {
          account: hash([state.target, audit.principal]),
          previous: change.previous,
        },
        change.role,
        change.operation,
        now(),
      );
      if (current.approval !== request) throw Error("Stale change");
      const id = change.id ?? "task-" + change.role;
      const task = {
        id,
        installation: profile.installation,
        role: change.role,
        trigger:
          change.role === "mail" ? ("gmail" as const) : ("clock" as const),
        paused: change.paused,
        digest: change.desired,
        configuredAt: now(),
      };
      if (change.id === null) {
        audit.managed.push(id);
        audit.tasks.push(task);
      } else audit.tasks = audit.tasks.map((t) => (t.id === id ? task : t));
      applied.add(request);
      audit.revision = "r" + applied.size;
      audit.change = {
        request,
        task: id,
        revision: audit.revision,
        outcome: "applied",
      };
      if (loseReply) {
        loseReply = false;
        throw Error("Lost reply");
      }
    },
    simulate(role: string) {
      const t = audit.tasks.find((t) => t.role === role);
      if (!t || t.paused) throw Error("No running task");
      t.receipt = {
        id: "synthetic-" + role + "-" + audit.revision,
        at: now(),
        task: t.id,
        trigger: t.trigger,
        digest: t.digest,
        success: true,
      };
    },
  };
}
