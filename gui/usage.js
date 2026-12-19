"use strict";

// Pure data and formatting helpers shared by the home card, titlebar item and dialog.
// Keep every display surface deriving from the same `derive()` result so numbers,
// thresholds, wording and colours always agree.

const WINDOW_ORDER = ["rolling", "weekly", "monthly"];

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function isNum(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseMeter(raw) {
  if (!isRecord(raw)) return null;
  if (!isNum(raw.percent) || typeof raw.limited !== "boolean" || !isNum(raw.resetsAt)) return null;
  return {
    percent: clamp(raw.percent, 0, 100),
    limited: raw.limited,
    resetsAt: raw.resetsAt,
  };
}

function parseBudgetModel(raw) {
  if (!isRecord(raw)) return null;
  if (typeof raw.providerID !== "string" || typeof raw.modelID !== "string" || typeof raw.name !== "string") {
    return null;
  }
  return {
    providerID: raw.providerID,
    modelID: raw.modelID,
    name: raw.name,
    ...(isNum(raw.spent) ? { spent: raw.spent } : {}),
  };
}

function parseBudget(raw) {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== "string" || !isNum(raw.limit) || !isNum(raw.spent)) return null;
  if (typeof raw.scope !== "string" || typeof raw.per !== "string" || typeof raw.coverage !== "string") {
    return null;
  }
  if (!Array.isArray(raw.models) || !raw.models.every((item) => parseBudgetModel(item) !== null)) return null;
  if (!Array.isArray(raw.vendors) || !raw.vendors.every((item) => typeof item === "string")) return null;
  if (!isNum(raw.resetsAt)) return null;
  return {
    id: raw.id,
    limit: raw.limit,
    spent: raw.spent,
    scope: raw.scope,
    per: raw.per,
    coverage: raw.coverage,
    models: raw.models.map(parseBudgetModel),
    vendors: raw.vendors.slice(),
    ...(isNum(raw.inputPriceAtLeast) ? { inputPriceAtLeast: raw.inputPriceAtLeast } : {}),
    picked: raw.picked === true,
    shared: raw.shared === true,
    resetsAt: raw.resetsAt,
  };
}

/**
 * Parses the server response of `GET /api/experimental/usage/limits`.
 * Returns `{ kind: "signed-out" }` when the workspace is not signed in to
 * OpenCode Console, or `{ kind: "ok", info }` with a validated snapshot.
 * Throws when the payload has an unexpected shape.
 */
function parseLimits(body) {
  if (!isRecord(body) || !("data" in body)) {
    throw new Error("unexpected usage response");
  }
  const data = body.data;
  if (data === null) return { kind: "signed-out" };
  if (!isRecord(data)) throw new Error("unexpected usage data");

  const workspace = data.workspace;
  if (!isRecord(workspace) || typeof workspace.id !== "string" || typeof workspace.usageURL !== "string") {
    throw new Error("unexpected workspace data");
  }
  if (workspace.name != null && typeof workspace.name !== "string") {
    throw new Error("unexpected workspace name");
  }

  let go = null;
  if (data.go != null) {
    if (!isRecord(data.go)) throw new Error("unexpected Go usage data");
    const meters = {};
    for (const key of WINDOW_ORDER) {
      const meter = parseMeter(data.go[key]);
      if (!meter) throw new Error(`unexpected ${key} usage data`);
      meters[key] = meter;
    }
    go = meters;
  }

  if (!Array.isArray(data.budgets)) throw new Error("unexpected budgets data");
  const budgets = [];
  for (const item of data.budgets) {
    const budget = parseBudget(item);
    if (!budget) throw new Error("unexpected budget entry");
    budgets.push(budget);
  }

  return {
    kind: "ok",
    info: {
      workspace: {
        id: workspace.id,
        ...(workspace.name ? { name: workspace.name } : {}),
        usageURL: workspace.usageURL,
      },
      go,
      budgets,
    },
  };
}

function levelFor(remaining, limited) {
  if (limited || remaining <= 0) return "empty";
  if (remaining <= 10) return "danger";
  if (remaining <= 25) return "warning";
  return "normal";
}

function levelRank(level) {
  if (level === "empty" || level === "danger") return 2;
  if (level === "warning") return 1;
  return 0;
}

function severity(level) {
  if (level === "empty") return "danger";
  if (level === "danger") return "danger";
  if (level === "warning") return "warning";
  return "normal";
}

