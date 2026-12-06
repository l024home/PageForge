// panel.js — 面板逻辑。依赖 shared.js（在 panel.html 中于本文件之前引入）

const {
  p, store, sanitizeRuleList, sanitizeCorsConfig, genId,
  STORAGE_KEYS, DEFAULTS, LIMITS
} = self.PF;

let currentTabId = null;
let currentUrl = "";
let currentHostname = "";
let editingType = null;
let editingId = null;
let filters = { styles: "", scripts: "", stylesSiteOnly: false, scriptsSiteOnly: false };
let currentTheme = "dark";
let currentView = "card";
let pendingImportPayload = null;
let scriptStatus = {};
let confirmCallback = null;
let dragSrcId = null;
let dragType = null;
let activeTabName = "style";

// 草稿键（sessionStorage）
const DRAFT_KEY = "pf_editor_draft";
// 草稿保存防抖计时器
let draftSaveTimer = null;

const $ = (id) => document.getElementById(id);

const ICON_CARD = '<path fill="currentColor" d="M3 3h8v8H3V3zm10 0h8v8h-8V3zM3 13h8v8H3v-8zm10 0h8v8h-8v-8z"/>';
const ICON_LIST = '<path fill="currentColor" d="M3 5h18v4H3V5zm0 6h18v4H3v-4zm0 6h18v4H3v-4z"/>';
const ICON_MOON = '<path fill="currentColor" d="M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.39 5.39 0 0 1-4.4 2.26 5.4 5.4 0 0 1-3.14-9.8c-.44-.06-.9-.1-1.36-.1z"/>';
const ICON_SUN = '<path fill="currentColor" d="M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0-5h0a1 1 0 0 1 1 1v2a1 1 0 0 1-2 0V3a1 1 0 0 1 1-1zm0 18a1 1 0 0 1 1 1v2a1 1 0 0 1-2 0v-2a1 1 0 0 1 1-1zM3 11h2a1 1 0 0 1 0 2H3a1 1 0 0 1 0-2zm16 0h2a1 1 0 0 1 0 2h-2a1 1 0 0 1 0-2zM5.64 5.64a1 1 0 0 1 1.42 0l1.42 1.42a1 1 0 0 1-1.42 1.42L5.64 7.06a1 1 0 0 1 0-1.42zm11.32 11.32a1 1 0 0 1 1.42 0l1.42 1.42a1 1 0 0 1-1.42 1.42l-1.42-1.42a1 1 0 0 1 0-1.42zM5.64 18.36l1.42-1.42a1 1 0 0 1 1.42 1.42l-1.42 1.42a1 1 0 0 1-1.42-1.42zm11.32-11.32 1.42-1.42a1 1 0 0 1 1.42 1.42l-1.42 1.42a1 1 0 0 1-1.42-1.42z"/>';
const ICON_AUTO = '<path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18V4a8 8 0 0 1 0 16z"/>';

// ---------- 标签页 ----------
function setActiveTab(name, persist = true) {
  activeTabName = name;
  document.querySelectorAll(".tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === name);
  });
  document.querySelectorAll(".tab-panel").forEach((pnl) => {
    pnl.classList.toggle("active", pnl.id === `tab-${name}`);
  });
  if (persist) {
    try {
      sessionStorage.setItem("pf_active_tab", name);
    } catch {}
  }
}

function restoreActiveTab() {
  let name = "style";
  try {
    const saved = sessionStorage.getItem("pf_active_tab");
    if (saved === "style" || saved === "script" || saved === "cors") name = saved;
  } catch {}
  setActiveTab(name, false);
}

// ---------- 站点筛选辅助 ----------
// 与 content.js 的 matchPattern 保持等价语义（此处只用于面板过滤）
function panelMatchPattern(url, pattern) {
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
    if (!regexStr.slice(afterScheme).includes("/")) regexStr += "/*";
  }

  const escaped = regexStr
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\\\*/g, ".*");
  try {
    return new RegExp(`^${escaped}$`).test(testUrl);
  } catch {
    return false;
  }
}

