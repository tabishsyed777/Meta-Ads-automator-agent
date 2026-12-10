# Meta Ads Automator

Run a daily review of a Meta ad account from the terminal. The automator reads performance data, checks for changes in CPA, spend, conversions, and creative fatigue, and queues proposed actions for review. It ships with a synthetic skincare account so you can follow the entire workflow without Meta credentials.

**Verification status** — The TypeScript build and all 87 tests passed on the packaged source. Two consecutive one-shot runs against the same seeded SQLite database produced daily briefs and recorded completion. Meta sandbox and live-account behavior remain unverified.

## Run your first review

Use Node.js 20 or newer and npm. From a terminal:

```sh
git clone https://github.com/tabishsyed777/Meta-Ads-automator-agent.git
cd Meta-Ads-automator-agent
npm ci
cp .env.example .env
npm run build
npm run init-db
npm run seed-mock
npm start -- --once
```

Leave `OPERATION_MODE=MOCK` and the placeholder credentials in place. The seed script populates the local database with campaigns, ad sets, ads, and performance history. The one-shot command prints a daily brief and exits. Run it again to review the same account with its approval queue and run history intact.

## How a recommendation becomes an action

1. **Observe.** Mock mode reads seeded SQLite data. Connected modes use the Meta Marketing API through the Node Business SDK.
2. **Analyze.** The analyst examines performance changes. The strategy, creative, and budget agents propose actions using rules implemented in TypeScript. No model API key is required.
3. **Review.** Compliance checks creative content. The skeptic examines the proposals, and the orchestrator records recommendations in the approval queue.
4. **Execute and report.** The executor processes eligible approved rows and records outcomes. The brief summarizes activity and pending approvals. Console output works locally, Slack requires a configured webhook, and email delivery is a placeholder.

## Commands

| Command | Purpose |
| --- | --- |
| `npm test` | Run unit, integration, scenario, and adversarial tests with an isolated test database |
| `npm run build` | Type-check, compile to JavaScript, and copy the SQLite schema into the build |
| `npm start -- --once` | Run one review immediately |
| `npm start` | Run immediately, then daily at 09:00 in the configured account timezone |

## Configuration and spend controls

The supplied configuration uses INR. Budget and cap variables use integer **paise**. For example, `250000` means **₹2,500**. The default daily cap is ₹2,500 and the monthly cap is ₹75,000. Set `META_ACCOUNT_TIMEZONE` to the account timezone. Keep credentials and webhook URLs in your local `.env`. [Configuration template](.env.example)

| Mode | Behavior |
| --- | --- |
| `MOCK` | Skip Meta synchronization and simulate supported executor actions locally |
| `READ_ONLY` | Synchronize account data and produce recommendations while skipping executor writes |
| `APPROVAL` | Enable the connected executor for approved actions |
| `AUTONOMOUS` | Enable the connected executor and make low-risk auto-approval logic eligible |

New campaign, ad-set, and ad create requests specify `PAUSED`. The executor checks human approval for live activation and budget changes. Creating a file named `KILL_SWITCH` in the working directory blocks subsequent guarded operations. Existing active ads can continue delivering. Meta account spending controls and the remote delivery state should be checked separately before enabling writes.

## Where to look

| Path | Contents |
| --- | --- |
| [src/orchestrator.ts](src/orchestrator.ts) | CLI entry point and scheduler |
| [src/agents](src/agents) | Analysis, recommendations, compliance, and execution |
| [src/safety](src/safety) | Approval queue, caps, idempotency, and kill switch |
| [src/meta](src/meta) | SDK calls and synchronization |
| [src/db/schema.sql](src/db/schema.sql) | Metrics, approvals, decision logs, and run history |
| [tests](tests) | Test suites, including fake-SDK regressions for paused creation and duplicate submissions |

Released under the [MIT License](LICENSE).
