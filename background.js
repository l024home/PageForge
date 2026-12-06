importScripts("shared.js");

const { p, STORAGE_KEYS, DEFAULTS } = self.PF;

const CORS_RULE_ID_BASE = 1;
const CORS_RULE_ID_MAX = 20;
const DEFAULT_INITIATORS = ["localhost", "127.0.0.1"];
const DEFAULT_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
const DEFAULT_ALLOW_HEADERS = [
  "Content-Type",
  "Authorization",
  "X-Requested-With",
  "Accept",
  "Origin",
  "X-CSRF-Token"
];

const scriptStatusByTab = new Map();
let corsLastError = null;
const SESSION_STATUS_KEY = "scriptStatusByTab";

async function persistScriptStatus() {
  try {
    const obj = {};
    for (const [tabId, status] of scriptStatusByTab) obj[tabId] = status;
    await p(chrome.storage.session, "set", { [SESSION_STATUS_KEY]: obj });
  } catch {}
}

async function restoreScriptStatus() {
  try {
    const data = await p(chrome.storage.session, "get", SESSION_STATUS_KEY);
    const obj = data[SESSION_STATUS_KEY] || {};
    for (const [tabId, status] of Object.entries(obj)) {
      scriptStatusByTab.set(Number(tabId), status);
    }
  } catch {}
}

function parseList(value, fallback) {
  if (!value || typeof value !== "string") return fallback.slice();
  const list = value.split(",").map((s) => s.trim()).filter(Boolean);
  return list.length ? list : fallback.slice();
}

function corsRuleIds() {
  return Array.from(
    { length: CORS_RULE_ID_MAX - CORS_RULE_ID_BASE + 1 },
    (_, i) => CORS_RULE_ID_BASE + i
  );
}

// ---------- 核心：重写 setCorsRule ----------
async function setCorsRule(enabled, config = {}) {
  const removeRuleIds = corsRuleIds();

  if (!enabled) {
    await p(chrome.declarativeNetRequest, "updateDynamicRules", { removeRuleIds });
    corsLastError = null;
    return;
  }

  const rawOrigins = parseList(config.origin, ["http://localhost:3000"]);
  const isWildcard = rawOrigins.includes("*");
  const origins = isWildcard ? ["*"] : rawOrigins;
  if (origins.length > CORS_RULE_ID_MAX) {
    throw new Error(`最多支持 ${CORS_RULE_ID_MAX} 个目标 Origin`);
  }

  const extraHeaders = parseList(config.extraHeaders, []);
  const exposeHeaders = parseList(config.exposeHeaders, []);
  const allowHeaders = Array.from(new Set([...DEFAULT_ALLOW_HEADERS, ...extraHeaders])).join(", ");
  // 目标 API 域名（可选）：留空 = 所有请求都改；填写则只对匹配的 URL 生效
  const targetDomains = parseList(config.targetDomains, []);

  // 每个允许的 Origin 建一条规则，规则内 Allow-Origin 设为该 Origin。
  // 注意：不使用 initiatorDomains —— 因为它限制的是"发起方"，匹配失败率高。
  // 改为通过 urlFilter 限制目标 API 域名（可选），或全局生效。
  const addRules = origins.map((origin, idx) => {
    const headers = [
      { header: "Access-Control-Allow-Origin", operation: "set", value: origin },
      { header: "Access-Control-Allow-Methods", operation: "set", value: DEFAULT_METHODS },
      { header: "Access-Control-Allow-Headers", operation: "set", value: allowHeaders },
      { header: "Access-Control-Max-Age", operation: "set", value: "86400" },
      { header: "Vary", operation: "set", value: "Origin" }
    ];
    // 通配符 * 时不能带 credentials（浏览器规范）
    if (!isWildcard) {
      headers.push({ header: "Access-Control-Allow-Credentials", operation: "set", value: "true" });
    }
    if (exposeHeaders.length) {
      headers.push({
        header: "Access-Control-Expose-Headers",
        operation: "set",
        value: exposeHeaders.join(", ")
      });
    } else {
      // 未配置时也放行常见自定义头，避免前端读不到
      headers.push({ header: "Access-Control-Expose-Headers", operation: "set", value: "*" });
    }

    // 条件：覆盖预检和实际请求
    const condition = {
      // xmlhttprequest 覆盖 fetch/XHR 实际请求；
      // other 覆盖部分浏览器下被归类的预检 OPTIONS
      resourceTypes: ["xmlhttprequest", "other"]
    };
    if (targetDomains.length) {
      condition.requestDomains = targetDomains;
    }

    return {
      id: CORS_RULE_ID_BASE + idx,
      priority: 1,
      action: { type: "modifyHeaders", responseHeaders: headers },
      condition
    };
  });

  await p(chrome.declarativeNetRequest, "updateDynamicRules", {
    removeRuleIds,
    addRules
  });
  corsLastError = null;
}