// ---------- 初始化 ----------
(async () => {
  const [tab] = await p(chrome.tabs, "query", { active: true, currentWindow: true });
  currentTabId = tab?.id;
  currentUrl = tab?.url || "";
  try {
    currentHostname = currentUrl ? new URL(currentUrl).hostname : "";
  } catch {
    currentHostname = "";
  }
  $("siteLabel").textContent = "当前站点：" + (currentHostname || "—");

  const prefs = await p(chrome.storage.local, "get", ["theme", "view"]);
  currentTheme = prefs.theme || DEFAULTS.theme;
  currentView = prefs.view || DEFAULTS.view;
  applyTheme(currentTheme);
  applyView(currentView);

  restoreActiveTab();

  $("themeBtn").addEventListener("click", async () => {
    const order = ["dark", "light", "auto"];
    currentTheme = order[(order.indexOf(currentTheme) + 1) % order.length];
    applyTheme(currentTheme);
    await p(chrome.storage.local, "set", { theme: currentTheme });
  });
  $("viewBtn").addEventListener("click", async () => {
    currentView = currentView === "card" ? "list" : "card";
    applyView(currentView);
    await p(chrome.storage.local, "set", { view: currentView });
  });

  $("exportBtn").addEventListener("click", openExportDialog);
  $("closeExport").addEventListener("click", () => $("exportDialog").close());
  $("exportCancel").addEventListener("click", () => $("exportDialog").close());
  $("exportConfirm").addEventListener("click", exportRules);

  $("importBtn").addEventListener("click", () => $("importFile").click());
  $("importFile").addEventListener("change", onImportFileChosen);
  $("closeImport").addEventListener("click", closeImportDialog);
  $("importCancel").addEventListener("click", closeImportDialog);
  $("importMerge").addEventListener("click", () => executeImport("merge"));
  $("importReplace").addEventListener("click", () => executeImport("replace"));

  $("closeConfirm").addEventListener("click", closeConfirmDialog);
  $("confirmCancel").addEventListener("click", closeConfirmDialog);
  $("confirmOk").addEventListener("click", () => {
    const cb = confirmCallback;
    closeConfirmDialog();
    if (cb) cb();
  });

  $("closeError").addEventListener("click", () => $("errorDialog").close());
  $("errorOk").addEventListener("click", () => $("errorDialog").close());

  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => setActiveTab(btn.dataset.tab));
  });

  $("refreshBtn").addEventListener("click", () => {
    if (currentTabId) {
      chrome.tabs.sendMessage(currentTabId, { type: "REFRESH" }, () => void chrome.runtime.lastError);
    }
    refreshScriptStatus();
    refreshCorsStatus();
  });

  // 搜索 + 站点筛选
  $("styleSearch").addEventListener("input", (e) => {
    filters.styles = e.target.value.toLowerCase();
    renderList("styles", "styleList");
  });
  $("scriptSearch").addEventListener("input", (e) => {
    filters.scripts = e.target.value.toLowerCase();
    renderList("scripts", "scriptList");
  });
  $("styleSiteOnly").addEventListener("change", (e) => {
    filters.stylesSiteOnly = e.target.checked;
    try { sessionStorage.setItem("pf_style_site_only", e.target.checked ? "1" : "0"); } catch {}
    renderList("styles", "styleList");
  });
  $("scriptSiteOnly").addEventListener("change", (e) => {
    filters.scriptsSiteOnly = e.target.checked;
    try { sessionStorage.setItem("pf_script_site_only", e.target.checked ? "1" : "0"); } catch {}
    renderList("scripts", "scriptList");
  });
  // 恢复站点筛选偏好
  try {
    filters.stylesSiteOnly = sessionStorage.getItem("pf_style_site_only") === "1";
    filters.scriptsSiteOnly = sessionStorage.getItem("pf_script_site_only") === "1";
    $("styleSiteOnly").checked = filters.stylesSiteOnly;
    $("scriptSiteOnly").checked = filters.scriptsSiteOnly;
  } catch {}

  // ---------- CORS ----------
  const corsToggle = $("corsToggle");
  const corsOrigin = $("corsOrigin");
  const corsInitiators = $("corsInitiators");
  const corsExtraHeaders = $("corsExtraHeaders");
  const corsExposeHeaders = $("corsExposeHeaders");
  const data = await p(chrome.storage.local, "get", [
    STORAGE_KEYS.corsEnabled,
    STORAGE_KEYS.corsTarget,
    STORAGE_KEYS.corsInitiators,
    STORAGE_KEYS.corsExtraHeaders,
    STORAGE_KEYS.corsExposeHeaders
  ]);
  corsToggle.checked = !!data[STORAGE_KEYS.corsEnabled];
  corsOrigin.value = data[STORAGE_KEYS.corsTarget] || DEFAULTS.corsTarget;
  corsInitiators.value = data[STORAGE_KEYS.corsInitiators] || DEFAULTS.corsInitiators;
  corsExtraHeaders.value = data[STORAGE_KEYS.corsExtraHeaders] || "";
  corsExposeHeaders.value = data[STORAGE_KEYS.corsExposeHeaders] || "";
  updateCorsStatus(corsToggle.checked);
  await refreshCorsStatus();

  async function applyCors() {
    const enabled = corsToggle.checked;
    const origin = corsOrigin.value.trim() || DEFAULTS.corsTarget;
    const initiators = corsInitiators.value.trim();
    const extraHeaders = corsExtraHeaders.value.trim();
    const exposeHeaders = corsExposeHeaders.value.trim();

    await p(chrome.storage.local, "set", {
      [STORAGE_KEYS.corsEnabled]: enabled,
      [STORAGE_KEYS.corsTarget]: origin,
      [STORAGE_KEYS.corsInitiators]: initiators,
      [STORAGE_KEYS.corsExtraHeaders]: extraHeaders,
      [STORAGE_KEYS.corsExposeHeaders]: exposeHeaders
    });
    updateCorsStatus(enabled);
    $("corsError").hidden = true;

    chrome.runtime.sendMessage(
      { type: "SET_CORS", enabled, origin, initiators, extraHeaders, exposeHeaders },
      async (resp) => {
        void chrome.runtime.lastError;
        if (resp && resp.ok === false) {
          $("corsError").hidden = false;
          $("corsError").textContent = "规则设置失败：" + (resp.error || "未知错误");
          corsToggle.checked = !enabled;
          updateCorsStatus(!enabled);
        } else {
          await refreshCorsStatus();
        }
      }
    );
  }

  corsToggle.addEventListener("change", applyCors);
  corsOrigin.addEventListener("change", () => { if (corsToggle.checked) applyCors(); });
  corsInitiators.addEventListener("change", () => { if (corsToggle.checked) applyCors(); });
  corsExtraHeaders.addEventListener("change", () => { if (corsToggle.checked) applyCors(); });
  corsExposeHeaders.addEventListener("change", () => { if (corsToggle.checked) applyCors(); });

  $("copyOrigin").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(corsOrigin.value.trim());
      $("copyOrigin").textContent = "已复制";
      setTimeout(() => { $("copyOrigin").textContent = "复制"; }, 1200);
    } catch {}
  });

  // ---------- 编辑器 ----------
  $("addStyleBtn").addEventListener("click", () => openEditor("styles"));
  $("addScriptBtn").addEventListener("click", () => openEditor("scripts"));
  $("closeEditor").addEventListener("click", closeDialog);
  $("cancelItem").addEventListener("click", closeDialog);
  $("saveItem").addEventListener("click", saveItem);
  $("deleteItem").addEventListener("click", deleteItem);

  $("editorDialog").addEventListener("close", () => {
    editingId = null;
    editingType = null;
    $("dirtyIndicator").hidden = true;
    $("draftHint").hidden = true;
  });

  const codeEl = $("editCode");
  const highlightEl = $("codeHighlight");
  codeEl.addEventListener("input", () => {
    updateLineNumbers();
    updateHighlight();
  });
  codeEl.addEventListener("scroll", () => {
    $("lineNumbers").scrollTop = codeEl.scrollTop;
    highlightEl.scrollTop = codeEl.scrollTop;
    highlightEl.scrollLeft = codeEl.scrollLeft;
  });
  codeEl.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      e.preventDefault();
      const start = codeEl.selectionStart;
      const end = codeEl.selectionEnd;
      codeEl.value = codeEl.value.slice(0, start) + "  " + codeEl.value.slice(end);
      codeEl.selectionStart = codeEl.selectionEnd = start + 2;
      updateLineNumbers();
      updateHighlight();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveItem();
    }
  });
  ["editName", "editPattern", "editCode"].forEach((id) => {
    $(id).addEventListener("input", () => {
      $("dirtyIndicator").hidden = false;
      scheduleDraftSave();
    });
  });

  await refreshAllLists();
  await refreshScriptStatus();
})();

