import { reconcileIntake, type Ledger } from "./intake-report.ts";

export const processedLabel = "🏠 RentSwoop/Обработано";
export const archiveInstructions = [
  "Only handle genuine rental alerts. Count all property cards before extracting links.",
  "Require complete mail and inventory reads, a positive known count and a decision for every position.",
  "Accept deliberate policy rejections, confirmed duplicates or successful syncs. Verify unique ID and URL or confirmed alias and all intended edits by Notion read-back.",
  "Leave the whole message in Inbox on gaps, ambiguous identity, deferred decisions or sync errors. An existing intake label alone proves nothing.",
  `Resolve the exact Gmail user label ${processedLabel}, creating it if missing.`,
  "For each completed message, add that label ID and remove only INBOX in one batch_modify_email by exact message ID. Never edit threads, delete mail, change UNREAD or remove other labels.",
  "Read back even after a lost response. Verify labels and unread state. Skip completed messages. Retry only missing changes once after a successful read. Report unresolved failures without repeating imports.",
].join(" ");

type Message = {
  id: string;
  label_ids: string[];
};

// A connected importer binds opaque ledger keys to actual rental alerts in
// memory. The report CLI and Worker have no mailbox credentials or write path.
export type MailConnector = {
  resolveLabel(
    name: string,
  ): Promise<{ type: string; name: string; id: string }>;
  read(id: string): Promise<Message>;
  modify(change: {
    message_ids: string[];
    add_labels: string[];
    remove_labels: string[];
  }): Promise<unknown>;
};

function labels(message: Message, id: string) {
  if (
    message.id !== id ||
    !Array.isArray(message.label_ids) ||
    !message.label_ids.every((l) => typeof l === "string" && l.length > 0) ||
    message.label_ids.some((l) =>
      ["SPAM", "TRASH", "DRAFT", "SENT"].includes(l),
    )
  )
    throw Error("Unexpected message");
  return new Set(message.label_ids);
}

async function archiveOne(gmail: MailConnector, id: string, label: string) {
  let current = labels(await gmail.read(id), id);
  const unread = current.has("UNREAD");
  for (let attempt = 0; attempt < 2; attempt++) {
    if (current.has(label) && !current.has("INBOX")) return "unchanged";
    try {
      await gmail.modify({
        message_ids: [id],
        add_labels: current.has(label) ? [] : [label],
        remove_labels: current.has("INBOX") ? ["INBOX"] : [],
      });
    } catch {
      // A lost response can mean success. Only read-back can authorize retry.
    }
    const after = labels(await gmail.read(id), id);
    if (
      after.has("UNREAD") !== unread ||
      [...current].some((l) => l !== "INBOX" && !after.has(l))
    )
      return "uncertain";
    if (after.has(label) && !after.has("INBOX")) return "archived";
    current = after;
  }
  return "uncertain";
}

export async function archiveProcessedAlerts(
  ledger: Ledger,
  rentalMessages: ReadonlyMap<string, string>,
  gmail: MailConnector,
) {
  const { report, ready } = reconcileIntake(ledger);
  const counts = {
    held: report.messages - ready.size,
    archived: 0,
    unchanged: 0,
    uncertain: 0,
  };
  if (!ready.size) return counts;
  const ids = [...ready].map((key) => rentalMessages.get(key));
  if (
    new Set(rentalMessages.values()).size !== rentalMessages.size ||
    !ids.every(
      (id): id is string =>
        typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id),
    )
  )
    throw Error("Missing or ambiguous rental message binding");
  const label = await gmail.resolveLabel(processedLabel);
  if (
    label.type !== "user" ||
    label.name !== processedLabel ||
    !/^Label_\d+$/.test(label.id)
  )
    throw Error("Invalid processed label");
  for (const id of ids) {
    try {
      counts[await archiveOne(gmail, id, label.id)]++;
    } catch {
      counts.uncertain++;
    }
  }
  return counts;
}
