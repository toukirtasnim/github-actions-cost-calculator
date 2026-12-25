# Changelog

## v1.0.0 — 2026-12-19

- First release.
- Paste one or more workflow YAML files (separated by `---`) and get
  the monthly GitHub Actions bill: jobs, `runs-on` labels, matrix
  expansion (including `runs-on: ${{ matrix.os }}`) and cron
  schedules parsed locally in the browser.
- Rates verified 2026-12-19 against the official GitHub Docs runner
  pricing and Actions billing pages. Included compute modelled as the
  dollar amount GitHub now uses ($12 Free, $18 Pro/Team, $300
  Enterprise Cloud).
- Per-job rounding-up waste, billable minutes and cost by OS,
  quantified savings levers, public-repo and self-hosted handling,
  and a manual larger-runner estimate.
- Anchors, expressions, dynamic matrices, reusable workflows and
  unknown labels are flagged, never silently counted.
- Hardened in QA before release: pasted YAML is HTML-escaped before
  rendering, cron day-of-week `7` is Sunday (including `5-7` ranges),
  only whitelisted runner labels are priced, billable/waste minute
  totals exclude free rows, the larger-runner table is complete
  (Linux Advanced/arm64 and Windows arm64 included), and selecting a
  larger runner on Free/Pro warns it needs Team/Enterprise Cloud.
- Shareable URL state for numeric inputs, copy-summary, three
  one-click examples, and a staleness warning when verified rates
  age past 60 days.
- Zero dependencies; works from `file://`, GitHub Pages, or any
  static host. Node test suite (`node --test`, 20 tests).