// ---------- 主题 / 视图 ----------
function applyTheme(theme) {
  const resolved =
    theme === "auto"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
      : theme;
  document.body.dataset.theme = resolved;
  const icon = $("themeIcon");
  if (icon) {
    if (theme === "dark") icon.innerHTML = ICON_MOON;
    else if (theme === "light") icon.innerHTML = ICON_SUN;
    else icon.innerHTML = ICON_AUTO;
  }
  $("themeBtn").title = theme === "auto" ? "跟随系统" : theme === "dark" ? "暗色" : "亮色";
}

window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (currentTheme === "auto") applyTheme("auto");
});

function applyView(view) {
  document.body.dataset.view = view;
  const icon = $("viewIcon");
  if (icon) icon.innerHTML = view === "card" ? ICON_CARD : ICON_LIST;
  $("viewBtn").title = view === "card" ? "切换为列表展示" : "切换为卡片展示";
  $("viewLabel").textContent = view === "card" ? "卡片" : "列表";
}

// ---------- CORS 状态 ----------
function updateCorsStatus(on) {
  const dot = $("corsStatus").querySelector(".dot");
  dot.className = "dot " + (on ? "on" : "off");
  $("corsStatusText").textContent = on ? "已启用" : "未启用";
}

async function refreshCorsStatus() {
  const info = $("corsRuleInfo");
  const errEl = $("corsError");
  try {
    const resp = await p(chrome.runtime, "sendMessage", { type: "GET_CORS_STATUS" });
    if (!resp || resp.ok === false) {
      info.hidden = true;
      return;
    }
    if (resp.active) {
      info.hidden = false;
      const lines = (resp.details || []).map((d) => {
        const cred = d.credentials ? "允许凭证" : "不允许凭证";
        return `- ${d.origin || "(未设置)"}（${cred}，发起方 ${(d.initiators || []).join(", ")}）`;
      });
      info.textContent = `已写入 ${resp.count} 条规则：\n${lines.join("\n")}`;
      if (resp.error) {
        errEl.hidden = false;
        errEl.textContent = "规则异常：" + resp.error;
      }
    } else {
      info.hidden = true;
      if (resp.error) {
        errEl.hidden = false;
        errEl.textContent = "规则未生效：" + resp.error;
      }
    }
  } catch {
    info.hidden = true;
  }
}

