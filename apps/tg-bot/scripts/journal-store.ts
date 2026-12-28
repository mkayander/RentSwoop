import type { Entry, JournalStore } from "./rental-journal.ts";
function requireValid(value: unknown) {
  if (!value) throw Error("Invalid journal operation");
}

export function journalStore(db: D1Database, workspace: string): JournalStore {
  requireValid(
    typeof workspace === "string" && /^[\w-]{1,64}$/.test(workspace),
  );
  return {
    async read() {
      const rows: Entry[] = [];
      let last = "";
      do {
        const page = await db
          .prepare(
            "SELECT event AS Event, kind AS Kind, subject AS Subject, observed AS Observed, basis AS Basis, detail AS Detail FROM rental_journal WHERE workspace=? AND event>? ORDER BY event LIMIT 100",
          )
          .bind(workspace, last)
          .all<Entry>();
        requireValid(page.success && Array.isArray(page.results));
        rows.push(...page.results);
        if (page.results.length < 100) return { complete: true, rows };
        last = rows.at(-1)!.Event;
      } while (rows.length < 50000);
      return { complete: false, rows: [] };
    },
    async append(rows) {
      for (let i = 0; i < rows.length; i += 40) {
        const results = await db.batch(
          rows
            .slice(i, i + 40)
            .map((r) =>
              db
                .prepare(
                  "INSERT INTO rental_journal (workspace,event,kind,subject,observed,basis,detail) VALUES (?,?,?,?,?,?,?) ON CONFLICT(workspace,event) DO NOTHING",
                )
                .bind(
                  workspace,
                  r.Event,
                  r.Kind,
                  r.Subject,
                  r.Observed,
                  r.Basis,
                  r.Detail,
                ),
            ),
        );
        requireValid(results.every((r) => r.success));
      }
    },
  };
}
