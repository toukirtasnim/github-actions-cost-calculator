"use strict";
/*
 * app.js — pure parsing + calculation functions (exported for Node
 * tests) plus browser wiring, guarded so requiring this file in Node
 * is safe.
 *
 * The YAML reader is a small tolerant subset parser written for this
 * tool — no external library. It understands the shapes workflow files
 * commonly use for `on`, `jobs`, `runs-on` and `strategy.matrix`.
 * Anything it cannot resolve is flagged in `warnings`, never silently
 * miscounted: dynamic matrices are counted as 1, unknown labels and
 * reusable workflows are excluded from cost, and matrix
 * include/exclude and anchored values are counted as written with the
 * flag shown.
 */
const PRICING_DATA =
  typeof module !== "undefined" && module.exports
    ? require("./pricing.js")
    : window.PRICING;

const DAYS_PER_MONTH = 30;

/* ---------------- HTML escaping + render helpers ---------------- */

/**
 * Escape a user-controlled string for interpolation into innerHTML.
 * Workflow names, job ids, runner labels, warnings and lever text all
 * come from pasted YAML, so every one of them goes through esc().
 */
function esc(s) {
  return String(s === null || s === undefined ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const fmtMoney = (n) => "$" + n.toFixed(2);
const fmtNum = (n) => Math.round(n).toLocaleString("en-US");

/** One job-table row as HTML; all YAML-derived strings are escaped. */
function jobRowHtml(r) {
  const rate = r.ratePerMinute
    ? `$${r.ratePerMinute.toFixed(3)}/min (${r.rateVsLinux.toFixed(2)}× Linux)`
    : "—";
  const note = r.freeReason ? ` <span class="free">${esc(r.freeReason)}: $0</span>` : "";
  return (
    `<td>${esc(r.workflow)} / <strong>${esc(r.jobId)}</strong>${note}</td>` +
    `<td>${esc(r.label)}</td><td>${r.jobsPerRun}</td>` +
    `<td>${r.runsPerMonth === null ? "—" : fmtNum(r.runsPerMonth)}</td>` +
    `<td>${fmtNum(r.billableMinutes)}</td><td>${rate}</td><td>${fmtMoney(r.cost)}</td>`
  );
}

function warningsHtml(warnings) {
  return (
    "<strong>Check these — not silently counted:</strong><ul>" +
    warnings.map((w) => `<li>${esc(w)}</li>`).join("") +
    "</ul>"
  );
}

function leversHtml(levers) {
  return (
    "<h2>Savings levers (quantified)</h2><ul>" +
    levers
      .map((l) => `<li>${esc(l.text)} — saves about <strong>${fmtMoney(l.savingPerMonth)}/month</strong> gross</li>`)
      .join("") +
    "</ul>"
  );
}

const DEFAULTS = {
  avgMinutes: 6.5,
  linuxMinutes: "",
  windowsMinutes: "",
  macosMinutes: "",
  pushRunsPerMonth: 100,
  prRunsPerMonth: 100,
  otherRunsPerMonth: 0,
  plan: "free",
  publicRepo: false,
  largerRunnerId: "",
  largerMinutesPerMonth: 0,
};

const LIMITS = {
  avgMinutes: { min: 0, max: 1440, label: "Average minutes per job" },
  linuxMinutes: { min: 0, max: 1440, label: "Linux minutes per job" },
  windowsMinutes: { min: 0, max: 1440, label: "Windows minutes per job" },
  macosMinutes: { min: 0, max: 1440, label: "macOS minutes per job" },
  pushRunsPerMonth: { min: 0, max: 1000000, label: "Push runs per month" },
  prRunsPerMonth: { min: 0, max: 1000000, label: "Pull request runs per month" },
  otherRunsPerMonth: { min: 0, max: 1000000, label: "Other/manual runs per month" },
  largerMinutesPerMonth: { min: 0, max: 10000000, label: "Larger-runner minutes per month" },
};

/* ---------------- input validation ---------------- */

function clampField(key, raw) {
  const { min, max, label } = LIMITS[key];
  const optional = key.endsWith("Minutes") && key !== "avgMinutes" && key !== "largerMinutesPerMonth";
  if (optional && (raw === "" || raw === null || raw === undefined)) {
    return { value: "", warning: null };
  }
  const trimmed = typeof raw === "string" ? raw.trim() : raw;
  const n = typeof trimmed === "number" ? trimmed : Number(trimmed);
  if (trimmed === "" || raw === null || raw === undefined || !Number.isFinite(n)) {
    return { value: DEFAULTS[key], warning: `${label}: not a number, using ${DEFAULTS[key]}.` };
  }
  if (n < min) return { value: min, warning: `${label}: clamped to minimum ${min}.` };
  if (n > max) return { value: max, warning: `${label}: clamped to maximum ${max.toLocaleString("en-US")}.` };
  return { value: n, warning: null };
}

function validateInputs(raw) {
  const values = {};
  const warnings = [];
  for (const key of Object.keys(LIMITS)) {
    const r = clampField(key, raw ? raw[key] : undefined);
    values[key] = r.value;
    if (r.warning) warnings.push(r.warning);
  }
  const planIds = PRICING_DATA.plans.map((p) => p.id);
  values.plan = raw && planIds.includes(raw.plan) ? raw.plan : DEFAULTS.plan;
  values.publicRepo = Boolean(raw && raw.publicRepo);
  const largerIds = PRICING_DATA.largerRunners.map((r) => r.id);
  values.largerRunnerId = raw && largerIds.includes(raw.largerRunnerId) ? raw.largerRunnerId : "";
  return { values, warnings };
}

function minutesForOs(values, os) {
  const override = values[os + "Minutes"];
  return override === "" || override === undefined ? values.avgMinutes : override;
}

/* ---------------- runner label mapping ---------------- */

/**
 * Map one runs-on label to a priced runner.
 * Returns { kind: "standard"|"self-hosted"|"unknown", runner? }.
 * Only the whitelisted labels in pricing.js are standard
 * (ubuntu-22.04/24.04/latest, windows-2022/2025/latest,
 * macos-13/14/15/latest, plus the ubuntu-slim, arm64 and macOS Intel
 * variants listed there). Any other versioned label — retired or not
 * yet existing — is "unknown" and flagged, never priced by pattern.
 * Larger runners use custom organisation-chosen labels, so they can
 * never be recognised from YAML either; the UI points at the manual
 * larger-runner estimate.
 */
function classifyLabel(rawLabel) {
  const label = String(rawLabel || "").trim().replace(/^["']|["']$/g, "").toLowerCase();
  if (!label) return { kind: "unknown", label };
  if (label === "self-hosted") return { kind: "self-hosted", label };
  for (const runner of PRICING_DATA.standardRunners) {
    if (runner.labels.includes(label)) return { kind: "standard", label, runner };
  }
  return { kind: "unknown", label };
}

function byId(id) {
  return PRICING_DATA.standardRunners.find((r) => r.id === id);
}

/* ---------------- cron ---------------- */

const CRON_NAMES = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
};

/** Parse one cron field into a Set of values, or null if invalid. */
function parseCronField(field, min, max) {
  const out = new Set();
  for (const part of String(field).split(",")) {
    const m = part.trim().toLowerCase().match(/^(\*|[a-z]{3}|\d+)(?:-([a-z]{3}|\d+))?(?:\/(\d+))?$/);
    if (!m) return null;
    const val = (s) => (CRON_NAMES[s] !== undefined ? CRON_NAMES[s] : Number(s));
    let lo = m[1] === "*" ? min : val(m[1]);
    let hi = m[2] !== undefined ? val(m[2]) : m[1] === "*" ? max : lo;
    const step = m[3] !== undefined ? Number(m[3]) : 1;
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || step < 1) return null;
    if (lo < min || hi > max || lo > hi) return null;
    // Day-of-week (max 7): Sunday is both 0 and 7. A bare 7 is the
    // value Sunday, and 7 as a range bound (5-7) is Sunday at the end
    // of the range — map each value with % 7 instead of rewriting the
    // bounds, which would turn "7" into the whole week and drop
    // Sunday from "5-7".
    for (let v = lo; v <= hi; v += step) out.add(max === 7 ? v % 7 : v);
  }
  return out.size ? out : null;
}

/**
 * Runs per 30-day month for a 5-field cron expression (UTC, as GitHub
 * schedules run in UTC). Exact count over 30 consecutive days starting
 * 2026-01-01, with standard cron day-of-month/day-of-week OR semantics.
 * Returns null for an invalid expression.
 */
function cronRunsPerMonth(expr) {
  const fields = String(expr || "").trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const minutes = parseCronField(fields[0], 0, 59);
  const hours = parseCronField(fields[1], 0, 23);
  const dom = parseCronField(fields[2], 1, 31);
  const months = parseCronField(fields[3], 1, 12);
  const dow = parseCronField(fields[4], 0, 7);
  if (!minutes || !hours || !dom || !months || !dow) return null;
  const domRestricted = fields[2] !== "*";
  const dowRestricted = fields[4] !== "*";
  let days = 0;
  for (let i = 0; i < DAYS_PER_MONTH; i++) {
    const d = new Date(Date.UTC(2026, 0, 1 + i));
    if (!months.has(d.getUTCMonth() + 1)) continue;
    const domMatch = dom.has(d.getUTCDate());
    const dowMatch = dow.has(d.getUTCDay());
    const dayMatch =
      domRestricted && dowRestricted ? domMatch || dowMatch
      : domRestricted ? domMatch
      : dowRestricted ? dowMatch
      : true;
    if (dayMatch) days++;
  }
  return days * hours.size * minutes.size;
}

/* ---------------- YAML subset parser ---------------- */

function stripComment(line) {
  // Remove a trailing comment that is outside quotes and preceded by space.
  let inS = false, inD = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" && !inD) inS = !inS;
    else if (c === '"' && !inS) inD = !inD;
    else if (c === "#" && !inS && !inD && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i).replace(/\s+$/, "");
    }
  }
  return line.replace(/\s+$/, "");
}