// ---------- 脚本状态 ----------
async function refreshScriptStatus() {
  if (!currentTabId) { scriptStatus = {}; return; }
  const resp = await p(chrome.runtime, "sendMessage", {
    type: "GET_SCRIPT_STATUS",
    tabId: currentTabId
  });
  scriptStatus = resp?.status || {};
  renderList("scripts", "scriptList");
}

// ---------- 列表 ----------
async function updateActiveCount() {
  const [styles, scripts] = await Promise.all([store.get("styles"), store.get("scripts")]);
  const activeCount = [...styles, ...scripts].filter((i) => i.enabled !== false).length;
  $("activeCount").textContent = activeCount + " 条生效";
}

async function refreshAllLists() {
  const [styles, scripts] = await Promise.all([store.get("styles"), store.get("scripts")]);
  await updateActiveCount();
  renderListFromData("styles", "styleList", styles);
  renderListFromData("scripts", "scriptList", scripts);
}

function renderList(type, containerId) {
  store.get(type).then((items) => {
    renderListFromData(type, containerId, items);
  });
}

function renderListFromData(type, containerId, items) {
  const container = $(containerId);
  if (!container) return;
  const filter = filters[type] || "";
  const siteOnly = type === "styles" ? filters.stylesSiteOnly : filters.scriptsSiteOnly;

  const filtered = items.filter((item) => {
    if (filter) {
      const hit =
        (item.name || "").toLowerCase().includes(filter) ||
        (item.urlPattern || "").toLowerCase().includes(filter);
      if (!hit) return false;
    }
    if (siteOnly && currentUrl) {
      if (!panelMatchPattern(currentUrl, item.urlPattern || "")) return false;
    }
    return true;
  });

  if (!filtered.length) {
    const isScript = type === "scripts";
    const isEmpty = items.length === 0;
    const hint = isEmpty
      ? "创建第一条规则开始使用"
      : siteOnly
        ? "当前站点没有匹配的规则"
        : "换个关键词试试";
    container.innerHTML = `<div class="empty">
      <strong>${isEmpty ? "还没有条目" : "没有匹配的条目"}</strong>
      ${hint}
      ${isEmpty ? `<br><button class="primary" data-act="create">${isScript ? "新建脚本" : "新建样式"}</button>` : ""}
    </div>`;
    const createBtn = container.querySelector('[data-act="create"]');
    if (createBtn) createBtn.addEventListener("click", () => openEditor(type));
    return;
  }

  const frag = document.createDocumentFragment();
  filtered.forEach((item) => {
    const enabled = item.enabled !== false;
    const code = item.css || item.code || "";
    const status = type === "scripts" ? scriptStatus[item.id] : null;
    const hasError = status && status.ok === false;

    const card = document.createElement("div");
    card.className = "item-card" + (enabled ? "" : " disabled");
    card.dataset.id = item.id;
    card.draggable = true;

    const metaExtra = hasError
      ? `<span class="tag error" data-act="error" title="查看错误">执行失败</span>`
      : "";

    card.innerHTML = `
      <div class="item-head">
        <span class="item-name">${escapeHtml(item.name || "未命名")}</span>
        <div class="item-actions">
          <button data-act="edit" title="编辑">✎</button>
          <button data-act="delete" class="del" title="删除">🗑</button>
          <label class="switch" title="${enabled ? "禁用" : "启用"}">
            <input type="checkbox" data-act="toggle" ${enabled ? "checked" : ""}>
            <span class="slider"></span>
          </label>
        </div>
      </div>
      <div class="item-meta">
        <span class="tag ${item.urlPattern ? "" : "all"}">${item.urlPattern ? escapeHtml(item.urlPattern) : "全部 URL"}</span>
        ${metaExtra}
      </div>
      <div class="preview">${escapeHtml(code.slice(0, 100)) || "（空内容）"}</div>
    `;

    card.addEventListener("click", (e) => {
      if (e.target.closest(".item-actions")) return;
      e.stopPropagation();
      if (e.target.closest('[data-act="error"]')) {
        showScriptError(item, status);
        return;
      }
      openEditor(type, item.id);
    });
    card.querySelector('[data-act="edit"]').addEventListener("click", (e) => {
      e.stopPropagation();
      openEditor(type, item.id);
    });
    card.querySelector('[data-act="delete"]').addEventListener("click", (e) => {
      e.stopPropagation();
      quickDelete(type, item.id);
    });
    card.querySelector('[data-act="toggle"]').addEventListener("change", (e) => {
      e.stopPropagation();
      toggleItem(type, item.id, e.target.checked);
    });
    const errTag = card.querySelector('[data-act="error"]');
    if (errTag) {
      errTag.addEventListener("click", (e) => {
        e.stopPropagation();
        showScriptError(item, status);
      });
    }

    card.addEventListener("dragstart", (e) => {
      dragSrcId = item.id;
      dragType = type;
      card.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
    });
    card.addEventListener("dragend", () => {
      card.classList.remove("dragging");
      container.querySelectorAll(".drag-over").forEach((el) => el.classList.remove("drag-over"));
      dragSrcId = null;
      dragType = null;
    });
    card.addEventListener("dragover", (e) => {
      if (dragType !== type) return;
      e.preventDefault();
      card.classList.add("drag-over");
    });
    card.addEventListener("dragleave", () => {
      card.classList.remove("drag-over");
    });
    card.addEventListener("drop", async (e) => {
      e.preventDefault();
      card.classList.remove("drag-over");
      if (!dragSrcId || dragType !== type || dragSrcId === item.id) return;
      await reorderItems(type, dragSrcId, item.id);
    });

    frag.appendChild(card);
  });

  container.innerHTML = "";
  container.appendChild(frag);
}

