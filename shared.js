// shared.js — 公共工具，供 background / content / panel 复用
// 注意：content script 无法直接 import，故通过 manifest 注入到 content_scripts 数组，
//       background 通过 importScripts 引入，panel 通过 <script src> 引入。

(function (global) {
  "use strict";

  // ---------- Promise 化 Chrome API ----------
  function p(obj, method, ...args) {
    return new Promise((resolve, reject) => {
      try {
        const ret = obj[method](...args, (result) => {
          const err = chrome.runtime.lastError;
          if (err) reject(err);
          else resolve(result);
        });
        if (ret && typeof ret.then === "function") ret.then(resolve, reject);
      } catch (e) {
        reject(e);
      }
    });
  }

  // ---------- 串行写队列（防竞态）----------
  let writeChain = Promise.resolve();
  function withWrite(fn) {
    const next = writeChain.then(fn, fn);
    writeChain = next.catch(() => {});
    return next;
  }

  // ---------- 存储层 ----------
  const STORAGE_KEYS = {
    styles: "styles",
    scripts: "scripts",
    theme: "theme",
    view: "view",
    corsEnabled: "corsEnabled",
    corsTarget: "corsTarget",
    corsInitiators: "corsInitiators",
    corsExtraHeaders: "corsExtraHeaders",
    corsExposeHeaders: "corsExposeHeaders",
    corsTargetDomains: "corsTargetDomains"   // 新增：目标 API 域名
  };

  const store = {
    async get(key) {
      const data = await p(chrome.storage.local, "get", key);
      return data[key] || [];
    },
    async set(key, val) {
      await p(chrome.storage.local, "set", { [key]: val });
    },
    async update(key, mutator) {
      return withWrite(async () => {
        const items = await store.get(key);
        const next = await mutator(items);
        await store.set(key, next);
        return next;
      });
    },
    withWrite
  };

  // ---------- 规则 schema 校验 / 清洗 ----------
  const MAX_NAME_LEN = 200;
  const MAX_PATTERN_LEN = 500;
  const MAX_CODE_LEN = 512 * 1024;

  function genId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function sanitizeRule(item, kind) {
    if (!item || typeof item !== "object") return null;
    const codeKey = kind === "styles" ? "css" : "code";

    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : genId();
    const name = String(item.name ?? "").slice(0, MAX_NAME_LEN);
    const urlPattern = String(item.urlPattern ?? "")
      .slice(0, MAX_PATTERN_LEN)
      .replace(/[<>\r\n]/g, "");
    let code = typeof item[codeKey] === "string" ? item[codeKey] : "";
    if (code.length > MAX_CODE_LEN) code = code.slice(0, MAX_CODE_LEN);

    const enabled = item.enabled !== false;
    return { id, name, urlPattern, [codeKey]: code, enabled };
  }

  function sanitizeRuleList(list, kind) {
    if (!Array.isArray(list)) return { list: [], dropped: 0 };
    const out = [];
    let dropped = 0;
    for (const item of list) {
      const clean = sanitizeRule(item, kind);
      if (clean) out.push(clean);
      else dropped++;
    }
    return { list: out, dropped };
  }

  // ---------- CORS 配置 schema 清洗 ----------
  const CORS_TEXT_LIMITS = {
    corsTarget: 2000,
    corsInitiators: 2000,
    corsExtraHeaders: 2000,
    corsExposeHeaders: 2000,
    corsTargetDomains: 2000
  };

  function sanitizeCorsConfig(raw) {
    if (!raw || typeof raw !== "object") return null;
    const out = {};
    for (const key of Object.keys(CORS_TEXT_LIMITS)) {
      const v = raw[key];
      if (v == null) {
        out[key] = "";
        continue;
      }
      let s = String(v).slice(0, CORS_TEXT_LIMITS[key]);
      if (key !== "corsTarget" || s.includes(",")) {
        const parts = s.split(",").map((x) => x.trim()).filter(Boolean);
        s = Array.from(new Set(parts)).join(",");
      } else {
        s = s.trim();
      }
      out[key] = s;
    }
    out.corsEnabled = raw.corsEnabled === true;
    return out;
  }

  // ---------- 主题/视图等偏好默认值 ----------
  const DEFAULTS = {
    theme: "dark",
    view: "card",
    corsEnabled: false,
    corsTarget: "http://localhost:3000",
    corsInitiators: "localhost,127.0.0.1",
    corsExtraHeaders: "",
    corsExposeHeaders: "",
    corsTargetDomains: ""   // 新增：留空 = 所有请求
  };

  global.PF = {
    p,
    withWrite,
    store,
    sanitizeRule,
    sanitizeRuleList,
    sanitizeCorsConfig,
    genId,
    STORAGE_KEYS,
    DEFAULTS,
    LIMITS: { MAX_NAME_LEN, MAX_PATTERN_LEN, MAX_CODE_LEN }
  };
})(typeof self !== "undefined" ? self : this);