function unquote(s) {
  const t = String(s).trim();
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
    return t.slice(1, -1);
  }
  return t;
}

/** Split an inline flow list "[a, b, 'c']" into items; null if not a list. */
function parseFlowList(s) {
  const t = String(s).trim();
  if (!t.startsWith("[") || !t.endsWith("]")) return null;
  const inner = t.slice(1, -1).trim();
  if (!inner) return [];
  const items = [];
  let depth = 0, inS = false, inD = false, cur = "";
  for (const c of inner) {
    if (c === "'" && !inD) inS = !inS;
    else if (c === '"' && !inS) inD = !inD;
    else if (!inS && !inD && (c === "[" || c === "{")) depth++;
    else if (!inS && !inD && (c === "]" || c === "}")) depth--;
    if (c === "," && depth === 0 && !inS && !inD) {
      items.push(unquote(cur));
      cur = "";
    } else cur += c;
  }
  if (cur.trim()) items.push(unquote(cur));
  return items;
}

/**
 * Parse one workflow's text. Returns
 * { name, triggers: Set, crons: [expr], jobs: [...], warnings: [] }
 * Each job: { id, runsOn: [labels]|null, matrixDims: {dim:[values]},
 *             matrixCount, dynamicMatrix, includeExclude, reusable,
 *             warnings: [] }
 */
