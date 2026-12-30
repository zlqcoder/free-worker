import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROUTER_DIR = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(ROUTER_DIR, 'config.json');
const STATE_PATH = path.join(ROUTER_DIR, 'state.json');

const OPT_OUT_RE =
  /(不用|别用|不要用|别走|不要走|禁用|跳过)\s*(fr|免费模型|免费路由|免费池|小模型)|直接用主力|不要委派/i;

const OPT_IN_RE =
  /(?:^|[\s，,。；;（(])fr(?=$|[\s，,。；;）)])|free-router|free-worker|免费模型|免费路由|免费池|deepseek\s*v?4|ds\s*v?4|省点?额度|用小模型|交给小模型/i;

const HIGH_RISK_RE =
  /删库|drop\s+table|truncate\s+table|rm\s+-rf|回滚|回退线上|线上部署|生产部署|发布生产|发版上线|改密钥|改密码|重置密码|权限变更|重启\s*tomcat|tomcat.*war|war\s*包发布/i;

const SHORT_CONFIRM_RE =
  /^(好|好的|可以|行|嗯|继续|谢谢|收到|明白|知道了|ok|okay|yes|no|sure|thanks)[!！。.？?\s]*$/i;

const CONCEPTUAL_START_RE =
  /^(为什么|为啥|啥是|什么是|怎么回事|区别是什么|介绍一下|解释一下|原理是什么)/;

const ACTIONABLE_VERB_RE =
  /导出|整理|脚本|单测|测试|修改|改一下|修一下|补|加个|新增|扫|查一下.*(代码|目录|日志|接口)|找一下/;

const BUCKET_RULES = [
  {
    category: 'script_chore',
    label: '一次性脚本/数据整理/机械任务',
    patterns: [
      /(导出|抓取|爬取|清洗|转换|批量处理|批量重命名|批量修改|汇总整理|统计并生成|整理成\s*(md|markdown|csv|json|xlsx|excel|表格|文档)|生成\s*(md|markdown|csv|json|xlsx|excel)\s*(文档|文件|报告|表格))/i,
      /(写|编写|生成|做)(一个|个|份)?.*(一次性|独立|临时|导出|清洗|统计|转换|处理)?\s*(python|py|node|js|mjs|ps1|powershell|shell|bash)?\s*脚本/i,
      /(补|写|加|补充|生成)(一下)?\s*(单元)?测试|单测|加注释|补注释|补充注释|类型标注|补类型|整理样板|样板代码|commit\s*message|提交说明|pr\s*描述|changelog/i,
    ],
  },
  {
    category: 'readonly_recon',
    label: '只读扫仓/定位/日志分析',
    patterns: [
      /(找一下|查一下|翻一下|扫一下|扫描|搜一下|定位一下|梳理一下|总结一下|分析一下).{0,24}(代码|仓库|目录|项目|接口|日报|日志|log|报错|配置|源码|模块|流程|结构|大文件)/i,
      /(分析|排查|梳理|总结).{0,16}(长日志|报错日志|异常日志|堆栈|stack\s*trace|大文件|陌生项目|陌生目录)/i,
      /只读扫仓|预侦查/i,
    ],
  },
  {
    category: 'small_edit',
    label: '局部小改动/单点修复',
    patterns: [
      /(小改|微调|改一下|改下|调一下|调下|修一下|修下|补一个|加一个|新增一个|加上|补上|替换一下|修正).{0,24}(文案|文字|样式|css|颜色|间距|边距|字段|日志|log|注释|类型|lint|报错|错误|警告|warning|变量|参数|按钮|标题|提示|校验|空值|判空|图标|配置|脚本|函数|方法)/i,
      /\b(fix|add|update|tweak)\b.{0,30}\b(typo|lint|type|comment|unit\s*test|test|log|style|css|label|field|script)\b/i,
    ],
  },
];

function parseClient(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--client' && argv[i + 1]) return argv[i + 1].toLowerCase();
    if (arg.startsWith('--client=')) return arg.slice(9).toLowerCase();
  }
  return 'antigravity';
}

function noopOutput(client) {
  return client === 'codex' ? { continue: true } : {};
}