async function reorderItems(type, srcId, dstId) {
  const next = await store.update(type, (items) => {
    const srcIdx = items.findIndex((i) => i.id === srcId);
    const dstIdx = items.findIndex((i) => i.id === dstId);
    if (srcIdx < 0 || dstIdx < 0) return items;
    const copy = items.slice();
    const [moved] = copy.splice(srcIdx, 1);
    copy.splice(dstIdx, 0, moved);
    return copy;
  });
  renderListFromData(type, type === "styles" ? "styleList" : "scriptList", next);
  refreshPage();
}

function showScriptError(item, status) {
  $("errorSummary").textContent = `脚本「${item.name || "未命名"}」执行失败：`;
  $("errorDetail").textContent = status?.error || "未知错误";
  $("errorDialog").showModal();
}

async function toggleItem(type, id, enabled) {
  await store.update(type, (items) => {
    const idx = items.findIndex((i) => i.id === id);
    if (idx < 0) return items;
    const copy = items.slice();
    copy[idx] = { ...copy[idx], enabled };
    return copy;
  });

  const card = document.querySelector(`.item-card[data-id="${id}"]`);
  if (card) card.classList.toggle("disabled", !enabled);
  await updateActiveCount();

  if (!currentTabId) return;

  if (type === "styles") {
    chrome.tabs.sendMessage(currentTabId, { type: "REFRESH" }, () => void chrome.runtime.lastError);
    return;
  }

  const keepTab = activeTabName;
  const hasFocus = await queryFocusSafely(currentTabId);
  if (hasFocus) {
    showConfirm("页面将刷新", "当前页面有输入框处于聚焦状态，刷新可能丢失未保存内容。继续？", () => {
      chrome.tabs.reload(currentTabId, () => void chrome.runtime.lastError);
      setActiveTab(keepTab);
    });
  } else {
    chrome.tabs.reload(currentTabId, () => void chrome.runtime.lastError);
    setActiveTab(keepTab);
  }
}

function queryFocusSafely(tabId, timeoutMs = 300) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      chrome.tabs.sendMessage(tabId, { type: "CHECK_FOCUS" }, (resp) => {
        void chrome.runtime.lastError;
        clearTimeout(timer);
        finish(!!resp?.hasFocus);
      });
    } catch {
      clearTimeout(timer);
      finish(false);
    }
  });
}

async function quickDelete(type, id) {
  showConfirm("删除规则", "确定删除这条规则？此操作不可撤销。", async () => {
    await store.update(type, (items) => items.filter((i) => i.id !== id));
    await refreshAllLists();
    refreshPage();
  });
}

function showConfirm(title, message, cb) {
  $("confirmTitle").textContent = title;
  $("confirmMessage").textContent = message;
  confirmCallback = cb;
  $("confirmDialog").showModal();
}

function closeConfirmDialog() {
  $("confirmDialog").close();
  confirmCallback = null;
}

// ---------- 编辑器草稿 ----------
function scheduleDraftSave() {
  if (draftSaveTimer) clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(saveDraft, 300);
}

function saveDraft() {
  if (!editingType) return;
  try {
    const draft = {
      type: editingType,
      id: editingId,
      name: $("editName").value,
      urlPattern: $("editPattern").value,
      code: $("editCode").value,
      savedAt: Date.now()
    };
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {}
}

function clearDraft() {
  try { sessionStorage.removeItem(DRAFT_KEY); } catch {}
}

function readDraft() {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (!d || typeof d !== "object" || !d.type) return null;
    return d;
  } catch {
    return null;
  }
}

