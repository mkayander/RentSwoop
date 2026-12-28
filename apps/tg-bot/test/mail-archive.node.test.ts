import { expect, test, vi } from "vitest";
import { checkProfile, example, templates } from "../scripts/installation.ts";
import { intakeReport, type Ledger } from "../scripts/intake-report.ts";
import {
  archiveProcessedAlerts,
  processedLabel,
  type MailConnector,
} from "../scripts/mail-archive.ts";

function fixture() {
  const ledger: Ledger = {
    version: 1,
    mailComplete: true,
    inventoryComplete: true,
    inventory: ["idealista:42"],
    events: [
      {
        key: "privateKey",
        provider: "idealista",
        received: "2026-01-03T08:00:00.000Z",
        processed: "2026-01-03T08:01:00.000Z",
        labeled: true,
        expectedCards: 2,
        cards: [
          { position: 0, id: "42", outcome: "imported", reason: "read_back" },
          { position: 1, outcome: "rejected", reason: "seasonal" },
        ],
      },
    ],
  };
  const bindings = new Map([["privateKey", "a1"]]);
  const inbox = new Map([
    ["a1", ["INBOX", "UNREAD", "STARRED", "Label_8"]],
    ["a2", ["INBOX"]],
  ]);
  const label = { name: processedLabel, type: "user", id: "Label_9" };
  const gmail = {
    resolveLabel: vi.fn<MailConnector["resolveLabel"]>(async () => label),
    read: vi.fn<MailConnector["read"]>(async (id) => ({
      id,
      label_ids: inbox.get(id)!,
    })),
    modify: vi.fn<MailConnector["modify"]>(
      async ({ message_ids, add_labels, remove_labels }) => {
        for (const id of message_ids)
          inbox.set(id, [
            ...inbox.get(id)!.filter((l) => !remove_labels.includes(l)),
            ...add_labels,
          ]);
      },
    ),
  };
  const run = () => archiveProcessedAlerts(ledger, bindings, gmail);
  return {
    ledger,
    event: ledger.events[0],
    bindings,
    inbox,
    label,
    gmail,
    run,
  };
}

test("only explicit opt-in changes the mail template and invalid switches fail closed", () => {
  const before = templates(example, {});
  const after = templates(
    checkProfile({ ...example, archiveProcessedMail: true }),
    {},
  );
  expect(templates({ ...example, archiveProcessedMail: false }, {})).toEqual(
    before,
  );
  expect(after.slice(1)).toEqual(before.slice(1));
  expect(after[0]).toMatchObject({ event: example.mailFilter, role: "mail" });
  expect(before[0].prompt).not.toContain(processedLabel);
  for (const phrase of [
    processedLabel,
    "INBOX",
    "UNREAD",
    "Notion read-back",
    "batch_modify_email",
  ])
    expect(after[0].prompt).toContain(phrase);
  expect(() =>
    checkProfile(Object.assign({}, example, { archiveProcessedMail: "false" })),
  ).toThrow("profile");
});

test("sync mixed digest, keep another message in the same mailbox and replay without writes", async () => {
  const { ledger, event, inbox, gmail, run, bindings } = fixture();
  ledger.events.push({ ...event, key: "other", cards: [] });
  bindings.set("other", "a2");
  expect(intakeReport(ledger).archiveEligible).toBe(1);
  expect(JSON.stringify(intakeReport(ledger))).not.toContain("privateKey");
  expect(await run()).toEqual({
    held: 1,
    archived: 1,
    unchanged: 0,
    uncertain: 0,
  });
  expect(gmail.modify).toHaveBeenCalledWith({
    message_ids: ["a1"],
    add_labels: ["Label_9"],
    remove_labels: ["INBOX"],
  });
  expect(inbox.get("a1")).toEqual(["UNREAD", "STARRED", "Label_8", "Label_9"]);
  expect(inbox.get("a2")).toEqual(["INBOX"]);
  expect((await run()).unchanged).toBe(1);
  expect(gmail.modify).toHaveBeenCalledTimes(1);
});

