import type { Catalog } from "../src/catalog.ts";

export const clients = [
  "worker",
  "telegram",
  "gmail",
  "discovery",
  "recovery",
  "reviewer",
  "photos",
  "enrichment",
  "operator",
  "projection",
  "site",
  "journal",
] as const;
type Client = (typeof clients)[number];
type Scope = { workspace: string; epoch: number; generation: number };
type Probe = Scope & {
  observedAt: number;
  complete: boolean;
  clients: {
    client: Client;
    // Fingerprint of the complete owner inventory and last external write.
    position: string;
    inFlight: number;
    status: "paused" | "absent";
    denied: boolean;
  }[];
};
export type WriterFence = Scope & {
  frozenAt: number;
  positions: Record<Client, string>;
  inspect: () => Promise<Probe>;
};

// The private adapter owns the external pause lock throughout the operation.
// Re-read from the original services, never infer revocation from configuration.
export function writerFence(c: Catalog, input: WriterFence) {
  const { inspect, ...expected } = input;
  const pin = structuredClone(expected);
  return async () => {
    const started = Date.now();
    const evidence = await inspect();
    const now = Date.now();
    if (
      typeof pin.workspace !== "string" ||
      !pin.workspace.trim() ||
      pin.workspace !== c.workspace ||
      !Number.isSafeInteger(pin.epoch) ||
      pin.epoch < 1 ||
      pin.epoch !== c.epoch ||
      !Number.isSafeInteger(pin.generation) ||
      pin.generation < 1 ||
      !Number.isSafeInteger(pin.frozenAt) ||
      pin.frozenAt <= 0 ||
      pin.frozenAt > started ||
      now - pin.frozenAt > 900000 ||
      evidence.complete !== true ||
      evidence.workspace !== pin.workspace ||
      evidence.epoch !== pin.epoch ||
      evidence.generation !== pin.generation ||
      !Number.isSafeInteger(evidence.observedAt) ||
      evidence.observedAt < pin.frozenAt ||
      evidence.observedAt < started ||
      evidence.observedAt > now ||
      now - evidence.observedAt > 60000 ||
      !Array.isArray(evidence.clients) ||
      evidence.clients.length !== clients.length ||
      Object.keys(pin.positions).length !== clients.length ||
      clients.some((client) => {
        const row = evidence.clients.find((item) => item.client === client);
        return (
          !row ||
          row.inFlight !== 0 ||
          row.denied !== true ||
          (row.status !== "absent" && row.status !== "paused") ||
          typeof row.position !== "string" ||
          !/^[0-9a-f]{64}$/.test(row.position) ||
          row.position !== pin.positions[client]
        );
      })
    )
      throw Error("External fence");
  };
}