function windowLabel(key, zh) {
  if (key === "rolling") return zh ? "5 小时" : "5-hour";
  if (key === "weekly") return zh ? "每周" : "Weekly";
  return zh ? "每月" : "Monthly";
}

function windowShort(key, zh) {
  if (key === "rolling") return "5h";
  if (key === "weekly") return zh ? "周" : "wk";
  return zh ? "月" : "mo";
}

function statusLabel(level, zh) {
  if (level === "empty") return zh ? "已用尽" : "Used up";
  if (level === "danger") return zh ? "紧张" : "Tight";
  if (level === "warning") return zh ? "偏低" : "Low";
  return zh ? "充足" : "Healthy";
}

function deriveWindows(go, zh) {
  if (!go) return [];
  const out = [];
  for (const key of WINDOW_ORDER) {
    const meter = go[key];
    if (!meter) continue;
    // One rounding step feeds both figures, so used + remaining always equals 100.
    const used = meter.limited ? 100 : clamp(Math.round(meter.percent), 0, 100);
    const remaining = meter.limited ? 0 : 100 - used;
    const level = levelFor(remaining, meter.limited);
    out.push({
      key,
      label: windowLabel(key, zh),
      short: windowShort(key, zh),
      used,
      remaining,
      limited: meter.limited,
      resetsAt: meter.resetsAt,
      level,
      status: statusLabel(level, zh),
    });
  }
  return out;
}

function budgetLabel(budget, zh) {
  const scope = budget.scope === "each" ? (zh ? "仅你" : "Only you") : zh ? "共享" : "Shared";
  const per = budget.per === "model" ? (zh ? "按模型" : "per model") : zh ? "合计" : "total";
  let coverage;
  if (budget.coverage === "all") {
    coverage = zh ? "全部模型" : "All models";
  } else {
    const names = budget.models.map((item) => item.name).filter(Boolean);
    if (names.length > 2) {
      coverage = zh
        ? `${names.slice(0, 2).join("、")} 等 ${names.length} 个模型`
        : `${names.slice(0, 2).join(", ")} +${names.length - 2} more`;
    } else if (names.length > 0) {
      coverage = names.join(zh ? "、" : ", ");
    } else if (budget.vendors.length > 0) {
      coverage = zh ? `${budget.vendors.join("、")} 模型` : `${budget.vendors.join(", ")} models`;
    } else {
      coverage = zh ? "指定模型" : "selected models";
    }
  }
  return `${scope} · ${per} · ${coverage}`;
}

function deriveBudgets(budgets, zh) {
  return budgets.map((budget) => {
    const left = Math.max(0, budget.limit - budget.spent);
    const reached = budget.spent >= budget.limit;
    const remaining = reached || budget.limit <= 0 ? 0 : clamp(Math.round((left / budget.limit) * 100), 0, 100);
    const level = levelFor(remaining, reached);
    return {
      id: budget.id,
      label: budgetLabel(budget, zh),
      limit: budget.limit,
      spent: budget.spent,
      left,
      remaining,
      resetsAt: budget.resetsAt,
      level,
      status: statusLabel(level, zh),
    };
  });
}

function pickWorst(items) {
  let worst = null;
  for (const item of items) {
    if (!worst) {
      worst = item;
      continue;
    }
    const rank = levelRank(item.level) - levelRank(worst.level);
    if (rank > 0 || (rank === 0 && item.remaining < worst.remaining)) worst = item;
  }
  return worst;
}

/** Builds every display value from one snapshot. */
function derive(info, zh) {
  const windows = deriveWindows(info && info.go, zh);
  const budgets = deriveBudgets((info && info.budgets) || [], zh);
  const worstWindow = pickWorst(windows);
  const worstBudget = pickWorst(budgets);
  const overall = pickWorst([worstWindow, worstBudget].filter(Boolean));
  return {
    workspace: info && info.workspace ? info.workspace : { id: "", usageURL: "" },
    windows,
    budgets,
    worstWindow,
    worstBudget,
    overall,
    severity: overall ? severity(overall.level) : "normal",
  };
}

function pad2(value) {
  return value < 10 ? `0${value}` : String(value);
}