test("incomplete or unresolved decisions never access Gmail even on labeled messages", async () => {
  const { ledger, event, gmail, run } = fixture();
  for (const field of ["mailComplete", "inventoryComplete"] as const) {
    ledger[field] = false;
    expect((await run()).held).toBe(1);
    ledger[field] = true;
  }
  for (const inventory of [[], ["idealista:42", "idealista:42"]]) {
    ledger.inventory = inventory;
    expect((await run()).held).toBe(1);
  }
  ledger.inventory = ["idealista:42"];
  for (const card of [
    { outcome: "deferred", reason: "review" },
    { outcome: "ambiguous", reason: "lost_response" },
    { outcome: "unknown", reason: "missing_history" },
    { outcome: "unmatched", reason: "parse" },
    { outcome: "duplicate", reason: "repeat", id: "missing" },
  ] as const) {
    event.cards[1] = { position: 1, ...card };
    expect((await run()).held).toBe(1);
  }
  event.cards.pop();
  expect((await run()).held).toBe(1);
  delete event.expectedCards;
  expect((await run()).held).toBe(1);
  event.cards = [];
  event.expectedCards = 0;
  expect((await run()).held).toBe(1);
  expect(gmail.resolveLabel).not.toHaveBeenCalled();
});

test("a confirmed duplicate completes a partial retry, including an already archived message", async () => {
  const { ledger, event, inbox, gmail, run } = fixture();
  event.cards.pop();
  inbox.set("a1", ["IMPORTANT"]);
  ledger.events.unshift({
    ...event,
    processed: "2026-01-03T09:00:00.000Z",
    cards: [{ position: 1, id: "42", outcome: "duplicate", reason: "repeat" }],
  });
  expect((await run()).archived).toBe(1);
  expect(gmail.modify.mock.calls[0][0].remove_labels).toEqual([]);
  expect(inbox.get("a1")).toEqual(["IMPORTANT", "Label_9"]);
});

test("lost receipt reconciles before retrying only missing changes", async () => {
  const { gmail, run, inbox } = fixture();
  gmail.modify.mockImplementationOnce(async () => {
    inbox.set("a1", [...inbox.get("a1")!, "Label_9"]);
    throw Error("timeout");
  });
  expect((await run()).archived).toBe(1);
  expect(gmail.modify.mock.calls[1][0]).toEqual({
    message_ids: ["a1"],
    add_labels: [],
    remove_labels: ["INBOX"],
  });
  expect(gmail.read).toHaveBeenCalledTimes(3);
});

test("unknown write or changed unread state never triggers a blind retry", async () => {
  for (const mode of ["lost", "read", "unread"]) {
    const { gmail, run, inbox } = fixture();
    gmail.modify.mockImplementationOnce(async () => {
      if (mode === "read") gmail.read.mockRejectedValueOnce(Error("offline"));
      inbox.set("a1", [
        "STARRED",
        "Label_8",
        "Label_9",
        ...(mode === "unread" ? [] : ["UNREAD"]),
      ]);
      throw Error("private response");
    });
    const result = await run();
    expect(result.uncertain).toBe(mode === "lost" ? 0 : 1);
    expect(gmail.modify).toHaveBeenCalledTimes(1);
  }
  const { gmail, run } = fixture();
  gmail.modify.mockRejectedValue(Error("offline"));
  expect((await run()).uncertain).toBe(1);
  expect(gmail.modify).toHaveBeenCalledTimes(2);
});

test("rejects unsafe labels, conflicting bindings, unexpected messages and spam", async () => {
  const { gmail, run, label, bindings, inbox } = fixture();
  bindings.set("other", "a1");
  await expect(run()).rejects.toThrow(/binding/);
  bindings.delete("other");
  label.id = "UNREAD";
  await expect(run()).rejects.toThrow(/label/);
  label.id = "Label_9";
  gmail.read.mockResolvedValueOnce({ id: "a2", label_ids: ["INBOX"] });
  expect((await run()).uncertain).toBe(1);
  inbox.set("a1", ["TRASH"]);
  expect((await run()).uncertain).toBe(1);
  expect(gmail.modify).not.toHaveBeenCalled();
});
