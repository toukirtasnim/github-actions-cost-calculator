"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const PRICING = require("../pricing.js");
const app = require("../app.js");

const near = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < eps, `${actual} !~= ${expected}`);
const calc = (yaml, inputs) =>
  app.calculate(app.parseWorkflows(yaml), { ...app.DEFAULTS, ...(inputs || {}) });

/* ---------- verified rates ---------- */

test("rates match the verified 2026-12-19 GitHub Docs figures", () => {
  assert.equal(PRICING.verifiedDate, "2026-12-19");
  const rate = (id) => PRICING.standardRunners.find((r) => r.id === id).ratePerMinute;
  assert.equal(rate("linux-slim"), 0.002);
  assert.equal(rate("linux"), 0.006);
  assert.equal(rate("linux-arm"), 0.005);
  assert.equal(rate("windows"), 0.01);
  assert.equal(rate("windows-arm"), 0.01);
  assert.equal(rate("macos"), 0.062);
  const included = (id) => PRICING.plans.find((p) => p.id === id).includedUsd;
  assert.equal(included("free"), 12);
  assert.equal(included("pro"), 18);
  assert.equal(included("team"), 18);
  assert.equal(included("enterprise"), 300);
  // Larger runners: complete table from the same verified page.
  assert.equal(PRICING.largerRunners.length, 29);
  const larger = (id) => PRICING.largerRunners.find((r) => r.id === id).ratePerMinute;
  assert.equal(larger("linux-advanced-2"), 0.006);
  assert.equal(larger("linux-2-arm"), 0.005);
  assert.equal(larger("windows-2-arm"), 0.008);
  assert.equal(larger("windows-4-arm"), 0.014);
  assert.equal(larger("windows-8-arm"), 0.026);
  assert.equal(larger("windows-16-arm"), 0.05);
  assert.equal(larger("windows-32-arm"), 0.098);
  assert.equal(larger("windows-64-arm"), 0.194);
});

/* ---------- label classification ---------- */

test("classifyLabel: standard, versioned, arm, self-hosted, unknown", () => {
  assert.equal(app.classifyLabel("ubuntu-latest").runner.id, "linux");
  assert.equal(app.classifyLabel("ubuntu-22.04").runner.id, "linux");
  assert.equal(app.classifyLabel("ubuntu-24.04-arm").runner.id, "linux-arm");
  assert.equal(app.classifyLabel("ubuntu-slim").runner.id, "linux-slim");
  assert.equal(app.classifyLabel("windows-2022").runner.id, "windows");
  assert.equal(app.classifyLabel("windows-11-arm").runner.id, "windows-arm");
  assert.equal(app.classifyLabel("macos-14").runner.id, "macos");
  assert.equal(app.classifyLabel("macos-15-intel").runner.id, "macos");
  assert.equal(app.classifyLabel("self-hosted").kind, "self-hosted");
  assert.equal(app.classifyLabel("my-big-runner").kind, "unknown");
  assert.equal(app.classifyLabel("").kind, "unknown");
  // Whitelist: every known versioned label resolves...
  assert.equal(app.classifyLabel("ubuntu-24.04").runner.id, "linux");
  assert.equal(app.classifyLabel("ubuntu-22.04-arm").runner.id, "linux-arm");
  assert.equal(app.classifyLabel("windows-latest").runner.id, "windows");
  assert.equal(app.classifyLabel("windows-2025").runner.id, "windows");
  assert.equal(app.classifyLabel("macos-latest").runner.id, "macos");
  assert.equal(app.classifyLabel("macos-13").runner.id, "macos");
  assert.equal(app.classifyLabel("macos-15").runner.id, "macos");
  // ...and unknown versioned labels (retired or not yet existing)
  // are flagged unknown, never priced by pattern.
  for (const label of [
    "ubuntu-20.04", "ubuntu-26.04", "ubuntu-20.04-arm",
    "windows-2019", "windows-2028", "macos-12", "macos-26", "macos-15-arm",
  ]) {
    assert.equal(app.classifyLabel(label).kind, "unknown", label);
  }
});

/* ---------- cron ---------- */

