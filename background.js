function p(obj, method, ...args) {
  return new Promise((resolve, reject) => {
    try {
      const ret = obj[method](...args, (result) => {
        const err = chrome.runtime.lastError;
        if (err) reject(err); else resolve(result);
      });
      if (ret && typeof ret.then === "function") ret.then(resolve, reject);
    } catch (e) {
      reject(e);
    }
  });
}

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

function parseList(value, fallback) {
  if (!value || typeof value !== "string") return fallback.slice();
  const list = value.split(",").map(s => s.trim()).filter(Boolean);
  return list.length ? list : fallback.slice();
}

function corsRuleIds() {
  return Array.from(
    { length: CORS_RULE_ID_MAX - CORS_RULE_ID_BASE + 1 },
    (_, i) => CORS_RULE_ID_BASE + i
  );
}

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

  const initiators = parseList(config.initiators, DEFAULT_INITIATORS);
  const extraHeaders = parseList(config.extraHeaders, []);
  const exposeHeaders = parseList(config.exposeHeaders, []);
  const allowHeaders = Array.from(new Set([...DEFAULT_ALLOW_HEADERS, ...extraHeaders])).join(", ");

  const buildHeaders = (origin) => {
    const headers = [
      { header: "Access-Control-Allow-Origin", operation: "set", value: origin },
      { header: "Access-Control-Allow-Methods", operation: "set", value: DEFAULT_METHODS },
      { header: "Access-Control-Allow-Headers", operation: "set", value: allowHeaders },
      { header: "Access-Control-Max-Age", operation: "set", value: "86400" },
      { header: "Vary", operation: "append", value: "Origin" }
    ];
    if (!isWildcard) {
      headers.push({ header: "Access-Control-Allow-Credentials", operation: "set", value: "true" });
    }
    if (exposeHeaders.length) {
      headers.push({
        header: "Access-Control-Expose-Headers",
        operation: "set",
        value: exposeHeaders.join(", ")
      });
    }
    return headers;
  };

  const addRules = origins.map((origin, idx) => ({
    id: CORS_RULE_ID_BASE + idx,
    priority: 1,
    action: { type: "modifyHeaders", responseHeaders: buildHeaders(origin) },
    condition: {
      initiatorDomains: initiators,
      resourceTypes: ["xmlhttprequest"]
    }
  }));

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
      r => r.id >= CORS_RULE_ID_BASE && r.id <= CORS_RULE_ID_MAX
    );
    if (!corsRules.length) return { active: false, count: 0, error: corsLastError };
    const details = corsRules.map(r => {
      const headers = r.action?.responseHeaders || [];
      const origin = headers.find(h => h.header === "Access-Control-Allow-Origin")?.value || "";
      const allowCred = headers.find(h => h.header === "Access-Control-Allow-Credentials")?.value || "";
      return {
        origin,
        credentials: allowCred === "true",
        initiators: r.condition?.initiatorDomains || []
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
      func: (scriptCode) => {
        new Function(scriptCode)();
      },
      args: [code]
    });
    scriptStatusByTab.set(tabId, {
      ...(scriptStatusByTab.get(tabId) || {}),
      [id]: { ok: true, name }
    });
    return { ok: true };
  } catch (e) {
    scriptStatusByTab.set(tabId, {
      ...(scriptStatusByTab.get(tabId) || {}),
      [id]: { ok: false, name, error: String(e) }
    });
    return { ok: false, error: String(e) };
  }
}

async function getTabIdFromSender(sender) {
  return sender.tab?.id ?? null;
}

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

  const hasSidePanel =
    chrome.sidePanel && typeof chrome.sidePanel.setPanelBehavior === "function";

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

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const data = await p(chrome.storage.local, "get", [
      "corsEnabled", "corsTarget", "corsInitiators", "corsExtraHeaders", "corsExposeHeaders"
    ]);
    if (data.corsEnabled) {
      try {
        await setCorsRule(true, {
          origin: data.corsTarget || "http://localhost:3000",
          initiators: data.corsInitiators || "",
          extraHeaders: data.corsExtraHeaders || "",
          exposeHeaders: data.corsExposeHeaders || ""
        });
      } catch (e) {
        corsLastError = String(e);
        await p(chrome.storage.local, "set", { corsEnabled: false });
      }
    }
  } catch (e) {
    console.warn("[PageForge] 恢复跨域规则失败:", e);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  scriptStatusByTab.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    scriptStatusByTab.delete(tabId);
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
              exposeHeaders: msg.exposeHeaders
            });
            sendResponse({ ok: true });
          } catch (e) {
            corsLastError = String(e);
            sendResponse({ ok: false, error: String(e) });
          }
          break;

        case "GET_CORS_STATUS": {
          const status = await getCorsRuleStatus();
          sendResponse({ ok: true, ...status });
          break;
        }

        case "INJECT_SCRIPT": {
          const tabId = await getTabIdFromSender(sender);
          if (!tabId) { sendResponse({ ok: false, error: "no tab" }); break; }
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