import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROUTER_DIR = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(ROUTER_DIR, 'config.json');
const STATE_PATH = path.join(ROUTER_DIR, 'state.json');

const READONLY_PREFIX =
  '【只读任务】严禁修改、新建或删除任何文件，严禁执行会产生副作用的命令。只做读取、搜索和分析并直接输出结果。\n\n';

const ANSI_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;

const DAILY_EXHAUST_RE =
  /quota|daily\s*limit|insufficient|credit|balance|exceeded|\b401\b|\b403\b|unauthorized|invalid\s*api\s*key|model\s*not\s*found|余额|额度|配额|今日.*上限/i;

const RATE_LIMIT_RE =
  /\b429\b|rate\s*limit|too\s*many\s*requests|\brpm\b|\btpm\b|overloaded|\b503\b|限流|请求过于频繁/i;

function stripAnsi(s) {
  return String(s || '').replace(ANSI_RE, '');
}

function getLocalDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getEndOfLocalDayMs(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
}

function loadConfig() {
  const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
  return JSON.parse(raw);
}

function loadState(today = getLocalDateStr()) {
  try {
    const raw = fs.readFileSync(STATE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && parsed.date === today && typeof parsed.routes === 'object' && parsed.routes !== null) {
      return parsed;
    }
  } catch {
    // Missing or unreadable state starts a fresh daily ledger.
  }
  return { date: today, routes: {} };
}

function saveState(state) {
  const tmpPath = path.join(ROUTER_DIR, `state.${process.pid}.tmp`);
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, STATE_PATH);
}

function getRouteEntry(state, routeId) {
  if (!state.routes[routeId]) {
    state.routes[routeId] = {
      ok: 0,
      fail: 0,
      cooldownUntil: 0,
      lastErrorKind: null,
      lastError: null,
      lastUsedAt: null,
    };
  }
  return state.routes[routeId];
}

// Search absolute PATH entries only. Never execute a program from the project by default.
function resolveClient(tool) {
  const windows = process.platform === 'win32';
  const names = windows
    ? tool === 'opencode'
      ? ['opencode.exe', 'node_modules/@opencode/cli/bin/opencode.exe',
         'node_modules/opencode-ai/bin/opencode']
      : ['codebuddy.exe', 'node_modules/@tencent-ai/codebuddy-code/bin/codebuddy']
    : [tool];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    for (const name of names) {
      const file = path.join(dir, name);
      if (fs.statSync(file, {throwIfNoEntry: false})?.isFile()) {
        return windows && !file.endsWith('.exe') ? [process.execPath, file] : [file];
      }
    }
  }
  throw new Error('Cannot find ' + tool + ' on PATH. See README.md.');
}

function filterByRoutePattern(routes, pattern) {
  const lower = pattern.toLowerCase();
  const exact = routes.filter(
    (r) => r.id.toLowerCase() === lower || r.model.toLowerCase() === lower
  );
  if (exact.length > 0) return exact;
  return routes.filter(
    (r) => r.id.toLowerCase().includes(lower) || r.model.toLowerCase().includes(lower)
  );
}