test("cron runs per 30-day month", () => {
  assert.equal(app.cronRunsPerMonth("0 2 * * *"), 30); // daily
  assert.equal(app.cronRunsPerMonth("0 * * * *"), 720); // hourly
  assert.equal(app.cronRunsPerMonth("*/15 * * * *"), 2880); // every 15 min
  assert.equal(app.cronRunsPerMonth("0 9 * * 1-5"), 22); // weekdays in Jan 1-30 2026
  assert.equal(app.cronRunsPerMonth("0 0 1 * *"), 1); // monthly
  assert.equal(app.cronRunsPerMonth("30 4 1,15 * *"), 2);
  assert.equal(app.cronRunsPerMonth("0 9 * * MON"), 4); // Mondays: 5,12,19,26 Jan 2026
  assert.equal(app.cronRunsPerMonth("not a cron"), null);
  assert.equal(app.cronRunsPerMonth("61 * * * *"), null);
  assert.equal(app.cronRunsPerMonth("* * * *"), null);
});

test("cron day-of-week 7 is Sunday, as a value and as a range bound", () => {
  // Sundays in Jan 1-30 2026: 4, 11, 18, 25.
  assert.equal(app.cronRunsPerMonth("0 0 * * 7"), 4);
  assert.equal(app.cronRunsPerMonth("0 0 * * 7"), app.cronRunsPerMonth("0 0 * * 0"));
  // Fri (2,9,16,23,30) + Sat (3,10,17,24) + Sun (4,11,18,25) = 13.
  assert.equal(app.cronRunsPerMonth("0 9 * * 5-7"), 13);
  assert.equal(app.cronRunsPerMonth("0 9 * * 0-7"), 30); // whole week
  assert.equal(app.cronRunsPerMonth("0 9 * * 8"), null);
});

/* ---------- parser ---------- */

test("parser: matrix expansion with runs-on matrix.os", () => {
  const [wf] = app.parseWorkflows(app.EXAMPLES.matrix.yaml);
  assert.deepEqual([...wf.triggers].sort(), ["pull_request", "push"]);
  const testJob = wf.jobs.find((j) => j.id === "test");
  assert.equal(testJob.matrixCount, 6); // 3 OS x 2 node
  const r = calc(app.EXAMPLES.matrix.yaml);
  const osRows = r.rows.filter((x) => x.jobId === "test");
  assert.equal(osRows.length, 3);
  assert.ok(osRows.every((x) => x.jobsPerRun === 2)); // node dimension remains
});

test("parser: block matrix lists and block runs-on", () => {
  const yaml = `
on: push
jobs:
  build:
    runs-on:
      - self-hosted
      - linux
    strategy:
      matrix:
        version:
          - 1
          - 2
          - 3
    steps:
      - run: echo hi
`;
  const [wf] = app.parseWorkflows(yaml);
  assert.equal(wf.jobs[0].matrixCount, 3);
  const r = calc(yaml);
  assert.equal(r.rows[0].kind, "self-hosted");
  assert.equal(r.gross, 0);
});

test("parser: inline on list, quoted on, multiple workflows via ---", () => {
  const text = `name: A
"on": [push, workflow_dispatch]
jobs:
  a:
    runs-on: ubuntu-latest
---
name: B
on:
  schedule:
    - cron: '0 0 * * 0'
jobs:
  b:
    runs-on: windows-latest
`;
  const wfs = app.parseWorkflows(text);
  assert.equal(wfs.length, 2);
  assert.ok(wfs[0].triggers.has("push"));
  assert.deepEqual(wfs[1].crons, ["0 0 * * 0"]);
});

test("parser: empty and invalid YAML produce no priced jobs, with warnings", () => {
  assert.deepEqual(app.parseWorkflows(""), []);
  const r = calc("this is not: [valid workflow");
  assert.equal(r.rows.length, 0);
  assert.equal(r.net, 0);
  assert.ok(r.warnings.length > 0);
});

test("parser: dynamic matrix, unknown label, reusable workflow are flagged", () => {
  const r = calc(app.EXAMPLES.edge.yaml);
  const text = r.warnings.join("\n");
  assert.match(text, /dynamic/);
  assert.match(text, /reusable workflow/);
  assert.match(text, /not a known standard label/);
  // Only the dynamic job on ubuntu is priced: 100 push runs x 7 billable min x $0.006
  near(r.gross, 100 * 7 * 0.006);
  // Self-hosted and unknown-label rows are free: excluded from the
  // billable/waste minute totals, not just from cost.
  assert.equal(r.billableMinutes, 100 * 7);
  assert.equal(r.wasteMinutes, 100 * 0.5);
  assert.equal(r.byOs.linux.billableMinutes, 100 * 7);
});