async function getCorsRuleStatus() {
  try {
    const rules = await p(chrome.declarativeNetRequest, "getDynamicRules");
    const corsRules = (rules || []).filter(
      (r) => r.id >= CORS_RULE_ID_BASE && r.id <= CORS_RULE_ID_MAX
    );
    if (!corsRules.length) return { active: false, count: 0, error: corsLastError };
    const details = corsRules.map((r) => {
      const headers = r.action?.responseHeaders || [];
      const origin = headers.find((h) => h.header === "Access-Control-Allow-Origin")?.value || "";
      const allowCred = headers.find((h) => h.header === "Access-Control-Allow-Credentials")?.value || "";
      return {
        origin,
        credentials: allowCred === "true",
        targetDomains: r.condition?.requestDomains || [],
        resourceTypes: r.condition?.resourceTypes || []
      };
    });
    return { active: true, count: corsRules.length, details, error: corsLastError };
  } catch (e) {
    return { active: false, count: 0, error: String(e) };
  }
}

async function injectScriptInMain(tabId, code, id, name) {
  try {
    await p(chrome.scripting, "executeScript", {
      target: { tabId },
      world: "MAIN",
      func: (scriptCode) => { new Function(scriptCode)(); },
      args: [code]
    });
    scriptStatusByTab.set(tabId, {
      ...(scriptStatusByTab.get(tabId) || {}),
      [id]: { ok: true, name }
    });
    persistScriptStatus();
    return { ok: true };
  } catch (e) {
    scriptStatusByTab.set(tabId, {
      ...(scriptStatusByTab.get(tabId) || {}),
      [id]: { ok: false, name, error: String(e) }
    });
    persistScriptStatus();
    return { ok: false, error: String(e) };
  }
}

async function getTabIdFromSender(sender) {
  return sender.tab?.id ?? null;
}

// ---------- 面板行为 ----------
let panelBehaviorReady = false;
let fallbackRegistered = false;

function registerTabFallback() {
  if (fallbackRegistered) return;
  fallbackRegistered = true;
  if (chrome.action?.onClicked) {
    chrome.action.onClicked.addListener(() => {
      chrome.tabs.create({ url: chrome.runtime.getURL("ui/panel.html") });
    });
  }
}

async function initPanelBehavior() {
  if (panelBehaviorReady) return;
  panelBehaviorReady = true;
  const hasSidePanel = chrome.sidePanel && typeof chrome.sidePanel.setPanelBehavior === "function";
  if (hasSidePanel) {
    try {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
      return;
    } catch (e) {
      console.warn("[PageForge] setPanelBehavior 失败，退化为标签页打开:", e);
    }
  } else {
    console.warn("[PageForge] 当前环境不支持 sidePanel API，退化为标签页打开");
  }
  registerTabFallback();
}

initPanelBehavior();