// ---------- 编辑器 ----------
function openEditor(type, id = null) {
  editingType = type;
  editingId = id;
  const isNew = !id;
  $("editorTitle").textContent = isNew ? "新建" : "编辑";
  $("deleteItem").style.display = isNew ? "none" : "";
  $("dirtyIndicator").hidden = true;
  $("draftHint").hidden = true;

  const draft = readDraft();
  const draftMatches =
    draft && draft.type === type && (draft.id || null) === (id || null);

  if (isNew) {
    $("editName").value = draftMatches ? draft.name : "";
    $("editPattern").value = draftMatches ? draft.urlPattern : "";
    $("editCode").value = draftMatches ? draft.code : "";
    updateLineNumbers();
    updateHighlight();
    if (draftMatches) {
      $("draftHint").hidden = false;
      $("dirtyIndicator").hidden = false;
    }
  } else {
    store.get(type).then((items) => {
      const item = items.find((i) => i.id === id);
      if (!item) return;
      if (draftMatches) {
        $("editName").value = draft.name;
        $("editPattern").value = draft.urlPattern;
        $("editCode").value = draft.code;
        $("draftHint").hidden = false;
        $("dirtyIndicator").hidden = false;
      } else {
        $("editName").value = item.name || "";
        $("editPattern").value = item.urlPattern || "";
        $("editCode").value = item.css || item.code || "";
      }
      updateLineNumbers();
      updateHighlight();
    });
  }
  $("editorDialog").showModal();
  setTimeout(() => $("editName").focus(), 50);
}

function validateUrlPattern(urlPattern) {
  if (!urlPattern) return null;
  if (/\s/.test(urlPattern)) return "URL 匹配模式不能包含空格";
  if (urlPattern.length > LIMITS.MAX_PATTERN_LEN)
    return `URL 匹配模式过长（最多 ${LIMITS.MAX_PATTERN_LEN} 字符）`;
  if (/[<>\r\n]/.test(urlPattern)) return "URL 匹配模式包含非法字符";

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(urlPattern)) {
    const probe = urlPattern.replace(/\*/g, "wildcard");
    try {
      new URL(probe);
    } catch {
      return "URL 匹配模式格式不正确，无法解析";
    }
    return null;
  }
  if (urlPattern.includes("://")) {
    return "URL 匹配模式协议部分不合法";
  }
  return null;
}

async function saveItem() {
  const name = $("editName").value.trim();
  const urlPattern = $("editPattern").value.trim();
  const code = $("editCode").value;
  const codeKey = editingType === "styles" ? "css" : "code";

  const patternErr = validateUrlPattern(urlPattern);
  if (patternErr) { alert(patternErr); return; }
  if (code.length > LIMITS.MAX_CODE_LEN) {
    alert(`代码过长（最多 ${Math.round(LIMITS.MAX_CODE_LEN / 1024)}KB）`);
    return;
  }

  await store.update(editingType, (items) => {
    if (editingId) {
      const idx = items.findIndex((i) => i.id === editingId);
      if (idx >= 0) {
        const copy = items.slice();
        copy[idx] = { ...copy[idx], name, urlPattern, [codeKey]: code };
        return copy;
      }
      return items;
    }
    return [...items, {
      id: genId(),
      name: name || "未命名",
      urlPattern,
      [codeKey]: code,
      enabled: true
    }];
  });

  clearDraft();
  closeDialog();
  await refreshAllLists();
  refreshPage();
  setActiveTab(editingType === "styles" ? "style" : "script");
}

async function deleteItem() {
  if (!editingId) return;
  const id = editingId;
  const type = editingType;
  clearDraft();
  closeDialog();
  showConfirm("删除规则", "确定删除这条规则？此操作不可撤销。", async () => {
    await store.update(type, (items) => items.filter((i) => i.id !== id));
    await refreshAllLists();
    refreshPage();
  });
}

function closeDialog() {
  // 用户主动取消/关闭时保留草稿（下次打开恢复），仅清空编辑状态
  $("editorDialog").close();
}

function refreshPage() {
  if (currentTabId) {
    chrome.tabs.sendMessage(currentTabId, { type: "REFRESH" }, () => void chrome.runtime.lastError);
  }
}

// ---------- 编辑器辅助 ----------
function updateLineNumbers() {
  const code = $("editCode").value;
  const lines = code.split("\n").length;
  $("lineNumbers").textContent = Array.from({ length: lines }, (_, i) => i + 1).join("\n");
}

function updateHighlight() {
  const code = $("editCode").value;
  const type = editingType === "styles" ? "css" : "js";
  $("codeHighlight").innerHTML = highlightCode(code, type) + "\n";
}