/* ---------- cost math: worked example (README figures) ---------- */

test("worked example: CI matrix defaults = $226.80 gross, $214.80 net on Free", () => {
  // Defaults: 6.5 avg min/job -> 7 billable; 100 push + 100 PR = 200 runs.
  // test: 2 jobs/run/OS x 200 x 7 = 2,800 min per OS.
  //   Linux 2,800x.006=16.80  Windows 2,800x.010=28.00  macOS 2,800x.062=173.60
  // lint: 1 x 200 x 7 = 1,400 Linux min = 8.40. Gross 226.80, Free offset 12.
  const r = calc(app.EXAMPLES.matrix.yaml);
  near(r.gross, 226.8);
  near(r.includedOffset, 12);
  near(r.net, 214.8);
  assert.equal(r.billableMinutes, 9800);
  assert.equal(r.byOs.linux.billableMinutes, 4200);
  assert.equal(r.byOs.windows.billableMinutes, 2800);
  assert.equal(r.byOs.macos.billableMinutes, 2800);
  near(r.byOs.macos.cost, 173.6);
  // Rounding waste: 1,400 job instances x 0.5 min = 700 min.
  assert.equal(r.wasteMinutes, 700);
  near(r.wasteCost, 0.5 * 200 * 2 * (0.006 + 0.01 + 0.062) + 0.5 * 200 * 0.006); // 16.20
  const macLever = r.levers.find((l) => l.id === "macos-to-linux");
  near(macLever.savingPerMonth, 173.6 - 2800 * 0.006); // 156.80
});

test("nightly example: cron counted, macOS dominates", () => {
  // 30 cron runs + 0 manual; 7 billable min: Linux 210x.006=1.26, macOS 210x.062=13.02
  const r = calc(app.EXAMPLES.nightly.yaml);
  near(r.gross, 14.28);
  near(r.net, 2.28); // after $12 Free included
  assert.equal(r.rows[0].runsPerMonth, 30);
});

test("per-job rounding: 0.2-minute jobs bill a full minute each", () => {
  const yaml = "on: push\njobs:\n  tiny:\n    runs-on: ubuntu-latest\n";
  const r = calc(yaml, { avgMinutes: 0.2, pushRunsPerMonth: 1000 });
  assert.equal(r.billableMinutes, 1000);
  near(r.wasteMinutes, 800);
  near(r.gross, 1000 * 0.006);
});

test("included compute offsets in dollars across OS mix, never below $0 net", () => {
  const yaml = "on: push\njobs:\n  a:\n    runs-on: macos-latest\n";
  const small = calc(yaml, { avgMinutes: 10, pushRunsPerMonth: 10, plan: "free" });
  near(small.gross, 100 * 0.062); // 6.20 < 12 included
  near(small.net, 0);
  const ent = calc(app.EXAMPLES.matrix.yaml, { plan: "enterprise" });
  near(ent.includedOffset, 226.8); // gross under $300 included
  near(ent.net, 0);
});

test("public repo: standard runners $0; larger runner still billed", () => {
  const pub = calc(app.EXAMPLES.matrix.yaml, { publicRepo: true });
  near(pub.gross, 0);
  near(pub.net, 0);
  // Free standard rows do not inflate billable/waste minute totals.
  assert.equal(pub.billableMinutes, 0);
  assert.equal(pub.wasteMinutes, 0);
  assert.equal(pub.wasteCost, 0);
  assert.equal(pub.byOs.linux.billableMinutes, 0);
  assert.equal(pub.byOs.macos.billableMinutes, 0);
  const withLarger = calc(app.EXAMPLES.matrix.yaml, {
    publicRepo: true, largerRunnerId: "linux-8", largerMinutesPerMonth: 1000,
  });
  near(withLarger.gross, 1000 * 0.022); // 22.00
  assert.equal(withLarger.billableMinutes, 1000); // larger row only
  // Larger cost does not draw included compute on Free...
  near(withLarger.net, 22);
  // ...but does on Team ($18 included).
  const team = calc(app.EXAMPLES.matrix.yaml, {
    publicRepo: true, plan: "team", largerRunnerId: "linux-8", largerMinutesPerMonth: 1000,
  });
  near(team.includedOffset, 18);
  near(team.net, 4);
});