function shortSnippet(text, maxLen = 140) {
  const cleaned = stripAnsi(text).replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}...` : cleaned;
}

function classifyFailure(result, cleanOut, cleanErr, config) {
  const now = Date.now();
  const combined = `${cleanOut}\n${cleanErr}`.trim();
  if (result.error && result.error.code === 'ETIMEDOUT') {
    return {
      kind: 'transient',
      reason: 'timeout',
      cooldownUntil: now + (config.transientCooldownMin ?? 3) * 60000,
    };
  }
  if (DAILY_EXHAUST_RE.test(combined)) {
    return {
      kind: 'daily',
      reason: shortSnippet(combined) || 'daily quota or auth error',
      cooldownUntil: getEndOfLocalDayMs(new Date(now)),
    };
  }
  if (RATE_LIMIT_RE.test(combined)) {
    return {
      kind: 'rate_limit',
      reason: shortSnippet(combined) || 'rate limited',
      cooldownUntil: now + (config.rateLimitCooldownMin ?? 15) * 60000,
    };
  }
  if (result.error) {
    return {
      kind: 'transient',
      reason: shortSnippet(result.error.message),
      cooldownUntil: now + (config.transientCooldownMin ?? 3) * 60000,
    };
  }
  if (result.status !== 0) {
    return {
      kind: 'transient',
      reason: shortSnippet(combined) || `exit ${result.status}`,
      cooldownUntil: now + (config.transientCooldownMin ?? 3) * 60000,
    };
  }
  return {
    kind: 'transient',
    reason: shortSnippet(combined) || 'empty output',
    cooldownUntil: now + (config.transientCooldownMin ?? 3) * 60000,
  };
}

function invokeRoute(route, prompt, opts) {
  if (!['opencode', 'codebuddy'].includes(route.tool)) throw new Error('Unknown CLI');
  const [exe, ...args] = resolveClient(route.tool);
  if (prompt.startsWith('-')) throw new Error('Prompt cannot start with a dash');
  if (route.tool === 'opencode') args.push('run', '-m', route.model, prompt);
  else args.push('-p', '--model', route.model, prompt);

  const t0 = Date.now();
  const res = spawnSync(exe, args, {
    cwd: opts.cwd,
    env: {
      ...process.env,
      FREE_ROUTER_ACTIVE: '1',
      NO_COLOR: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    timeout: opts.timeoutSec * 1000,
    windowsHide: true,
    shell: false,
  });
  const durationMs = Date.now() - t0;
  const cleanOut = stripAnsi(res.stdout).trim();
  const cleanErr = stripAnsi(res.stderr).trim();

  const hasErrorInZeroExit =
    res.status === 0 &&
    !res.error &&
    (!cleanOut || DAILY_EXHAUST_RE.test(cleanOut) || RATE_LIMIT_RE.test(cleanOut)) &&
    (!cleanOut || cleanOut.length < 240) &&
    (DAILY_EXHAUST_RE.test(`${cleanOut}\n${cleanErr}`) || RATE_LIMIT_RE.test(`${cleanOut}\n${cleanErr}`));

  const ok = !res.error && res.status === 0 && cleanOut.length > 0 && !hasErrorInZeroExit;
  return { ok, res, durationMs, cleanOut, cleanErr };
}

function formatRemaining(ms) {
  if (ms <= 0) return 'ready';
  const totalSec = Math.ceil(ms / 1000);
  if (totalSec < 60) return `cool ${totalSec}s`;
  const totalMin = Math.ceil(totalSec / 60);
  if (totalMin < 60) return `cool ${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `cool ${h}h${m}m` : `cool ${h}h`;
}

function printHelp() {
  const lines = [
    'fr - local free-model auto-router (DeepSeek V4 Flash priority)',
    '',
    'Usage:',
    '  fr [options] <prompt...>',
    '  fr status',
    '  fr doctor',
    '  fr reset [route-id]',
    '  fr test [--route <pattern>] [--ds]',
    '',
    'Options:',
    '  --cwd, -C <dir>           Working directory for child CLI (default: cwd)',
    '  --prompt-file, -f <path>  Read UTF-8 prompt from file',
    '  --readonly, -r            Prepend strict read-only instruction',
    '  --ds, --deepseek-only     Only use deepseek-v4-flash family routes',
    '  --route, -m <pattern>     Match route id or model (bypasses cooldown)',
    '  --timeout, -t <sec>       Per-route timeout in seconds',
    '  --json                    Print structured JSON result to stdout',
    '  --help, -h                Show this help',
    '',
    `Config: ${CONFIG_PATH}`,
    `State:  ${STATE_PATH}`,
  ];
  process.stdout.write(lines.join('\n') + '\n');
}