function clockText(ms) {
  const date = new Date(ms);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/**
 * "today 17:51" / "Dec 21, 08:00" / "Jan 17, 2027, 01:56" in local time.
 * Pass `includeYear = false` for compact tiles, where the countdown already
 * conveys how far away the reset is.
 */
function formatReset(resetsAt, now, zh, includeYear) {
  const withYear = includeYear !== false;
  const date = new Date(resetsAt);
  const today = startOfDay(new Date(now));
  const day = startOfDay(date);
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const dayDiff = Math.round((day - today) / 86400000);
  if (dayDiff === 0) return zh ? `今天 ${time}` : `${time} today`;
  if (dayDiff === 1) return zh ? `明天 ${time}` : `${time} tomorrow`;
  const month = date.getMonth() + 1;
  const dayOfMonth = date.getDate();
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  if (zh) {
    const datePart =
      sameYear || !withYear
        ? `${month}月${dayOfMonth}日`
        : `${date.getFullYear()}年${month}月${dayOfMonth}日`;
    return `${datePart} ${time}`;
  }
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return sameYear || !withYear
    ? `${months[date.getMonth()]} ${dayOfMonth}, ${time}`
    : `${months[date.getMonth()]} ${dayOfMonth}, ${date.getFullYear()}, ${time}`;
}

/** "3 小时 30 分" / "3h 30m" for the time left until reset. */
function formatDuration(resetsAt, now, zh) {
  const diff = Math.max(0, resetsAt - now);
  const totalMinutes = Math.floor(diff / 60000);
  if (diff <= 0 || totalMinutes < 1) return zh ? "不到 1 分钟" : "<1m";
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    if (zh) return hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`;
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    if (zh) return minutes > 0 ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`;
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return zh ? `${minutes} 分钟` : `${minutes}m`;
}

function formatMoney(value) {
  if (!isNum(value)) return "$0";
  if (value > 0 && value < 0.01) return "<$0.01";
  const rounded = Math.round(value * 100) / 100;
  const whole = Math.abs(rounded - Math.round(rounded)) < 1e-9;
  return `$${whole ? String(Math.round(rounded)) : rounded.toFixed(2)}`;
}

/** The window with the smallest remaining percentage. Ties keep rolling → weekly → monthly order. */
function limitingWindow(model) {
  if (!model || !model.windows || model.windows.length === 0) return null;
  let pick = model.windows[0];
  for (const item of model.windows) {
    if (item.remaining < pick.remaining) pick = item;
  }
  return pick;
}

/** Compact capsule label: whichever window currently has the smallest remaining share. */
function pillLabel(model, zh) {
  const limiting = limitingWindow(model);
  if (!limiting) return null;
  return `${limiting.short} ${limiting.remaining}%`;
}

/** Compact reset stamp for the hover tooltip: "D/M HH:mm" (e.g. 19/12 12:00). */
function compactReset(ms) {
  const date = new Date(ms);
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  return `${date.getDate()}/${date.getMonth() + 1} ${time}`;
}

/** Hover text for the capsule: one ultra-concise line per window, separated by full-width
 *  bars: "short label ｜ remaining% ｜ D/M HH:mm ↻" (e.g. "5h ｜ 70% ｜ 19/12 12:00 ↻").
 *  Newline-separated so the host's native hover tooltip renders each window on its own row.
 *  The tooltip uses a proportional font, so labels/percentages are padded with thin/hair
 *  and figure spaces to keep both ｜ columns vertically aligned on every row. */
function pillHelp(model, state, zh) {
  const lines = [];
  for (const item of model.windows) {
    // Column 1 target: "5h" (zh) / "mo" (en, the widest short label).
    let label = item.short;
    if (zh) {
      if (item.key !== "rolling") label += "\u2009\u200a"; // 周 / 月 need thin + hair space
    } else if (item.key === "rolling") {
      label += "\u2009\u200a"; // 5h -> mo width
    } else if (item.key === "weekly") {
      label += "\u200a"; // wk -> mo width
    }
    // Column 2: U+2007 FIGURE SPACE equals one tabular digit, so 1-2 digit values match
    // the width of "100%" and the second ｜ stays aligned.
    const digits = String(item.remaining).length;
    const pctPad = digits >= 3 ? "" : "\u2007".repeat(3 - digits);
    lines.push(`${label} ｜ ${item.remaining}%${pctPad} ｜ ${compactReset(item.resetsAt)} ↻`);
  }
  for (const budget of model.budgets) {
    lines.push(
      zh
        ? `${budget.label} · 剩余 ${formatMoney(budget.left)}`
        : `${budget.label} · ${formatMoney(budget.left)} left`,
    );
  }
  if (state.stale) lines.push(zh ? "可能过期" : "may be stale");
  return lines.join("\n");
}

const STRINGS = {
  zh: {
    cardTitle: "OpenCode Go 剩余额度",
    sidebarTitle: "OpenCode Go",
    workspace: "工作区",
    signedIn: "已连接 OpenCode Console",
    loading: "正在读取工作区额度…",
    signedOutTitle: "登录 OpenCode Console 后查看额度",
    signedOutBody: "在输入框输入 /connect 连接账号，连接后这里的额度会自动刷新。",
    errorTitle: "额度加载失败",
    errorBody: "无法从 OpenCode 服务读取额度，请检查服务器连接后重试。",
    noGo: "当前工作区没有返回 OpenCode Go 额度。",
    retry: "重试",
    refresh: "刷新",
    details: "查看详情",
    refreshing: "正在刷新…",
    live: "实时同步",
    staleShort: "数据可能过期",
    notConnected: "未连接账号",
    serverUnavailable: "服务不可用",
    updated: (clock) => `更新于 ${clock} · 每 60 秒自动刷新`,
    updatedShort: (clock) => `更新于 ${clock}`,
    stale: (clock) => `更新失败 · 仍显示 ${clock} 的数据`,
    staleShort: "更新失败",
    workspaceLine: (name) => `工作区：${name}`,
    available: "可用",
    used: (n) => `已用 ${n}%`,
    resetAt: (text) => `重置 ${text}`,
    resetsIn: (text) => `${text}后重置`,
    resetSummary: (reset, duration) => `重置 ${reset} · ${duration}后重置`,
    budgetsInline: (n) => `另有 ${n} 项 Console 预算`,
    bannerWarning: (label, remaining, reset) => `${label}剩余 ${remaining}%，将于 ${reset} 重置`,
    bannerDanger: (label, reset) => `${label}额度已用尽，将于 ${reset} 重置`,
    budgets: "Console 预算",
    budgetUsed: (spent, limit) => `已用 ${formatMoney(spent)} / ${formatMoney(limit)}`,
    budgetLeft: (left) => `剩余 ${formatMoney(left)}`,
    moreBudgets: (n) => `另有 ${n} 项预算，请在「查看详情」中查看`,
    dialogTitle: "OpenCode Go 额度",
    footerNote: "数据来自 OpenCode 服务",
  },
  en: {
    cardTitle: "OpenCode Go remaining quota",
    sidebarTitle: "OpenCode Go",
    workspace: "Workspace",
    signedIn: "Connected to OpenCode Console",
    loading: "Reading workspace quota…",
    signedOutTitle: "Sign in to OpenCode Console to see quota",
    signedOutBody: "Type /connect in the composer to connect an account. Quota appears here automatically once connected.",
    errorTitle: "Couldn't load quota",
    errorBody: "The OpenCode server didn't return usage limits. Check the server connection and try again.",
    noGo: "This workspace returned no OpenCode Go allowance.",
    retry: "Retry",
    refresh: "Refresh",
    details: "View details",
    refreshing: "Refreshing…",
    live: "Live",
    staleShort: "May be stale",
    notConnected: "Not connected",
    serverUnavailable: "Server unavailable",
    updated: (clock) => `Updated ${clock} · refreshes every 60s`,
    updatedShort: (clock) => `Updated ${clock}`,
    stale: (clock) => `Update failed · showing data from ${clock}`,
    staleShort: "Update failed",
    workspaceLine: (name) => `Workspace: ${name}`,
    available: "left",
    used: (n) => `${n}% used`,
    resetAt: (text) => `Resets ${text}`,
    resetsIn: (text) => `Resets in ${text}`,
    resetSummary: (reset, duration) => `Resets ${reset} · in ${duration}`,
    budgetsInline: (n) => `+${n} Console budget${n === 1 ? "" : "s"}`,
    bannerWarning: (label, remaining, reset) => `${label} has ${remaining}% left. Resets ${reset}.`,
    bannerDanger: (label, reset) => `${label} quota is used up. Resets ${reset}.`,
    budgets: "Console budgets",
    budgetUsed: (spent, limit) => `${formatMoney(spent)} spent of ${formatMoney(limit)}`,
    budgetLeft: (left) => `${formatMoney(left)} left`,
    moreBudgets: (n) => `+${n} more budget${n === 1 ? "" : "s"} in View details`,
    dialogTitle: "OpenCode Go usage",
    footerNote: "Data from the OpenCode server",
  },
};

function strings(zh) {
  return zh ? STRINGS.zh : STRINGS.en;
}

module.exports = {
  WINDOW_ORDER,
  parseLimits,
  derive,
  formatReset,
  formatDuration,
  formatMoney,
  clockText,
  limitingWindow,
  pillLabel,
  pillHelp,
  strings,
};
