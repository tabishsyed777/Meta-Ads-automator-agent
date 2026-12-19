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

## Read the daily brief

Start with the **mode and kill-switch status** at the bottom of the brief. In a mock run, even a successful execution refers to a simulated action.

| Section | What to look for |
| --- | --- |
| Account performance | Spend, revenue, purchases, cost per acquisition (CPA), and return on ad spend (ROAS). For example, ₹1,000 spent on four purchases gives a CPA of ₹250. ₹3,000 in attributed revenue on that spend gives a ROAS of 3×. |
| Fatigue and anomalies | The affected entity, metric, and change in performance. A rise in frequency alongside a fall in click-through rate is a reason to inspect the creative. Missing conversion data also warrants a tracking check. |
| Budget pacing | Counts of under- and over-pacing entities and projected monthly spend. The projection estimates where current spending could lead. Actual charges come from the ad account. |
| Skeptic review and pending approvals | The skeptic classifies proposals. A pending queue entry still needs a decision. Read its target, requested change, reason, and supporting metrics together. |
| Executions | Counts of succeeded, failed, and skipped actions for this run. An empty execution section or a zero count is expected when there are no eligible approvals. |

### Trace a proposal in SQLite

Each proposal has an approval ID. If a brief raises a question about a budget change, inspect the row for its exact payload and execution error. With the optional SQLite CLI installed, run these read-only queries from the repository root after your first review. Substitute your configured path if you changed `DB_PATH`.

```sh
sqlite3 -readonly -header -column ./data/automator.db \
  "SELECT id, action_type, entity_id, risk_level, status FROM approval_queue ORDER BY id DESC LIMIT 10;"

sqlite3 -readonly -header -column ./data/automator.db \
  "SELECT id, payload, reason, execution_error FROM approval_queue WHERE id = 1;"
```

Replace `1` with the ID you want to inspect. The application exposes `decideApproval` for integrations that supply an approval ID, a decision, and the identity of the reviewer. This release has no interactive approval CLI or authenticated email-reply handler. An `EXECUTING` row after an interrupted run deserves reconciliation with Meta before anyone retries a write. [Approval implementation](src/safety/approval.ts)

## Tune the example account

These values come from the supplied template. They describe separate checks and use different units.

| Variable | Default | Meaning |
| --- | --- | --- |
| `TARGET_CPA_PAISE` | `50000` | Target acquisition cost of ₹500 per purchase |
| `MAX_DAILY_BUDGET_CHANGE_PCT` | `20` | Maximum percentage change used by the budget guard |
| `MIN_SPEND_PAISE` | `100000` | Minimum spend of ₹1,000 for the minimum-data check |
| `MIN_CONVERSIONS` | `2` | Minimum recorded conversions for that check |
| `MIN_DAYS` | `3` | Minimum distinct days with metric rows |
| `DB_PATH` | `./data/automator.db` | SQLite file holding account history, proposals, and execution records |

Use a separate database path for each account and for seeded demonstrations. Run the seed command only against the demonstration database. Restart the process after editing its environment configuration.

## Verify behavior locally

Run `npm test` for the full suite. To investigate one aspect of the workflow, pass its test file to the same command.

```sh
npm test -- tests/unit/spend_caps.test.ts
npm test -- tests/scenarios/pixel_failure.test.ts
npm test -- tests/unit/reviewer_boundary.test.ts
```

The first file exercises the local spend-cap calculations. The second uses synthetic metrics to check how the agents respond to missing reporting and lost conversions. The third substitutes a fake Meta SDK and inspects the token argument, paused-create parameters, and number of create submissions after a read-back timeout. A sandbox integration run is still needed to validate account permissions and Meta's acceptance of the actual payloads.

## Troubleshooting the first run

| Symptom | What to check |
| --- | --- |
| Node cannot find `dist/orchestrator.js` | Run `npm ci` and `npm run build` from the directory containing `package.json`. Start the program after the build succeeds. |
| The brief has little or no performance history | Confirm the seed and review commands point to the same `DB_PATH`. Older demo metrics can fall outside the analysis window. For a fresh demonstration, choose a new database path and repeat initialization and seeding. |
| The terminal stays open after the first brief | `npm start` launches the scheduler. Use `npm start -- --once` for a single run. |
| A scheduled review appears at an unexpected hour | Check `META_ACCOUNT_TIMEZONE`. The scheduler also runs once immediately at startup. |
| An approval appears but no change occurs | Check the operation mode, queue status, and switch state. Read the row's `execution_error` for the specific reason a write failed. |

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

---

## Architecture & Repository Map

```mermaid
flowchart TD
    root["Meta-Ads-automator-agent"]
    root --> n0["src/ (33 files): Core source"]
    root --> n1["tests/ (17 files): Automated tests"]
    root --> n2["scripts/ (2 files): Helper scripts"]
    root --> n3[".env.example: Project file"]
    root --> n4["package.json: Node.js manifest & scripts"]
    root --> n5["tsconfig.json: TypeScript config"]
```
