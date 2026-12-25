"use strict";
/*
 * pricing.js — single source of truth for GitHub Actions rates.
 *
 * Rates are USD per minute, verified 2026-12-19 against the official
 * GitHub Docs pages in SOURCES below. To update rates, edit this file
 * first — the UI and tests read from here — then update every copy
 * that cannot read it: the rate tables and worked example in
 * README.md, the footer rates, verified date and larger-runner
 * dropdown in index.html, and the spot-check expectations in
 * tests/calculator.test.js. Update verifiedDate and run `node --test`.
 *
 * Billing model (as documented on the verified date):
 * - GitHub rounds the minutes each job uses UP to the nearest whole
 *   minute. A 10-second job bills 1 minute.
 * - Included compute usage is a DOLLAR amount per month, not a fixed
 *   number of minutes. Runner cost draws it down at the rates below.
 *   The included amount is a shared pool: cloud sandbox and Copilot
 *   code review usage also draw from it, so the offset available to
 *   Actions may be less than the full amount.
 * - Standard GitHub-hosted runners are free in public repositories and
 *   do not draw included compute. Self-hosted runners are free.
 * - Larger runners are billed even in public repositories, are only
 *   available on GitHub Team / Enterprise Cloud, and their cost can
 *   draw from included compute on those plans.
 * - Artifact/cache storage billing is NOT modelled here.
 */