function cmdStatus(config) {
  const today = getLocalDateStr();
  const state = loadState(today);
  const now = Date.now();
  process.stdout.write(`Date: ${today}\n`);
  process.stdout.write(`Config: ${CONFIG_PATH}\n`);
  process.stdout.write(`Routes (${config.routes.length}):\n`);
  config.routes.forEach((route, idx) => {
    const entry = state.routes[route.id];
    const okCount = entry ? entry.ok : 0;
    const failCount = entry ? entry.fail : 0;
    const rem = entry && entry.cooldownUntil > now ? entry.cooldownUntil - now : 0;
    let statusText = route.enabled ? formatRemaining(rem) : 'disabled';
    if (route.enabled && rem > 0 && entry && entry.lastErrorKind) {
      statusText += ` (${entry.lastErrorKind})`;
    }
    const idCol = route.id.padEnd(24);
    const modelCol = route.model.padEnd(34);
    process.stdout.write(
      `  ${idx + 1}. ${idCol} ${modelCol} ok=${okCount} fail=${failCount}  ${statusText}\n`
    );
  });
}

function cmdReset(routeId) {
  const today = getLocalDateStr();
  const state = loadState(today);
  if (routeId) {
    if (state.routes[routeId]) {
      state.routes[routeId].cooldownUntil = 0;
      state.routes[routeId].lastErrorKind = null;
      state.routes[routeId].lastError = null;
      saveState(state);
      process.stdout.write(`Reset cooldown for ${routeId}\n`);
    } else {
      process.stdout.write(`No active state for ${routeId}\n`);
    }
    return;
  }
  state.routes = {};
  saveState(state);
  process.stdout.write(`Reset all route states for ${today}\n`);
}

function parseFlags(argv) {
  const opts = {
    cwd: process.cwd(),
    promptFile: null,
    readonly: false,
    dsOnly: false,
    routePattern: null,
    timeoutSec: null,
    json: false,
    help: false,
    positionals: [],
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      opts.positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--readonly' || arg === '-r') {
      opts.readonly = true;
    } else if (arg === '--ds' || arg === '--deepseek-only') {
      opts.dsOnly = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--cwd' || arg === '-C') {
      opts.cwd = argv[++i];
    } else if (arg.startsWith('--cwd=')) {
      opts.cwd = arg.slice(6);
    } else if (arg === '--prompt-file' || arg === '-f') {
      opts.promptFile = argv[++i];
    } else if (arg.startsWith('--prompt-file=')) {
      opts.promptFile = arg.slice(14);
    } else if (arg === '--route' || arg === '-m') {
      opts.routePattern = argv[++i];
    } else if (arg.startsWith('--route=')) {
      opts.routePattern = arg.slice(8);
    } else if (arg === '--timeout' || arg === '-t') {
      opts.timeoutSec = Number(argv[++i]);
    } else if (arg.startsWith('--timeout=')) {
      opts.timeoutSec = Number(arg.slice(10));
    } else if (arg.startsWith('-') && opts.positionals.length === 0) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      opts.positionals.push(arg);
    }
  }

  return opts;
}

function cmdTest(config, opts) {
  let candidates = config.routes.filter((r) => r.enabled);
  if (opts.dsOnly) {
    candidates = candidates.filter((r) => r.family === 'deepseek-v4-flash');
  }
  if (opts.routePattern) {
    candidates = filterByRoutePattern(candidates, opts.routePattern);
  }
  if (candidates.length === 0) {
    process.stderr.write('[fr] No matching routes to test.\n');
    process.exit(1);
  }

  const timeoutSec = Number.isFinite(opts.timeoutSec) && opts.timeoutSec > 0 ? opts.timeoutSec : 30;
  let allOk = true;
  for (const route of candidates) {
    let r;
    try {
      r = invokeRoute(route, 'Reply ONLY with: OK', { cwd: opts.cwd, timeoutSec });
    } catch (err) {
      console.error('FAIL', route.id, err.message);
      allOk = false;
      continue;
    }
    const sec = (r.durationMs / 1000).toFixed(1);
    if (r.ok) {
      process.stdout.write(`PASS  ${route.id.padEnd(24)} ${route.model.padEnd(34)} ${sec}s  ${shortSnippet(r.cleanOut, 40)}\n`);
    } else {
      allOk = false;
      const info = classifyFailure(r.res, r.cleanOut, r.cleanErr, config);
      process.stdout.write(`FAIL  ${route.id.padEnd(24)} ${route.model.padEnd(34)} ${sec}s  [${info.kind}] ${info.reason}\n`);
    }
  }
  process.exit(allOk ? 0 : 1);
}

