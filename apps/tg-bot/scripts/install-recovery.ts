import { hash, type Profile, type State } from "./installation.ts";
import type { Api } from "./install-workspace.ts";

// The UUID must come from the operator's independent creation audit. Never
// discover an installation by listing databases or by matching a name alone.
export async function recoverDatabase(
  profile: Profile,
  state: State,
  id: string,
  cloud: Api,
  approval?: string,
) {
  const request = state.databaseRequest;
  if (
    !request ||
    typeof request.plan !== "string" ||
    typeof request.attempt !== "string" ||
    !/^[a-f0-9]{64}$/.test(request.plan) ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(request.attempt) ||
    request.profile !== hash([profile, state.sources]) ||
    state.target !==
      hash([profile.account, profile.bot, profile.installation]) ||
    state.pending !== "database" ||
    state.db !== undefined ||
    state.pair !== undefined ||
    state.worker ||
    !/^[a-f0-9]{32}$/.test(state.sources.inventory ?? "") ||
    (profile.inventory && profile.inventory !== state.sources.inventory) ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
  )
    throw Error("No matching interrupted creation");
  const name = "rentswoop-" + profile.bot;
  const db = await cloud<{ uuid: string; name: string }>("d1/database/" + id);
  if (
    db.uuid !== id ||
    db.name !== name ||
    (await cloud("workers/scripts/" + name + "/settings")) !== null
  )
    throw Error("Unexpected resource");
  const digest = hash({ operation: "recover-database", profile, state, id });
  if (approval === undefined)
    return {
      version: 1,
      exit: 2,
      next: "recover-database",
      effect:
        "Confirm the creation audit and restore the database ID in the local checkpoint only.",
      approval: digest,
    };
  if (approval !== digest) throw Error("Approval changed");
  const next = structuredClone(state);
  next.db = id;
  delete next.pending;
  delete next.databaseRequest;
  next.verified = [...new Set([...(next.verified ?? []), "database"])];
  return { version: 1, exit: 2, next: "plan", checkpoint: next };
}