const PRICING = {
  verifiedDate: "2026-12-19",
  currency: "USD",
  unit: "per minute",
  sources: [
    {
      name: "GitHub Docs — Actions runner pricing",
      url: "https://docs.github.com/en/billing/reference/actions-runner-pricing",
    },
    {
      name: "GitHub Docs — GitHub Actions billing",
      url: "https://docs.github.com/en/billing/concepts/product-billing/github-actions",
    },
  ],
  // Included compute usage per month, in USD (not minutes).
  plans: [
    { id: "free", label: "GitHub Free", includedUsd: 12 },
    { id: "pro", label: "GitHub Pro", includedUsd: 18 },
    { id: "team", label: "GitHub Team", includedUsd: 18 },
    { id: "enterprise", label: "GitHub Enterprise Cloud", includedUsd: 300 },
  ],
  // Standard GitHub-hosted runners. `labels` is the whitelist of
  // runs-on labels this calculator maps to each rate — app.js matches
  // these exactly, so any other versioned label (retired or not yet
  // existing) is flagged unknown instead of priced by pattern.
  standardRunners: [
    { id: "linux-slim", os: "linux", label: "Linux 1-core x64 (ubuntu-slim)", ratePerMinute: 0.002, labels: ["ubuntu-slim"] },
    { id: "linux", os: "linux", label: "Linux 2-core x64 (ubuntu-latest)", ratePerMinute: 0.006, labels: ["ubuntu-latest", "ubuntu-24.04", "ubuntu-22.04"] },
    { id: "linux-arm", os: "linux", label: "Linux 2-core arm64 (ubuntu-24.04-arm)", ratePerMinute: 0.005, labels: ["ubuntu-24.04-arm", "ubuntu-22.04-arm"] },
    { id: "windows", os: "windows", label: "Windows 2-core x64 (windows-latest)", ratePerMinute: 0.01, labels: ["windows-latest", "windows-2025", "windows-2022"] },
    { id: "windows-arm", os: "windows", label: "Windows 2-core arm64 (windows-11-arm)", ratePerMinute: 0.01, labels: ["windows-11-arm"] },
    { id: "macos", os: "macos", label: "macOS 3/4-core (macos-latest)", ratePerMinute: 0.062, labels: ["macos-latest", "macos-15", "macos-14", "macos-13", "macos-15-intel", "macos-14-intel", "macos-13-intel"] },
  ],
  // Larger runners (Team / Enterprise Cloud only). Their runs-on labels
  // are custom names chosen by each organisation, so the YAML parser
  // cannot map a label to a size — these rates are listed for reference
  // and for the manual larger-runner estimate in the UI.
  largerRunners: [
    { id: "linux-advanced-2", os: "linux", label: "Linux Advanced 2-core (larger)", ratePerMinute: 0.006 },
    { id: "linux-4", os: "linux", label: "Linux 4-core x64 (larger)", ratePerMinute: 0.012 },
    { id: "linux-8", os: "linux", label: "Linux 8-core x64 (larger)", ratePerMinute: 0.022 },
    { id: "linux-16", os: "linux", label: "Linux 16-core x64 (larger)", ratePerMinute: 0.042 },
    { id: "linux-32", os: "linux", label: "Linux 32-core x64 (larger)", ratePerMinute: 0.082 },
    { id: "linux-64", os: "linux", label: "Linux 64-core x64 (larger)", ratePerMinute: 0.162 },
    { id: "linux-96", os: "linux", label: "Linux 96-core x64 (larger)", ratePerMinute: 0.252 },
    { id: "linux-2-arm", os: "linux", label: "Linux 2-core arm64 (larger)", ratePerMinute: 0.005 },
    { id: "linux-4-arm", os: "linux", label: "Linux 4-core arm64 (larger)", ratePerMinute: 0.008 },
    { id: "linux-8-arm", os: "linux", label: "Linux 8-core arm64 (larger)", ratePerMinute: 0.014 },
    { id: "linux-16-arm", os: "linux", label: "Linux 16-core arm64 (larger)", ratePerMinute: 0.026 },
    { id: "linux-32-arm", os: "linux", label: "Linux 32-core arm64 (larger)", ratePerMinute: 0.05 },
    { id: "linux-64-arm", os: "linux", label: "Linux 64-core arm64 (larger)", ratePerMinute: 0.098 },
    { id: "windows-4", os: "windows", label: "Windows 4-core x64 (larger)", ratePerMinute: 0.022 },
    { id: "windows-8", os: "windows", label: "Windows 8-core x64 (larger)", ratePerMinute: 0.042 },
    { id: "windows-16", os: "windows", label: "Windows 16-core x64 (larger)", ratePerMinute: 0.082 },
    { id: "windows-32", os: "windows", label: "Windows 32-core x64 (larger)", ratePerMinute: 0.162 },
    { id: "windows-64", os: "windows", label: "Windows 64-core x64 (larger)", ratePerMinute: 0.322 },
    { id: "windows-96", os: "windows", label: "Windows 96-core x64 (larger)", ratePerMinute: 0.552 },
    { id: "windows-2-arm", os: "windows", label: "Windows 2-core arm64 (larger)", ratePerMinute: 0.008 },
    { id: "windows-4-arm", os: "windows", label: "Windows 4-core arm64 (larger)", ratePerMinute: 0.014 },
    { id: "windows-8-arm", os: "windows", label: "Windows 8-core arm64 (larger)", ratePerMinute: 0.026 },
    { id: "windows-16-arm", os: "windows", label: "Windows 16-core arm64 (larger)", ratePerMinute: 0.05 },
    { id: "windows-32-arm", os: "windows", label: "Windows 32-core arm64 (larger)", ratePerMinute: 0.098 },
    { id: "windows-64-arm", os: "windows", label: "Windows 64-core arm64 (larger)", ratePerMinute: 0.194 },
    { id: "macos-12", os: "macos", label: "macOS 12-core (larger)", ratePerMinute: 0.077 },
    { id: "macos-5-m2pro", os: "macos", label: "macOS 5-core M2 Pro (larger)", ratePerMinute: 0.102 },
    { id: "linux-gpu", os: "linux", label: "Linux 4-core GPU (larger)", ratePerMinute: 0.052 },
    { id: "windows-gpu", os: "windows", label: "Windows 4-core GPU (larger)", ratePerMinute: 0.102 },
  ],
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = PRICING;
}
if (typeof window !== "undefined") {
  window.PRICING = PRICING;
}