function runPrompt(config, opts) {
  let prompt = '';
  if (opts.promptFile) {
    prompt = fs.readFileSync(opts.promptFile, 'utf8');
  } else if (opts.positionals.length > 0) {
    prompt = opts.positionals.join(' ');
  } else if (!process.stdin.isTTY) {
    prompt = fs.readFileSync(0, 'utf8');
  }
  prompt = prompt.trim();
  if (!prompt) {
    printHelp();
    process.exit(1);
  }

  const finalPrompt = opts.readonly ? READONLY_PREFIX + prompt : prompt;
  const timeoutSec =
    Number.isFinite(opts.timeoutSec) && opts.timeoutSec > 0
      ? opts.timeoutSec
      : config.defaultTimeoutSec ?? 180;

  let candidates = config.routes.filter((r) => r.enabled);
  if (opts.dsOnly) {
    candidates = candidates.filter((r) => r.family === 'deepseek-v4-flash');
  }
  if (opts.routePattern) {
    candidates = filterByRoutePattern(candidates, opts.routePattern);
  }
  if (candidates.length === 0) {
    const msg = 'No matching enabled routes configured.';
    if (opts.json) {
      process.stdout.write(JSON.stringify({ ok: false, error: msg, attempts: [] }, null, 2) + '\n');
    } else {
      process.stderr.write(`[fr] ${msg}\n`);
    }
    process.exit(1);
  }

  const today = getLocalDateStr();
  const state = loadState(today);
  const now = Date.now();

  let queue;
  if (opts.routePattern) {
    queue = candidates;
  } else {
    const ready = [];
    const cooled = [];
    for (const r of candidates) {
      const entry = state.routes[r.id];
      if (entry && entry.cooldownUntil > now) {
        cooled.push({ route: r, entry });
      } else {
        ready.push(r);
      }
    }
    if (ready.length > 0) {
      for (const c of cooled) {
        process.stderr.write(
          `[fr] skip ${c.route.id}: ${formatRemaining(c.entry.cooldownUntil - now)} (${c.entry.lastErrorKind || 'cooldown'})\n`
        );
      }
      queue = ready;
    } else {
      const retryable = cooled
        .filter((c) => c.entry.lastErrorKind !== 'daily')
        .sort((a, b) => a.entry.cooldownUntil - b.entry.cooldownUntil)
        .map((c) => c.route);
      if (retryable.length === 0) {
        const msg = 'All matching routes exhausted today. Run `fr status` or `fr reset`.';
        if (opts.json) {
          process.stdout.write(JSON.stringify({ ok: false, error: msg, attempts: [] }, null, 2) + '\n');
        } else {
          process.stderr.write(`[fr] ${msg}\n`);
        }
        process.exit(1);
      }
      process.stderr.write('[fr] All routes in cooldown; retrying earliest-expiring non-daily route(s).\n');
      queue = retryable;
    }
  }

  const attempts = [];
  for (let i = 0; i < queue.length; i++) {
    const route = queue[i];
    const hasNext = i < queue.length - 1;
    let outcome;
    try {
      outcome = invokeRoute(route, finalPrompt, { cwd: opts.cwd, timeoutSec });
    } catch (err) {
      const entry = getRouteEntry(state, route.id);
      entry.fail += 1;
      entry.lastUsedAt = Date.now();
      entry.lastErrorKind = 'transient';
      entry.lastError = shortSnippet(err.message);
      entry.cooldownUntil = Date.now() + (config.transientCooldownMin ?? 3) * 60000;
      saveState(state);
      attempts.push({ route: route.id, model: route.model, ok: false, kind: 'transient', error: entry.lastError });
      process.stderr.write(
        `[fr] fail ${route.id}: ${entry.lastError}${hasNext ? ' -> trying next...' : ''}\n`
      );
      continue;
    }

    const entry = getRouteEntry(state, route.id);
    entry.lastUsedAt = Date.now();
    if (outcome.ok) {
      entry.ok += 1;
      entry.cooldownUntil = 0;
      entry.lastErrorKind = null;
      entry.lastError = null;
      saveState(state);
      attempts.push({
        route: route.id,
        model: route.model,
        ok: true,
        durationMs: outcome.durationMs,
      });
      if (opts.json) {
        process.stdout.write(
          JSON.stringify(
            {
              ok: true,
              route: route.id,
              tool: route.tool,
              model: route.model,
              durationMs: outcome.durationMs,
              output: outcome.cleanOut,
              attempts,
            },
            null,
            2
          ) + '\n'
        );
      } else {
        const sec = (outcome.durationMs / 1000).toFixed(1);
        process.stderr.write(`[fr] route=${route.id} model=${route.model} time=${sec}s\n`);
        process.stdout.write(outcome.cleanOut + '\n');
      }
      return;
    }

    const info = classifyFailure(outcome.res, outcome.cleanOut, outcome.cleanErr, config);
    entry.fail += 1;
    entry.cooldownUntil = info.cooldownUntil;
    entry.lastErrorKind = info.kind;
    entry.lastError = info.reason;
    saveState(state);
    attempts.push({
      route: route.id,
      model: route.model,
      ok: false,
      durationMs: outcome.durationMs,
      kind: info.kind,
      error: info.reason,
    });
    process.stderr.write(
      `[fr] fail ${route.id}: [${info.kind}] ${info.reason}${hasNext ? ' -> trying next...' : ''}\n`
    );
  }

  const msg = 'All attempted routes failed. Run `fr status` to inspect cooldowns.';
  if (opts.json) {
    process.stdout.write(JSON.stringify({ ok: false, error: msg, attempts }, null, 2) + '\n');
  } else {
    process.stderr.write(`[fr] ${msg}\n`);
  }
  process.exit(1);
}