function highlightCode(code, type) {
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  if (type === "css") {
    return esc(code)
      .replace(/\/\*[\s\S]*?\*\//g, (m) => `<span class="tok-comment">${m}</span>`)
      .replace(/([^{}]+)(?=\{)/g, (m) => `<span class="tok-selector">${m}</span>`)
      .replace(
        /([-\w]+)(\s*:\s*)([^;{}]+)(;?)/g,
        (_, prop, colon, val, semi) =>
          `<span class="tok-prop">${prop}</span>${colon}<span class="tok-value">${val}</span>${semi}`
      )
      .replace(/([{};])/g, '<span class="tok-punct">$1</span>');
  }
  return esc(code)
    .replace(/(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g, (m) => `<span class="tok-comment">${m}</span>`)
    .replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, (m) => `<span class="tok-string">${m}</span>`)
    .replace(
      /\b(const|let|var|function|return|if|else|for|while|new|try|catch|throw|async|await|class|extends|import|from|export|default|switch|case|break|continue|typeof|instanceof|in|of|this|true|false|null|undefined)\b/g,
      (m) => `<span class="tok-keyword">${m}</span>`
    )
    .replace(/\b(\d+(?:\.\d+)?)\b/g, (m) => `<span class="tok-number">${m}</span>`)
    .replace(/([{}()[\];,.=+\-*/<>!&|:?])/g, '<span class="tok-punct">$1</span>');
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

// ---------- 导出 ----------
async function openExportDialog() {
  const [styles, scripts, corsData] = await Promise.all([
    store.get("styles"),
    store.get("scripts"),
    p(chrome.storage.local, "get", [
      STORAGE_KEYS.corsEnabled,
      STORAGE_KEYS.corsTarget,
      STORAGE_KEYS.corsInitiators,
      STORAGE_KEYS.corsExtraHeaders,
      STORAGE_KEYS.corsExposeHeaders
    ])
  ]);
  const corsEnabled = !!corsData[STORAGE_KEYS.corsEnabled];
  const corsLine = corsEnabled
    ? `跨域配置：已启用（目标 ${corsData[STORAGE_KEYS.corsTarget] || DEFAULTS.corsTarget}）`
    : "跨域配置：未启用";
  $("exportSummary").textContent =
    `将导出 ${styles.length} 条样式、${scripts.length} 条脚本，以及跨域配置。\n${corsLine}`;
  $("exportDialog").showModal();
}

async function exportRules() {
  $("exportDialog").close();
  const data = await p(chrome.storage.local, "get", [
    "styles", "scripts",
    STORAGE_KEYS.corsEnabled,
    STORAGE_KEYS.corsTarget,
    STORAGE_KEYS.corsInitiators,
    STORAGE_KEYS.corsExtraHeaders,
    STORAGE_KEYS.corsExposeHeaders
  ]);
  const payload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    styles: data.styles || [],
    scripts: data.scripts || [],
    cors: {
      corsEnabled: !!data[STORAGE_KEYS.corsEnabled],
      corsTarget: data[STORAGE_KEYS.corsTarget] || "",
      corsInitiators: data[STORAGE_KEYS.corsInitiators] || "",
      corsExtraHeaders: data[STORAGE_KEYS.corsExtraHeaders] || "",
      corsExposeHeaders: data[STORAGE_KEYS.corsExposeHeaders] || ""
    }
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `pageforge-rules-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------- 导入 ----------
async function onImportFileChosen(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  e.target.value = "";

  let payload;
  try {
    payload = JSON.parse(await file.text());
  } catch {
    alert("导入失败：不是有效的 JSON 文件");
    return;
  }
  if (
    !payload ||
    typeof payload !== "object" ||
    (!Array.isArray(payload.styles) && !Array.isArray(payload.scripts) && !payload.cors)
  ) {
    alert("导入失败：文件里没有 styles / scripts / cors 数据");
    return;
  }

  const stylesResult = sanitizeRuleList(payload.styles || [], "styles");
  const scriptsResult = sanitizeRuleList(payload.scripts || [], "scripts");
  const incomingStyles = stylesResult.list;
  const incomingScripts = scriptsResult.list;
  const droppedTotal = stylesResult.dropped + scriptsResult.dropped;
  const incomingCors = sanitizeCorsConfig(payload.cors);

  const current = await p(chrome.storage.local, "get", ["styles", "scripts"]);
  const currentStyles = current.styles || [];
  const currentScripts = current.scripts || [];

  const conflictIds = new Set([
    ...currentStyles.map((i) => i.id),
    ...currentScripts.map((i) => i.id)
  ]);
  const conflictItems = [
    ...incomingStyles.filter((i) => conflictIds.has(i.id)),
    ...incomingScripts.filter((i) => conflictIds.has(i.id))
  ];

  pendingImportPayload = { incomingStyles, incomingScripts, incomingCors };

  const fileName = file.name || "未命名文件";
  const exportedAt = payload.exportedAt ? new Date(payload.exportedAt).toLocaleString() : "未知时间";
  const version = payload.version || "未知版本";

  const dropHint = droppedTotal ? `\n⚠️ ${droppedTotal} 条非法条目已被丢弃。` : "";
  const corsHint = incomingCors
    ? `\n跨域配置：${incomingCors.corsEnabled ? "已启用" : "未启用"}（目标 ${incomingCors.corsTarget || "—"}）`
    : "";
  $("importSummary").textContent =
    `文件：${fileName}（版本 ${version}，导出于 ${exportedAt}）\n` +
    `包含 ${incomingStyles.length} 条样式、${incomingScripts.length} 条脚本。` +
    dropHint + corsHint;

  const hint = $("importConflictHint");
  const warnings = [];
  if (conflictItems.length > 0) {
    const names = conflictItems.slice(0, 5).map((i) => i.name || "未命名").join("、");
    const more = conflictItems.length > 5 ? ` 等 ${conflictItems.length} 条` : "";
    warnings.push(`与现有规则存在 ${conflictItems.length} 条同 id 冲突（${names}${more}），合并时将以导入文件为准覆盖。`);
  }
  if (incomingScripts.length > 0) {
    warnings.push(`⚠️ 导入的脚本将在匹配的页面中自动执行，请确认文件来源可信。`);
  }
  if (incomingCors && incomingCors.corsEnabled) {
    warnings.push(`⚠️ 导入的跨域配置会立即生效，仅用于本地调试。`);
  }
  if (warnings.length) {
    hint.hidden = false;
    hint.textContent = warnings.join("\n");
  } else {
    hint.hidden = true;
    hint.textContent = "";
  }
  $("importDialog").showModal();
}

function closeImportDialog() {
  $("importDialog").close();
  pendingImportPayload = null;
}

async function executeImport(mode) {
  if (!pendingImportPayload) { closeImportDialog(); return; }
  const { incomingStyles, incomingScripts, incomingCors } = pendingImportPayload;

  const mergeById = (existing, incoming) => {
    const map = new Map(existing.map((i) => [i.id, i]));
    for (const item of incoming) {
      if (item && item.id) map.set(item.id, item);
    }
    return [...map.values()];
  };

  let corsApplyError = null;

  await store.withWrite(async () => {
    const current = await p(chrome.storage.local, "get", ["styles", "scripts"]);
    const currentStyles = current.styles || [];
    const currentScripts = current.scripts || [];

    const nextStyles = mode === "merge" ? mergeById(currentStyles, incomingStyles) : incomingStyles;
    const nextScripts = mode === "merge" ? mergeById(currentScripts, incomingScripts) : incomingScripts;

    const setPayload = { styles: nextStyles, scripts: nextScripts };
    if (incomingCors) {
      setPayload[STORAGE_KEYS.corsEnabled] = incomingCors.corsEnabled;
      setPayload[STORAGE_KEYS.corsTarget] = incomingCors.corsTarget;
      setPayload[STORAGE_KEYS.corsInitiators] = incomingCors.corsInitiators;
      setPayload[STORAGE_KEYS.corsExtraHeaders] = incomingCors.corsExtraHeaders;
      setPayload[STORAGE_KEYS.corsExposeHeaders] = incomingCors.corsExposeHeaders;
    }
    await p(chrome.storage.local, "set", setPayload);
  });

  if (incomingCors) {
    const resp = await p(chrome.runtime, "sendMessage", {
      type: "SET_CORS_FROM_IMPORT",
      enabled: incomingCors.corsEnabled,
      origin: incomingCors.corsTarget,
      initiators: incomingCors.corsInitiators,
      extraHeaders: incomingCors.corsExtraHeaders,
      exposeHeaders: incomingCors.corsExposeHeaders
    }).catch((e) => ({ ok: false, error: String(e) }));
    if (resp && resp.ok === false) corsApplyError = resp.error || "未知错误";
  }

  closeImportDialog();
  await refreshAllLists();
  refreshPage();
  setActiveTab(activeTabName);

  if (incomingCors) {
    const data = await p(chrome.storage.local, "get", [
      STORAGE_KEYS.corsEnabled,
      STORAGE_KEYS.corsTarget,
      STORAGE_KEYS.corsInitiators,
      STORAGE_KEYS.corsExtraHeaders,
      STORAGE_KEYS.corsExposeHeaders
    ]);
    $("corsToggle").checked = !!data[STORAGE_KEYS.corsEnabled];
    $("corsOrigin").value = data[STORAGE_KEYS.corsTarget] || DEFAULTS.corsTarget;
    $("corsInitiators").value = data[STORAGE_KEYS.corsInitiators] || DEFAULTS.corsInitiators;
    $("corsExtraHeaders").value = data[STORAGE_KEYS.corsExtraHeaders] || "";
    $("corsExposeHeaders").value = data[STORAGE_KEYS.corsExposeHeaders] || "";
    updateCorsStatus($("corsToggle").checked);
    await refreshCorsStatus();
    if (corsApplyError) {
      $("corsError").hidden = false;
      $("corsError").textContent = "导入的跨域配置应用失败：" + corsApplyError;
    }
  }
}