function parseWorkflow(text, index) {
  const warnings = [];
  const wf = { name: null, triggers: new Set(), crons: [], jobs: [], warnings };
  const rawLines = String(text || "").split(/\r?\n/);
  const lines = [];
  for (const raw of rawLines) {
    if (/^\s*#/.test(raw)) continue;
    const line = stripComment(raw.replace(/\t/g, "  "));
    if (!line.trim()) continue;
    const indent = line.length - line.replace(/^ +/, "").length;
    lines.push({ indent, content: line.trim() });
  }
  if (!lines.length) return wf;

  if (/[&*][A-Za-z_][\w-]*\s*($|:)/m.test(text) && /<<:/.test(text)) {
    warnings.push("YAML anchors/merge keys (<<:) detected — anchored values are not resolved; check the job list below matches your file.");
  } else if (/:\s*&[A-Za-z_]/.test(text) || /:\s*\*[A-Za-z_]/.test(text)) {
    warnings.push("YAML anchors/aliases detected — aliased values are not resolved; check the job list below matches your file.");
  }

  let section = null; // "on" | "jobs" | other top-level key
  let job = null;
  let jobIndent = null;
  let inStrategy = false, inMatrix = false, matrixIndent = null;
  let matrixDim = null, matrixDimIndent = null;
  let runsOnBlock = false, runsOnIndent = null;
  let inSchedule = false;

  const finishJob = () => { if (job) wf.jobs.push(job); job = null; };

  for (let i = 0; i < lines.length; i++) {
    const { indent, content } = lines[i];

    if (indent === 0) {
      finishJob();
      inStrategy = inMatrix = runsOnBlock = inSchedule = false;
      matrixDim = null;
      const m = content.match(/^(?:"([^"]+)"|'([^']+)'|([^:\s][^:]*?))\s*:\s*(.*)$/);
      if (!m) { section = null; continue; }
      const key = (m[1] || m[2] || m[3]).trim();
      const rest = (m[4] || "").trim();
      if (key === "name" && rest) wf.name = unquote(rest);
      if (key === "on" || key === "true") {
        section = "on";
        if (rest) {
          const flow = parseFlowList(rest);
          if (flow) flow.forEach((t) => wf.triggers.add(unquote(t)));
          else if (!rest.startsWith("{")) wf.triggers.add(unquote(rest));
          else warnings.push("Inline `on: { ... }` mapping is not parsed — triggers may be missing; check runs/month inputs.");
        }
      } else if (key === "jobs") {
        section = "jobs";
        jobIndent = null;
      } else {
        section = key;
      }
      continue;
    }

    if (section === "on") {
      const cronM = content.match(/^-?\s*cron\s*:\s*(.+)$/);
      if (cronM) {
        wf.triggers.add("schedule");
        wf.crons.push(unquote(cronM[1].trim()));
        continue;
      }
      if (indent <= 2) {
        const m = content.match(/^([A-Za-z_][\w-]*)\s*:/);
        if (m) {
          wf.triggers.add(m[1]);
          inSchedule = m[1] === "schedule";
        }
      }
      continue;
    }

    if (section !== "jobs") continue;

    // Job id line: first indent level under jobs:
    if (jobIndent === null) jobIndent = indent;
    if (indent === jobIndent) {
      const m = content.match(/^([A-Za-z0-9_][\w-]*)\s*:\s*(.*)$/);
      if (m) {
        finishJob();
        job = {
          id: m[1], runsOn: null, matrixDims: {}, matrixCount: 1,
          dynamicMatrix: false, includeExclude: false, reusable: false,
          warnings: [],
        };
        inStrategy = inMatrix = runsOnBlock = false;
        matrixDim = null;
        continue;
      }
    }
    if (!job) continue;

    // Block list items for runs-on / matrix dimension
    if (content.startsWith("- ") || content === "-") {
      const item = unquote(content.replace(/^-\s*/, "").trim());
      if (inMatrix && matrixDim && indent > matrixDimIndent) {
        // handled below
      } else if (runsOnBlock && indent > runsOnIndent) {
        if (item && !item.includes(":")) job.runsOn.push(item);
        continue;
      }
      if (inMatrix && matrixDim && indent > matrixDimIndent) {
        if (item && !/^[A-Za-z_][\w-]*\s*:/.test(item)) {
          job.matrixDims[matrixDim].push(item);
        } else if (item) {
          job.warnings.push(`Job "${job.id}": matrix dimension "${matrixDim}" has object values — counted as written; verify the count.`);
          job.matrixDims[matrixDim].push(item);
        }
        continue;
      }
      continue;
    }

    const kv = content.match(/^([A-Za-z0-9_][\w-]*)\s*:\s*(.*)$/);
    if (!kv) continue;
    if (runsOnBlock && indent <= runsOnIndent) runsOnBlock = false;
    const key = kv[1];
    const rest = (kv[2] || "").trim();

    if (indent <= jobIndent + 2) {
      // Job-level keys (allow 2 or 4 space styles: first level under job)
      if (key === "runs-on") {
        inMatrix = inStrategy = false; matrixDim = null;
        if (!rest) { job.runsOn = []; runsOnBlock = true; runsOnIndent = indent; }
        else {
          runsOnBlock = false;
          const flow = parseFlowList(rest);
          job.runsOn = flow ? flow : [unquote(rest)];
        }
        continue;
      }
      if (key === "uses") {
        job.reusable = true;
        job.warnings.push(`Job "${job.id}" calls a reusable workflow (${unquote(rest)}) — its jobs are not in this file and are excluded. Paste that workflow too to count it.`);
        continue;
      }
      if (key === "strategy") { inStrategy = true; inMatrix = false; continue; }
      if (key !== "matrix") { /* other job keys end matrix context */ }
    }

    if (inStrategy && key === "matrix") {
      inMatrix = true;
      matrixIndent = indent;
      if (rest.includes("${{")) {
        job.dynamicMatrix = true;
        job.warnings.push(`Job "${job.id}": dynamic matrix (\${{ ... }}) cannot be resolved from YAML — counted as 1 job. Multiply manually if it expands further.`);
      }
      continue;
    }

    if (inMatrix && indent > matrixIndent) {
      if (key === "include" || key === "exclude") {
        job.includeExclude = true;
        job.warnings.push(`Job "${job.id}": matrix ${key} is present — the real job count differs from the plain dimension product shown.`);
        matrixDim = null;
        continue;
      }
      // A matrix dimension key at the first level under matrix:
      if (matrixDim === null || indent <= matrixDimIndent) {
        matrixDim = key;
        matrixDimIndent = indent;
        job.matrixDims[key] = [];
        if (rest) {
          const flow = parseFlowList(rest);
          if (flow) job.matrixDims[key] = flow;
          else if (rest.includes("${{")) {
            job.dynamicMatrix = true;
            job.matrixDims[key] = ["(dynamic)"];
            job.warnings.push(`Job "${job.id}": matrix dimension "${key}" is dynamic (\${{ ... }}) — counted as 1 value.`);
          } else job.matrixDims[key] = [unquote(rest)];
        }
        continue;
      }
    }
  }
  finishJob();

  for (const j of wf.jobs) {
    let count = 1;
    for (const dim of Object.keys(j.matrixDims)) {
      const n = j.matrixDims[dim].length;
      if (n > 0) count *= n;
    }
    j.matrixCount = count;
    warnings.push(...j.warnings);
  }
  if (!wf.jobs.length && lines.length) {
    warnings.push(`Workflow ${index + 1}: no jobs found — check the YAML has a top-level "jobs:" section.`);
  }
  if (!wf.triggers.size && wf.jobs.length) {
    warnings.push(`Workflow ${index + 1}: no triggers ("on:") found — counted using the "other/manual runs" input.`);
  }
  return wf;
}

/**
 * Split pasted text into workflows. Separate multiple files with a
 * line containing only --- (documented in the UI).
 */
function parseWorkflows(text) {
  const chunks = String(text || "")
    .split(/^\s*---\s*$/m)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  if (!chunks.length) return [];
  return chunks.map((c, i) => parseWorkflow(c, i));
}

/* ---------------- cost calculation ---------------- */

/**
 * Expand a job into priced variants. Handles runs-on: ${{ matrix.os }}
 * by splitting over that dimension's values.
 * Returns [{ label, kind, runner, count }] where count is jobs per run.
 */
function expandJob(job, warnings) {
  const dims = { ...job.matrixDims };
  let labels = job.runsOn;
  if (!labels || !labels.length) {
    if (!job.reusable) {
      warnings.push(`Job "${job.id}": no runs-on found — excluded from cost.`);
    }
    return [];
  }
  const matrixRef = labels.join(" ").match(/\$\{\{\s*matrix\.([A-Za-z0-9_-]+)\s*\}\}/);
  let variants;
  if (matrixRef && dims[matrixRef[1]]) {
    const values = dims[matrixRef[1]];
    delete dims[matrixRef[1]];
    let rest = 1;
    for (const d of Object.keys(dims)) if (dims[d].length) rest *= dims[d].length;
    variants = values.map((v) => ({ label: v, count: rest }));
  } else if (labels.some((l) => l.includes("${{"))) {
    warnings.push(`Job "${job.id}": runs-on uses an expression (${labels.join(", ")}) that is not a plain matrix dimension — excluded from cost.`);
    return [];
  } else {
    variants = [{ label: labels.join(", "), count: job.matrixCount, labels }];
  }
  return variants.map((v) => {
    const labelList = v.labels || [v.label];
    // self-hosted anywhere in the label list means a self-hosted runner
    if (labelList.some((l) => classifyLabel(l).kind === "self-hosted")) {
      return { label: v.label, kind: "self-hosted", runner: null, count: v.count };
    }
    const classified = labelList.map(classifyLabel);
    const standard = classified.find((c) => c.kind === "standard");
    if (standard) return { label: v.label, kind: "standard", runner: standard.runner, count: v.count };
    warnings.push(`Job "${job.id}": runner label "${v.label}" is not a known standard label (custom/larger/self-hosted labels look like this) — excluded from cost. Use the manual larger-runner estimate below if it is a larger runner.`);
    return { label: v.label, kind: "unknown", runner: null, count: v.count };
  });
}

function workflowRunsPerMonth(wf, values, warnings) {
  let eventRuns = 0;
  let scheduleRuns = 0;
  for (const t of wf.triggers) {
    if (t === "push") eventRuns += values.pushRunsPerMonth;
    else if (t === "pull_request" || t === "pull_request_target") eventRuns += values.prRunsPerMonth;
    else if (t === "schedule") { /* counted from crons below */ }
    else eventRuns += values.otherRunsPerMonth;
  }
  if (!wf.triggers.size) eventRuns += values.otherRunsPerMonth;
  for (const cron of wf.crons) {
    const runs = cronRunsPerMonth(cron);
    if (runs === null) {
      warnings.push(`Cron "${cron}" could not be parsed — counted as 0 runs/month. Check the expression.`);
    } else scheduleRuns += runs;
  }
  return { eventRuns, scheduleRuns, total: eventRuns + scheduleRuns };
}

/**
 * Full calculation. Returns rows (one per job variant), totals by OS,
 * gross/included/net, rounding waste and quantified savings levers.
 */
function calculate(workflows, rawValues) {
  const { values, warnings: inputWarnings } = validateInputs(rawValues);
  const warnings = [...inputWarnings];
  const rows = [];
  const linuxRate = byId("linux").ratePerMinute;

  workflows.forEach((wf, wi) => {
    warnings.push(...wf.warnings);
    const runs = workflowRunsPerMonth(wf, values, warnings);
    for (const job of wf.jobs) {
      if (job.reusable) continue;
      const variants = expandJob(job, warnings);
      for (const v of variants) {
        const os = v.runner ? v.runner.os : null;
        const avg = os ? minutesForOs(values, os) : values.avgMinutes;
        const instances = runs.total * v.count;
        const billablePerJob = Math.ceil(avg);
        const billableMinutes = instances * billablePerJob;
        const rawMinutes = instances * avg;
        const wasteMinutes = billableMinutes - rawMinutes;
        let rate = v.runner ? v.runner.ratePerMinute : 0;
        let cost = billableMinutes * rate;
        let freeReason = null;
        if (v.kind === "self-hosted") { cost = 0; freeReason = "self-hosted"; }
        else if (v.kind === "unknown") { cost = 0; freeReason = "unknown label"; }
        else if (values.publicRepo) { cost = 0; freeReason = "public repo (standard runner)"; }
        rows.push({
          workflow: wf.name || `Workflow ${wi + 1}`,
          jobId: job.id,
          label: v.label,
          kind: v.kind,
          os,
          runnerLabel: v.runner ? v.runner.label : v.label,
          ratePerMinute: rate,
          rateVsLinux: rate ? rate / linuxRate : 0,
          jobsPerRun: v.count,
          runsPerMonth: runs.total,
          scheduleRunsPerMonth: runs.scheduleRuns,
          instancesPerMonth: instances,
          avgMinutes: avg,
          billableMinutes,
          rawMinutes,
          wasteMinutes,
          wasteCost: freeReason ? 0 : wasteMinutes * rate,
          cost,
          freeReason,
          matrixDims: job.matrixDims,
        });
      }
    }
  });

  // Manual larger-runner estimate (labels are custom, so YAML cannot
  // identify them). Larger runners bill even in public repositories.
  let largerCost = 0;
  let largerRow = null;
  if (values.largerRunnerId && values.largerMinutesPerMonth > 0) {
    const runner = PRICING_DATA.largerRunners.find((r) => r.id === values.largerRunnerId);
    largerCost = values.largerMinutesPerMonth * runner.ratePerMinute;
    largerRow = {
      workflow: "Manual estimate", jobId: "larger-runner", label: runner.label,
      kind: "larger", os: runner.os, runnerLabel: runner.label,
      ratePerMinute: runner.ratePerMinute, rateVsLinux: runner.ratePerMinute / linuxRate,
      jobsPerRun: 1, runsPerMonth: null, scheduleRunsPerMonth: 0,
      instancesPerMonth: null, avgMinutes: null,
      billableMinutes: values.largerMinutesPerMonth,
      rawMinutes: values.largerMinutesPerMonth, wasteMinutes: 0, wasteCost: 0,
      cost: largerCost, freeReason: null, matrixDims: {},
    };
    rows.push(largerRow);
  }

  const byOs = {};
  for (const os of ["linux", "windows", "macos"]) {
    byOs[os] = { billableMinutes: 0, cost: 0 };
  }
  let gross = 0, wasteMinutes = 0, wasteCost = 0, billableMinutes = 0;
  for (const r of rows) {
    gross += r.cost;
    // Billable and waste minute totals count only rows that can
    // actually bill. Free rows (public-repo standard runners,
    // self-hosted, unknown labels) contribute $0 and must not inflate
    // the minute totals either.
    if (!r.freeReason) {
      wasteMinutes += r.wasteMinutes;
      wasteCost += r.wasteCost;
      billableMinutes += r.billableMinutes;
      if (r.os && byOs[r.os]) byOs[r.os].billableMinutes += r.billableMinutes;
    }
    if (r.os && byOs[r.os]) byOs[r.os].cost += r.cost;
  }

  const plan = PRICING_DATA.plans.find((p) => p.id === values.plan);
  if (values.largerRunnerId && (values.plan === "free" || values.plan === "pro")) {
    warnings.push(
      `Larger runners require GitHub Team or Enterprise Cloud — they are not available on the selected plan (${plan.label}). The larger-runner estimate is shown for reference and does not draw from included compute on this plan.`
    );
  }
  // Included compute offsets standard-runner cost on every plan;
  // larger-runner cost only draws from it on Team / Enterprise Cloud.
  const largerEligible = values.plan === "team" || values.plan === "enterprise";
  const eligible = gross - (largerEligible ? 0 : largerCost);
  const includedOffset = Math.min(eligible, plan.includedUsd);
  const net = gross - includedOffset;

  const levers = [];
  const macosRows = rows.filter((r) => r.os === "macos" && r.cost > 0);
  if (macosRows.length) {
    const saving = macosRows.reduce((s, r) => s + r.cost - r.billableMinutes * linuxRate, 0);
    if (saving > 0) levers.push({ id: "macos-to-linux", text: "Move macOS jobs to Linux (where the work allows)", savingPerMonth: saving });
  }
  const windowsRows = rows.filter((r) => r.os === "windows" && r.cost > 0);
  if (windowsRows.length) {
    const saving = windowsRows.reduce((s, r) => s + r.cost - r.billableMinutes * linuxRate, 0);
    if (saving > 0) levers.push({ id: "windows-to-linux", text: "Move Windows jobs to Linux (where the work allows)", savingPerMonth: saving });
  }
  const slimRows = rows.filter((r) => r.kind === "standard" && r.os === "linux" && r.ratePerMinute === linuxRate && r.cost > 0);
  if (slimRows.length) {
    const saving = slimRows.reduce((s, r) => s + r.cost - r.billableMinutes * byId("linux-slim").ratePerMinute, 0);
    if (saving > 0) levers.push({ id: "linux-to-slim", text: "Use ubuntu-slim (1-core) for short Linux jobs — slower per job, so only where minutes do not grow", savingPerMonth: saving });
  }
  // Largest matrix dimension: dropping one value from it.
  let bestTrim = null;
  const trimTotals = {};
  for (const r of rows) {
    for (const dim of Object.keys(r.matrixDims || {})) {
      const n = r.matrixDims[dim].length;
      if (n >= 2 && r.cost > 0) {
        const k = r.workflow + "/" + r.jobId + "/" + dim;
        trimTotals[k] = trimTotals[k] || { dim, jobId: r.jobId, n, saving: 0 };
        trimTotals[k].saving += r.cost / n;
      }
    }
  }
  for (const t of Object.values(trimTotals)) {
    if (!bestTrim || t.saving > bestTrim.savingPerMonth) {
      bestTrim = { id: "matrix-trim", text: `Drop one value from the "${t.dim}" matrix dimension of job "${t.jobId}" (${t.n} values today)`, savingPerMonth: t.saving };
    }
  }
  if (bestTrim) levers.push(bestTrim);
  // Halving cron frequency.
  let cronSaving = 0;
  for (const r of rows) {
    if (r.runsPerMonth > 0 && r.scheduleRunsPerMonth > 0 && r.cost > 0) {
      cronSaving += (r.cost * (r.scheduleRunsPerMonth / r.runsPerMonth)) / 2;
    }
  }
  if (cronSaving > 0) levers.push({ id: "cron-half", text: "Halve scheduled (cron) run frequency", savingPerMonth: cronSaving });
  if (wasteCost > 0) {
    levers.push({ id: "rounding", text: `Per-job rounding-up waste: ${Math.round(wasteMinutes).toLocaleString("en-US")} billable minutes/month are partial minutes rounded up — merging tiny jobs recovers part of this`, savingPerMonth: wasteCost });
  }
  levers.sort((a, b) => b.savingPerMonth - a.savingPerMonth);

  return {
    values, rows, byOs, gross, includedOffset, includedUsd: plan.includedUsd,
    planLabel: plan.label, net, billableMinutes, wasteMinutes, wasteCost,
    levers, warnings: [...new Set(warnings)],
  };
}

/* ---------------- examples ---------------- */

const EXAMPLES = {
  matrix: {
    label: "CI matrix (push + PR)",
    yaml: `name: CI
on:
  push:
    branches: [main]
  pull_request:

jobs:
  test:
    runs-on: \${{ matrix.os }}
    strategy:
      matrix:
        os: [ubuntu-latest, windows-latest, macos-latest]
        node: [20, 22]
    steps:
      - uses: actions/checkout@v4
      - run: npm test

  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm run lint
`,
  },
  nightly: {
    label: "Nightly cron + manual",
    yaml: `name: Nightly
on:
  schedule:
    - cron: '0 2 * * *'
  workflow_dispatch:

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: make build

  macos-check:
    runs-on: macos-latest
    steps:
      - run: make check
`,
  },
  edge: {
    label: "Edge cases (flags demo)",
    yaml: `name: Edge cases
on: [push]

jobs:
  dynamic:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        shard: \${{ fromJSON(needs.plan.outputs.shards) }}
    steps:
      - run: echo hi

  own-machine:
    runs-on: [self-hosted, linux]
    steps:
      - run: echo hi

  custom-label:
    runs-on: my-big-runner
    steps:
      - run: echo hi

  call-shared:
    uses: ./.github/workflows/shared.yml
`,
  },
};

/* ---------------- staleness ---------------- */

function stalenessWarning(now) {
  const verified = new Date(PRICING_DATA.verifiedDate + "T00:00:00Z");
  const days = Math.floor(((now || new Date()) - verified) / 86400000);
  if (days > 60) {
    return `Rates were verified on ${PRICING_DATA.verifiedDate} (${days} days ago). GitHub may have changed them — confirm on the official pricing page before budgeting.`;
  }
  return null;
}

const api = {
  PRICING: PRICING_DATA, DEFAULTS, LIMITS, DAYS_PER_MONTH, EXAMPLES,
  esc, jobRowHtml, warningsHtml, leversHtml,
  validateInputs, minutesForOs, classifyLabel, parseCronField,
  cronRunsPerMonth, parseWorkflow, parseWorkflows, expandJob,
  workflowRunsPerMonth, calculate, stalenessWarning,
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = api;
}

/* ---------------- browser wiring ---------------- */

if (typeof document !== "undefined") {
  const $ = (id) => document.getElementById(id);
  const money = fmtMoney;
  const num = fmtNum;

  function readInputs() {
    return {
      avgMinutes: $("avgMinutes").value,
      linuxMinutes: $("linuxMinutes").value,
      windowsMinutes: $("windowsMinutes").value,
      macosMinutes: $("macosMinutes").value,
      pushRunsPerMonth: $("pushRuns").value,
      prRunsPerMonth: $("prRuns").value,
      otherRunsPerMonth: $("otherRuns").value,
      plan: $("plan").value,
      publicRepo: $("publicRepo").checked,
      largerRunnerId: $("largerRunner").value,
      largerMinutesPerMonth: $("largerMinutes").value,
    };
  }

  function syncUrl(values) {
    try {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(values)) {
        if (v === "" || v === false || v === 0) continue;
        p.set(k, String(v));
      }
      history.replaceState(null, "", location.pathname + (p.toString() ? "?" + p.toString() : ""));
    } catch (e) { /* file:// may block history API — inputs still work */ }
  }

  function render() {
    const workflows = parseWorkflows($("yaml").value);
    const result = calculate(workflows, readInputs());
    syncUrl(result.values);

    $("netCost").textContent = money(result.net) + " / month";
    $("grossCost").textContent = money(result.gross);
    $("includedOffset").textContent = "−" + money(result.includedOffset) +
      ` (of ${money(result.includedUsd)} included on ${result.planLabel})`;
    $("billable").textContent = num(result.billableMinutes) + " billable min";
    $("waste").textContent = num(result.wasteMinutes) + " min (" + money(result.wasteCost) + ")";

    const osBody = $("osTable").querySelector("tbody");
    osBody.innerHTML = "";
    const osLabels = { linux: "Linux", windows: "Windows", macos: "macOS" };
    for (const os of ["linux", "windows", "macos"]) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${esc(osLabels[os])}</td><td>${num(result.byOs[os].billableMinutes)}</td><td>${money(result.byOs[os].cost)}</td>`;
      osBody.appendChild(tr);
    }

    const body = $("jobTable").querySelector("tbody");
    body.innerHTML = "";
    if (!result.rows.length) {
      body.innerHTML = '<tr><td colspan="7">No priced jobs yet — paste a workflow above or load an example.</td></tr>';
    }
    for (const r of result.rows) {
      const tr = document.createElement("tr");
      tr.innerHTML = jobRowHtml(r);
      body.appendChild(tr);
    }

    const warnBox = $("warnings");
    if (result.warnings.length) {
      warnBox.hidden = false;
      warnBox.innerHTML = warningsHtml(result.warnings);
    } else warnBox.hidden = true;

    const leverBox = $("levers");
    if (result.levers.length) {
      leverBox.hidden = false;
      leverBox.innerHTML = leversHtml(result.levers);
    } else leverBox.hidden = true;

    window.__lastResult = result;
  }

  function summaryText() {
    const r = window.__lastResult;
    if (!r) return "";
    const lines = [
      "GitHub Actions cost estimate",
      `Net: ${money(r.net)}/month (gross ${money(r.gross)}, included offset ${money(r.includedOffset)} on ${r.planLabel})`,
      `Billable minutes: ${num(r.billableMinutes)} (Linux ${num(r.byOs.linux.billableMinutes)}, Windows ${num(r.byOs.windows.billableMinutes)}, macOS ${num(r.byOs.macos.billableMinutes)})`,
      `Rounding-up waste: ${num(r.wasteMinutes)} min (${money(r.wasteCost)})`,
      "",
      ...r.rows.map((row) => `- ${row.workflow}/${row.jobId} [${row.label}] ${num(row.billableMinutes)} min = ${money(row.cost)}`),
      "",
      `Rates verified ${PRICING_DATA.verifiedDate}: ${PRICING_DATA.sources[0].url}`,
    ];
    return lines.join("\n");
  }

  document.addEventListener("DOMContentLoaded", () => {
    const params = new URLSearchParams(location.search);
    const fieldMap = {
      avgMinutes: "avgMinutes", linuxMinutes: "linuxMinutes",
      windowsMinutes: "windowsMinutes", macosMinutes: "macosMinutes",
      pushRunsPerMonth: "pushRuns", prRunsPerMonth: "prRuns",
      otherRunsPerMonth: "otherRuns", largerMinutesPerMonth: "largerMinutes",
    };
    for (const [key, id] of Object.entries(fieldMap)) {
      if (params.has(key)) $(id).value = params.get(key);
    }
    if (params.has("plan")) $("plan").value = params.get("plan");
    if (params.has("publicRepo")) $("publicRepo").checked = params.get("publicRepo") === "true";
    if (params.has("largerRunnerId")) $("largerRunner").value = params.get("largerRunnerId");

    $("yaml").value = EXAMPLES.matrix.yaml;
    document.querySelectorAll("[data-example]").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("yaml").value = EXAMPLES[btn.dataset.example].yaml;
        render();
      });
    });
    document.querySelectorAll("input, select, textarea").forEach((el) => {
      el.addEventListener("input", render);
      el.addEventListener("change", render);
    });
    $("copySummary").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(summaryText()); $("copySummary").textContent = "Copied!"; }
      catch (e) { $("copySummary").textContent = "Copy blocked by browser"; }
      setTimeout(() => { $("copySummary").textContent = "Copy summary"; }, 2000);
    });
    $("copyLink").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(location.href); $("copyLink").textContent = "Copied!"; }
      catch (e) { $("copyLink").textContent = "Copy blocked by browser"; }
      setTimeout(() => { $("copyLink").textContent = "Copy shareable link (inputs only)"; }, 2000);
    });

    const stale = stalenessWarning(new Date());
    if (stale) { $("staleness").hidden = false; $("staleness").textContent = stale; }
    $("verifiedDate").textContent = PRICING_DATA.verifiedDate;
    render();
  });
}