function main() {
  const argv = process.argv.slice(2);
  const first = argv[0];

  if (first === '--help' || first === '-h' || first === 'help') {
    printHelp();
    return;
  }

  const config = loadConfig();
  if (first === 'doctor') {
    const clients = new Set(config.routes.filter(r => r.enabled).map(r => r.tool));
    if (!clients.size) { console.error('No enabled routes'); process.exitCode = 1; }
    for (const client of clients) {
      try { console.log('FOUND', client, resolveClient(client).at(-1)); }
      catch (err) { console.error(err.message); process.exitCode = 1; }
    }
    return;
  }

  if (first === 'status') {
    cmdStatus(config);
    return;
  }
  if (first === 'reset') {
    cmdReset(argv[1]);
    return;
  }

  if (process.env.FREE_ROUTER_ACTIVE === '1') {
    process.stderr.write('[fr] Recursion blocked (FREE_ROUTER_ACTIVE=1).\n');
    process.exit(2);
  }

  if (first === 'test') {
    const opts = parseFlags(argv.slice(1));
    if (opts.help) {
      printHelp();
      return;
    }
    cmdTest(config, opts);
    return;
  }

  const opts = parseFlags(argv);
  if (opts.help) {
    printHelp();
    return;
  }
  runPrompt(config, opts);
}

main();