function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function getLocalDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function readStdinJson() {
  if (process.stdin.isTTY) return {};
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function normalizePrompt(raw) {
  let text = String(raw || '');
  const userReqMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (userReqMatch) {
    text = userReqMatch[1];
  }
  text = text.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '');
  text = text.replace(/\[Image\s*#\d+\]/gi, '');
  text = text.replace(/^(?:orcaTabId|tabKind|orcaSessionId):.*$/gm, '');
  return text.trim();
}

function loadRouteAvailability() {
  const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  const enabledRoutes = Array.isArray(config.routes)
    ? config.routes.filter((r) => r && r.enabled && r.id)
    : [];
  if (enabledRoutes.length === 0) return null;

  const today = getLocalDateStr();
  let stateRoutes = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    if (parsed && parsed.date === today && parsed.routes && typeof parsed.routes === 'object') {
      stateRoutes = parsed.routes;
    }
  } catch {
    // Missing or unreadable state means no recorded cooldowns today.
  }

  const now = Date.now();
  const readyRoutes = enabledRoutes.filter((r) => {
    const entry = stateRoutes[r.id];
    return !(entry && entry.cooldownUntil > now);
  });
  const nonDailyRoutes = enabledRoutes.filter((r) => {
    const entry = stateRoutes[r.id];
    return !(entry && entry.cooldownUntil > now && entry.lastErrorKind === 'daily');
  });

  if (nonDailyRoutes.length === 0) return null;

  return {
    topRoute: (readyRoutes[0] || nonDailyRoutes[0]).id,
    readyCount: readyRoutes.length,
    totalCount: enabledRoutes.length,
  };
}

function classifyPrompt(text) {
  if (OPT_OUT_RE.test(text) || HIGH_RISK_RE.test(text)) return null;
  if (OPT_IN_RE.test(text)) {
    return [{ category: 'explicit', label: '显式指定免费路由' }];
  }
  if (HIGH_RISK_RE.test(text)) return null;

  if (SHORT_CONFIRM_RE.test(text)) return null;
  if (CONCEPTUAL_START_RE.test(text) && !ACTIONABLE_VERB_RE.test(text)) return null;

  const matched = [];
  for (const rule of BUCKET_RULES) {
    if (rule.patterns.some((re) => re.test(text))) {
      matched.push({ category: rule.category, label: rule.label });
    }
  }
  return matched.length > 0 ? matched : null;
}

function buildReminder(matches, availability, client) {
  const labels = matches.map(m => m.label).join('、');
  return '[free-router 自动触发提醒] ' + labels + '。候选路由 ' + availability.topRoute +
    '。仅在当前项目已授权第三方分流且任务无敏感信息时，遵循 free-worker 技能。请尊重用户的停用要求。';
}

async function main() {
  const client = parseClient(process.argv.slice(2));
  try {
    if (process.env.FREE_ROUTER_ACTIVE === '1') {
      emit(noopOutput(client));
      return;
    }

    const input = await readStdinJson();
    let rawPrompt = '';
    if (client === 'codex') {
      rawPrompt = input.prompt || '';
    } else {
      if (typeof input.invocationNum === 'number' && input.invocationNum !== 0) {
        emit({});
        return;
      }
      rawPrompt = input.lastUserInput || '';
      if (String(rawPrompt).trimStart().toLowerCase().startsWith('[plan review]')) {
        emit({});
        return;
      }
    }

    const text = normalizePrompt(rawPrompt);
    if (text.length < 4) {
      emit(noopOutput(client));
      return;
    }

    const availability = loadRouteAvailability();
    if (!availability) {
      emit(noopOutput(client));
      return;
    }

    const matches = classifyPrompt(text);
    if (!matches) {
      emit(noopOutput(client));
      return;
    }

    const message = buildReminder(matches, availability, client);
    if (client === 'codex') {
      emit({
        continue: true,
        hookSpecificOutput: {
          hookEventName: 'UserPromptSubmit',
          additionalContext: message,
        },
      });
    } else {
      emit({
        injectSteps: [
          {
            systemMessage: {
              systemMessage: message,
            },
          },
        ],
      });
    }
  } catch {
    emit(noopOutput(client));
  }
}

await main();