// ---------- 启动一致性校验 ----------
async function reconcileCorsState() {
  try {
    const data = await p(chrome.storage.local, "get", [
      STORAGE_KEYS.corsEnabled,
      STORAGE_KEYS.corsTarget,
      STORAGE_KEYS.corsInitiators,
      STORAGE_KEYS.corsExtraHeaders,
      STORAGE_KEYS.corsExposeHeaders,
      STORAGE_KEYS.corsTargetDomains
    ]);
    const enabled = !!data[STORAGE_KEYS.corsEnabled];
    if (!enabled) return;

    const status = await getCorsRuleStatus();
    if (!status.active) {
      await p(chrome.storage.local, "set", { [STORAGE_KEYS.corsEnabled]: false });
      console.warn("[PageForge] CORS 状态不一致，已重置为未启用");
      return;
    }
    try {
      await setCorsRule(true, {
        origin: data[STORAGE_KEYS.corsTarget] || DEFAULTS.corsTarget,
        initiators: data[STORAGE_KEYS.corsInitiators] || "",
        extraHeaders: data[STORAGE_KEYS.corsExtraHeaders] || "",
        exposeHeaders: data[STORAGE_KEYS.corsExposeHeaders] || "",
        targetDomains: data[STORAGE_KEYS.corsTargetDomains] || ""
      });
    } catch (e) {
      corsLastError = String(e);
      await p(chrome.storage.local, "set", { [STORAGE_KEYS.corsEnabled]: false });
    }
  } catch (e) {
    console.warn("[PageForge] reconcileCorsState 失败:", e);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await restoreScriptStatus();
  await reconcileCorsState();
});

chrome.runtime.onStartup.addListener(async () => {
  await restoreScriptStatus();
  await reconcileCorsState();
});

restoreScriptStatus();
reconcileCorsState();

chrome.tabs.onRemoved.addListener((tabId) => {
  scriptStatusByTab.delete(tabId);
  persistScriptStatus();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    scriptStatusByTab.delete(tabId);
    persistScriptStatus();
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      switch (msg.type) {
        case "SET_CORS":
          try {
            await setCorsRule(msg.enabled, {
              origin: msg.origin,
              initiators: msg.initiators,
              extraHeaders: msg.extraHeaders,
              exposeHeaders: msg.exposeHeaders,
              targetDomains: msg.targetDomains
            });
            sendResponse({ ok: true });
          } catch (e) {
            corsLastError = String(e);
            sendResponse({ ok: false, error: String(e) });
          }
          break;

        case "SET_CORS_FROM_IMPORT": {
          try {
            await setCorsRule(!!msg.enabled, {
              origin: msg.origin,
              initiators: msg.initiators,
              extraHeaders: msg.extraHeaders,
              exposeHeaders: msg.exposeHeaders,
              targetDomains: msg.targetDomains
            });
            sendResponse({ ok: true });
          } catch (e) {
            corsLastError = String(e);
            sendResponse({ ok: false, error: String(e) });
          }
          break;
        }

        case "GET_CORS_STATUS": {
          const status = await getCorsRuleStatus();
          sendResponse({ ok: true, ...status });
          break;
        }

        case "INJECT_SCRIPT": {
          const tabId = await getTabIdFromSender(sender);
          if (!tabId) {
            sendResponse({ ok: false, error: "no tab" });
            break;
          }
          const result = await injectScriptInMain(tabId, msg.code, msg.id, msg.name);
          sendResponse(result);
          break;
        }

        case "SCRIPT_ERROR": {
          const tabId = await getTabIdFromSender(sender);
          if (tabId) {
            scriptStatusByTab.set(tabId, {
              ...(scriptStatusByTab.get(tabId) || {}),
              [msg.id]: { ok: false, name: msg.name, error: msg.error }
            });
            persistScriptStatus();
          }
          sendResponse({ ok: true });
          break;
        }

        case "GET_SCRIPT_STATUS": {
          const tabId = msg.tabId;
          sendResponse({ ok: true, status: scriptStatusByTab.get(tabId) || {} });
          break;
        }

        case "GET_TAB_INFO":
          sendResponse({ url: sender.tab?.url || "" });
          break;

        default:
          sendResponse({ ok: false, error: "unknown message" });
      }
    } catch (e) {
      sendResponse({ ok: false, error: String(e) });
    }
  })();
  return true;
});