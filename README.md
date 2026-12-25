# GitHub Actions Cost Calculator

Paste your actual `.github/workflows/*.yml` and get the monthly bill — matrix expansion, cron schedules, runner labels and per-job rounding-up waste worked out for you.
Free, zero-install, no sign-up, and your YAML never leaves your browser.

![GitHub Actions Cost Calculator — worked example net $214.80/month, macOS $173.60 of the $226.80 gross](assets/hero.svg)

## Use it

- **In your browser:** [toukirtasnim.github.io/github-actions-cost-calculator](https://toukirtasnim.github.io/github-actions-cost-calculator/) — no install, works on mobile.
- **Locally, right now:** clone or download this repo and open `index.html` in any browser. It works from `file://` — there is no build step, no server, and no network call.

```bash
git clone https://github.com/toukirtasnim/github-actions-cost-calculator.git
cd github-actions-cost-calculator
# open index.html in your browser, or run the tests (Node 18+):
node --test
```

## Worked example

The built-in **CI matrix** example: a `test` job on `ubuntu-latest` / `windows-latest` / `macos-latest` × Node 20/22, plus a Linux `lint` job, triggered on push and pull request.
Defaults: **6.5 average minutes per job, 100 push + 100 PR runs/month, GitHub Free plan, private repo**.
GitHub rounds every job up to the nearest minute, so 6.5 minutes bills as 7. These are the exact figures the calculator produces:

| Job | Runner | Jobs/run | Runs/mo | Billable min | Rate | Gross cost |
|---|---|---:|---:|---:|---:|---:|
| test | ubuntu-latest | 2 | 200 | 2,800 | $0.006/min | $16.80 |
| test | windows-latest | 2 | 200 | 2,800 | $0.010/min | $28.00 |
| test | macos-latest | 2 | 200 | 2,800 | $0.062/min | $173.60 |
| lint | ubuntu-latest | 1 | 200 | 1,400 | $0.006/min | $8.40 |

- **Gross: $226.80/month** on 9,800 billable minutes (Linux 4,200 · Windows 2,800 · macOS 2,800).
- **Included compute offset: −$12.00** (GitHub Free). **Net: $214.80/month.**
- **Rounding-up waste: 700 minutes ($16.20/month)** — 1,400 job instances × the 0.5 minute each one rounds up.
- **Biggest lever:** moving the macOS job to Linux would save about **$156.80/month** gross, where the work allows it.

A macOS minute costs 10.33× a Linux minute and a Windows minute 1.67× — that ratio, multiplied by your matrix, is usually the whole story of an Actions bill.

## Features

- **Paste real YAML** — one workflow, or several separated by a line containing only `---`. Jobs, `runs-on` labels, `strategy.matrix` dimensions (including `runs-on: ${{ matrix.os }}`) and `on.schedule` cron expressions are parsed in your browser.
- **Cron → runs/month** — exact count over a 30-day month in UTC, including weekday ranges and step expressions (`*/15 * * * *` = 2,880 runs/month).
- **Your numbers** — average minutes per job with optional per-OS overrides, push / PR / other runs per month, plan, and a public-repository toggle (standard runners are free there).
- **Included compute done right** — it is a dollar amount ($12 Free, $18 Pro/Team, $300 Enterprise Cloud), not minutes; every runner draws it down at its own rate.
- **Rounding-up waste callout** — GitHub rounds each job up to the nearest whole minute; the tool shows how many billable minutes that costs you.
- **Quantified savings levers** — macOS/Windows → Linux, `ubuntu-slim` for short jobs, dropping a matrix value, halving cron frequency, merging tiny jobs.
- **Honest flags, never silent miscounts** — dynamic matrices are counted as 1, unknown/custom labels and reusable workflows are excluded from cost, and matrix `include`/`exclude` and anchored values are counted as written — each with the flag shown on screen.
- **Larger-runner estimate** — larger runners use custom labels YAML cannot identify, so a manual minutes × rate estimate covers them (billed even in public repos).
- **Shareable links + copy summary** — numeric inputs live in the URL; your YAML does not.
- **Staleness guard** — if the verified rates age past 60 days, the tool warns you to confirm before budgeting.
- **Private by design** — no trackers, no CDN, no fonts, no analytics. Three small files run it: `index.html`, `app.js` and `pricing.js`.

## Rates used

USD per minute, verified **2026-12-19** against the official GitHub Docs:

- Actions runner pricing — <https://docs.github.com/en/billing/reference/actions-runner-pricing>
- GitHub Actions billing — <https://docs.github.com/en/billing/concepts/product-billing/github-actions>

| Runner | Label | Per minute | vs Linux |
|---|---|---:|---:|
| Linux 1-core x64 | `ubuntu-slim` | $0.002 | 0.33× |
| Linux 2-core x64 | `ubuntu-latest` | $0.006 | 1.00× |
| Linux 2-core arm64 | `ubuntu-24.04-arm` | $0.005 | 0.83× |
| Windows 2-core x64 | `windows-latest` | $0.010 | 1.67× |
| Windows 2-core arm64 | `windows-11-arm` | $0.010 | 1.67× |
| macOS 3/4-core | `macos-latest` | $0.062 | 10.33× |

| Plan | Included compute / month |
|---|---:|
| GitHub Free | $12 |
| GitHub Pro | $18 |
| GitHub Team | $18 |
| GitHub Enterprise Cloud | $300 |

Larger-runner rates (Linux Advanced 2-core and 4–96-core x64, Linux 2–64-core arm64, Windows 4–96-core x64, Windows 2–64-core arm64, macOS 12-core $0.077, macOS 5-core M2 Pro $0.102, GPU runners) are in [`pricing.js`](pricing.js) and the manual estimate dropdown, from the same verified page.
Standard runners are free in public repositories; self-hosted runners are free; larger runners are billed even in public repositories and require GitHub Team or Enterprise Cloud.

## How the math works

```text
runs/month per workflow = push runs + PR runs + other runs
                        + cron runs (counted over a 30-day month, UTC)
job instances/month     = runs/month × matrix expansion for that job
billable minutes        = instances × ceil(average minutes per job)
gross cost              = billable minutes × per-minute rate for the runner
net cost                = gross − min(eligible gross, plan included compute)
rounding waste          = billable minutes − instances × average minutes
```

Billable-minute and rounding-waste totals count only rows that can actually bill — public-repo standard runners, self-hosted runners and unknown labels contribute $0 and are excluded from those totals.

## FAQ

**Rates change. Can I trust these?**
Every rate was checked against GitHub's official docs on the verified date above and in the tool's footer. GitHub changes prices without notice, so confirm on the official page before committing a budget. Found a change? Open an issue with the official link — see [CONTRIBUTING.md](CONTRIBUTING.md).

**Why is included compute in dollars, not minutes?**
That is how GitHub now expresses it: your plan includes a monthly dollar amount of compute, and each runner draws it down at its own per-minute rate. $12 buys 2,000 Linux minutes, 1,200 Windows minutes, or about 194 macOS minutes.

One caveat: the included amount is a shared pool — cloud sandbox and Copilot code review usage also draw from it. If you use those, less of the pool remains to offset Actions, so your actual offset may be smaller (and your net bill higher) than this calculator shows.

**My repo is public. Is it really $0?**
For standard GitHub-hosted runners, yes — they are free in public repositories and do not draw included compute. Larger runners are the exception: they bill even in public repos. Tick the public toggle and the tool applies exactly that.

**What about self-hosted runners?**
Free on GitHub's bill, and excluded here (your own machine costs are yours to count). A `runs-on` list containing `self-hosted` is treated as self-hosted.

**What does this tool NOT do?**
It does not resolve YAML anchors/aliases, `${{ }}` expressions (beyond a plain `matrix.<dimension>` in `runs-on`), dynamic matrices built from job outputs, reusable workflows, or matrix `include`/`exclude` adjustments — each is flagged on screen instead of guessed: dynamic matrices are counted as 1, unknown labels and reusable workflows are excluded from cost, and `include`/`exclude` and anchored values are counted as written with the flag shown. Paste a reusable workflow as its own `---` section to count it.

It does not model artifact/cache storage billing, custom-image storage, Copilot code review compute, failed-job re-runs, or queue time (only job run time bills). Average minutes per job is your input — check a recent run's job durations for a realistic figure.

**Why a 30-day month?**
A fixed, stated convention so monthly figures are comparable. Cron counts are exact for 30 consecutive days starting 2026-01-01 (UTC); a specific calendar month may differ by a run or two.

## Troubleshooting

- **No jobs found:** check the YAML has a top-level `jobs:` section and each job has `runs-on:`. Separate multiple files with a line containing only `---`.
- **A job is missing from the cost:** read the yellow flags — unknown labels, reusable workflows and expression `runs-on` values are excluded on purpose, with the reason shown.
- **A value got changed back:** out-of-range inputs are clamped and a flag explains what happened. The table never shows `NaN`.
- **Copy buttons do nothing:** some browsers block clipboard access on `file://`. Use the GitHub Pages version for shareable links.
- **Tests fail after a rate edit:** update the spot-check expectations in `tests/calculator.test.js` to the new verified rates.

## Updating rates

Edit [`pricing.js`](pricing.js) — it is the single source of truth for the UI and the tests — then update the copies that cannot read it: the rate tables and worked example above, the verified date and larger-runner dropdown in `index.html`, and the spot-check expectations in the tests. Update `verifiedDate`, run `node --test`, and cite the official GitHub Docs page in your pull request.

## More tools like this

- [claude-skill-doctor](https://github.com/toukirtasnim/claude-skill-doctor) — diagnose why a Claude skill is not triggering.
- [claude-mcp-failed-to-connect](https://github.com/toukirtasnim/claude-mcp-failed-to-connect) — fix "MCP failed to connect" errors step by step.
- [meeting-actions](https://github.com/toukirtasnim/meeting-actions) — turn meeting notes into owned, dated action items.
- [raid-log-template](https://github.com/toukirtasnim/raid-log-template) — a RAID log template that stays usable after week one.

## License

[MIT](LICENSE) © Toukir Tasnim Chowdhury
