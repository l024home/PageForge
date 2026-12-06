// content.js — 在页面中应用样式、请求脚本注入、监听 SPA 导航
// shared.js 已由 manifest content_scripts 在本文件之前注入

const { p } = self.PF;

// ---------- URL 匹配 ----------
function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchPattern(url, pattern) {
  if (!pattern || pattern.trim() === "") return true;
  const raw = pattern.trim();
  if (raw === "*") return true;

  let testUrl = url;
  let regexStr;

  if (raw.startsWith("/")) {
    try {
      const u = new URL(url);
      testUrl = u.pathname + u.search;
    } catch {
      testUrl = url;
    }
    regexStr = raw;
  } else if (raw.includes("://")) {
    regexStr = raw;
  } else {
    regexStr = `*://${raw}`;
    const afterScheme = regexStr.indexOf("://") + 3;
    if (!regexStr.slice(afterScheme).includes("/")) {
      regexStr += "/*";
    }
  }

  const escaped = escapeRegExp(regexStr).replace(/\\\*/g, ".*");
  try {
    return new RegExp(`^${escaped}$`).test(testUrl);
  } catch {
    return false;
  }
}

// ---------- 样式缓存（减少首屏闪烁）----------
const injectedScriptIds = new Set();
const STYLE_CACHE_KEY = "utk_style_cache";

function applyCachedStylesSync() {
  let cached = "";
  try {
    cached = sessionStorage.getItem(STYLE_CACHE_KEY) || "";
  } catch {
    cached = "";
  }
  if (!cached) return;
  const old = document.getElementById("utk-style");
  if (old) old.remove();
  const style = document.createElement("style");
  style.id = "utk-style";
  style.textContent = cached;
  (document.head || document.documentElement).appendChild(style);
}

function writeStyleCache(css) {
  try {
    if (css) sessionStorage.setItem(STYLE_CACHE_KEY, css);
    else sessionStorage.removeItem(STYLE_CACHE_KEY);
  } catch {
    /* ignore */
  }
}

async function applyStyles() {
  const data = await p(chrome.storage.local, "get", "styles");
  const styles = data.styles || [];
  const matched = styles.filter(
    (s) => s.enabled !== false && (!s.urlPattern || matchPattern(location.href, s.urlPattern))
  );

  const old = document.getElementById("utk-style");
  if (old) old.remove();

  if (!matched.length) {
    writeStyleCache("");
    return;
  }

  const css = matched.map((s) => s.css).join("\n");
  const style = document.createElement("style");
  style.id = "utk-style";
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);
  writeStyleCache(css);
}

// ---------- 脚本注入 ----------
async function requestScriptInjection() {
  const data = await p(chrome.storage.local, "get", "scripts");
  const scripts = data.scripts || [];
  const matched = scripts.filter(
    (s) => s.enabled !== false && (!s.urlPattern || matchPattern(location.href, s.urlPattern))
  );

  for (const s of matched) {
    if (injectedScriptIds.has(s.id)) continue;
    injectedScriptIds.add(s.id);

    try {
      await p(chrome.runtime, "sendMessage", {
        type: "INJECT_SCRIPT",
        code: s.code,
        id: s.id,
        name: s.name || ""
      });
    } catch (e) {
      console.warn("[PageForge] 脚本注入请求失败:", s.name, e);
      try {
        new Function(s.code)();
      } catch (err) {
        console.warn("[PageForge] 隔离世界执行失败:", s.name, err);
        chrome.runtime.sendMessage(
          {
            type: "SCRIPT_ERROR",
            id: s.id,
            name: s.name || "",
            error: String(err)
          },
          () => void chrome.runtime.lastError
        );
      }
    }
  }
}

// ---------- SPA 导航监听 ----------
let lastHref = location.href;

function onUrlMaybeChanged() {
  if (location.href === lastHref) return;
  lastHref = location.href;
  applyStyles();
  requestScriptInjection();
}

function hookHistory() {
  try {
    const wrap = (name) => {
      const orig = history[name];
      if (typeof orig !== "function") return;
      history[name] = function (...args) {
        const ret = orig.apply(this, args);
        Promise.resolve().then(onUrlMaybeChanged);
        return ret;
      };
    };
    wrap("pushState");
    wrap("replaceState");
    window.addEventListener("popstate", onUrlMaybeChanged);
    window.addEventListener("hashchange", onUrlMaybeChanged);
  } catch {
    /* ignore */
  }
}

// ---------- 启动 ----------
applyCachedStylesSync();
applyStyles();

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", requestScriptInjection);
} else {
  requestScriptInjection();
}

hookHistory();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "REFRESH") {
    applyStyles();
    requestScriptInjection();
    sendResponse({ ok: true });
    return true;
  }
  if (msg.type === "CHECK_FOCUS") {
    const el = document.activeElement;
    const tag = el?.tagName?.toLowerCase();
    const hasFocus =
      tag === "input" || tag === "textarea" || el?.isContentEditable === true;
    sendResponse({ hasFocus });
    return false;
  }
  sendResponse({ ok: false, error: "unknown message" });
  return false;
});