test("per-OS minute overrides beat the average", () => {
  const r = calc(app.EXAMPLES.matrix.yaml, { macosMinutes: 20 });
  const mac = r.rows.find((x) => x.os === "macos");
  assert.equal(mac.billableMinutes, 2 * 200 * 20);
  near(mac.cost, 8000 * 0.062);
});

test("rate ratios vs Linux are shown (Windows 1.67x, macOS 10.33x)", () => {
  const r = calc(app.EXAMPLES.matrix.yaml);
  near(r.rows.find((x) => x.os === "windows").rateVsLinux, 0.01 / 0.006);
  near(r.rows.find((x) => x.os === "macos").rateVsLinux, 0.062 / 0.006);
});

/* ---------- input safety ---------- */

test("validateInputs clamps absurd values and never yields NaN", () => {
  const { values, warnings } = app.validateInputs({
    avgMinutes: "banana", pushRunsPerMonth: -5, prRunsPerMonth: 1e12,
    plan: "gold", publicRepo: "yes", largerRunnerId: "nope",
  });
  assert.equal(values.avgMinutes, app.DEFAULTS.avgMinutes);
  assert.equal(values.pushRunsPerMonth, 0);
  assert.equal(values.prRunsPerMonth, 1000000);
  assert.equal(values.plan, "free");
  assert.equal(values.largerRunnerId, "");
  assert.ok(warnings.length >= 3);
  const r = calc(app.EXAMPLES.matrix.yaml, { avgMinutes: NaN, pushRunsPerMonth: undefined });
  assert.ok(Number.isFinite(r.net));
});

test("larger runner on Free/Pro warns it needs Team/Enterprise", () => {
  const opts = { largerRunnerId: "linux-8", largerMinutesPerMonth: 1000 };
  for (const plan of ["free", "pro"]) {
    const r = calc(app.EXAMPLES.matrix.yaml, { ...opts, plan });
    assert.match(r.warnings.join("\n"), /Larger runners require GitHub Team or Enterprise Cloud/);
  }
  for (const plan of ["team", "enterprise"]) {
    const r = calc(app.EXAMPLES.matrix.yaml, { ...opts, plan });
    assert.doesNotMatch(r.warnings.join("\n"), /Larger runners require/);
  }
  const none = calc(app.EXAMPLES.matrix.yaml, { plan: "free" });
  assert.doesNotMatch(none.warnings.join("\n"), /Larger runners require/);
});

/* ---------- XSS: pasted YAML renders as text, never markup ---------- */

test("esc + render helpers escape user-controlled strings", () => {
  const payload = '<img src=x onerror="alert(1)">';
  assert.equal(
    app.esc(payload),
    "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"
  );
  assert.equal(app.esc("a & b <c> 'd'"), "a &amp; b &lt;c&gt; &#39;d&#39;");
  assert.equal(app.esc(null), "");

  const row = app.jobRowHtml({
    workflow: payload, jobId: payload, label: payload,
    freeReason: payload, jobsPerRun: 1, runsPerMonth: 10,
    billableMinutes: 70, ratePerMinute: 0, rateVsLinux: 0, cost: 0,
  });
  assert.ok(!row.includes("<img"), row);
  assert.ok(row.includes("&lt;img"), row);

  const warnings = app.warningsHtml([`Job "${payload}" is unknown`]);
  assert.ok(!warnings.includes("<img"), warnings);
  assert.ok(warnings.includes("&lt;img"), warnings);

  const levers = app.leversHtml([{ text: `Drop "${payload}"`, savingPerMonth: 1 }]);
  assert.ok(!levers.includes("<img"), levers);
  assert.ok(levers.includes("&lt;img"), levers);

  // End to end: a payload workflow name survives parsing as data and
  // is escaped by the row renderer.
  const yaml = `name: ${payload}\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n`;
  const r = calc(yaml);
  assert.equal(r.rows[0].workflow, payload);
  assert.ok(!app.jobRowHtml(r.rows[0]).includes("<img"));
});

test("staleness guard fires after 60 days", () => {
  assert.equal(app.stalenessWarning(new Date("2026-12-20T00:00:00Z")), null);
  assert.match(app.stalenessWarning(new Date("2027-06-01T00:00:00Z")), /verified on 2026-12-19/);
});
