# Rental assistant

Install [the skill](../../skills/rentswoop/SKILL.md) into your user skills folder. For example, from the checkout in Linux with the same home as Codex, run the following once.

```bash
mkdir -p ~/.codex/skills
cp -R skills/rentswoop ~/.codex/skills/
pnpm assistant compare
```

Open a new Codex chat and try “$rentswoop compare the best three this week” or “Which apartments would a higher budget unlock?” Use the host skills folder if Codex runs outside WSL. Set RENTSWOOP_HOME in Bash for nonstandard checkout locations. This is a Codex skill. Telegram supports the buttons and commands below. A remote Dot task uses its own instructions and the shared Notion records.

## Private profile

The CLI reads the existing ignored Worker target in apps/tg-bot/wrangler.live.json and uses its SEARCH_POLICY, rating key and data source. Keep deployed variables aligned with this target. It uses the encrypted Notion cache or RENTSWOOP_NOTION. Keep the optional local brief in ~/.config/rentswoop/brief.md for search geography, contract requirements and personal context. Mirror those instructions in the remote reviewer when preferences change. The Worker cannot read local files or infer contract restrictions from text.

## Read-only commands

```bash
pnpm assistant status --live
pnpm assistant search --query Riverside
pnpm assistant analyze demo:0
pnpm assistant verify
pnpm assistant score --limit 10
pnpm assistant compare demo:0 demo:2
pnpm assistant pick --budget 2000
pnpm assistant recommend
```

Without --live every example runs offline. Live output defaults to counts. Use --details only in private for structured evidence, never in CI or shared logs. --limit accepts 1–50. --query matches title substrings. IDs must be unique and present. An explicit comparison includes excluded homes. Verify previews unresolved records, including expired ones. The skill investigates evidence through connected tools. No CLI operation sends messages, writes to Notion or queues a job.

## Ranking v1

The same library powers /pick (five), /compare (three) and /recommend (one) from the owner's Telegram dashboard. Each action refreshes results. Verify on a pick queues that specific lead using the existing identity checks. No database migration or new secrets are required.

Rank active listings first seen within seven days independently of alert delivery and setup time. Reject invalid or ambiguous IDs, future or stale dates, unsafe URLs, unsupported states, invalid costs, known budget or commute violations, garage conflicts, fewer than two known bedrooms and explicit pet bans when pets are required. Missing evidence reduces confidence. A missing fee or parking charge leaves a price floor.

| Factor         | Maximum | Basis                                                                                               |
| -------------- | ------: | --------------------------------------------------------------------------------------------------- |
| Monthly cost   |      25 | Full credit up to half the budget, half at the ceiling. Partial costs receive 70% of those points.  |
| Office         |      20 | Faster known mode, half credit at the limit                                                         |
| Space          |      20 | Up to ten each for three bedrooms and 80 usable square metres                                       |
| Transit access |      15 | Share of enabled destinations reachable by public transport within the limit. A proxy for location. |
| Beach          |      10 | Same curve as office                                                                                |
| Parking        |      10 | Included or free, half for a known extra cost                                                       |

Normalize over enabled factors. A rating adjusts fit by two points per star relative to three. One or two stars remove a home from picks. With at least two liked and two disliked eligible active examples, including older ones, similarity to the two groups adjusts fit by at most four more points. No external model or persistent training state is involved. Scores stay within 0–100. Ties favor fewer gaps, newer homes and then ID.

Only a Verified row with no tracked gaps and at least 75 points enters the contact tier. This tier comes first. Blocked sources or three gaps imply low confidence. Other incomplete cases are medium. Confidence reflects record completeness. Always check actual availability and recent reviews. Stored Score, Rating, alerts and listing fields are unchanged.
