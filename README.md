# PageForge

> 样式管理、脚本注入与跨域调试一体化浏览器扩展

PageForge 是一款基于 Manifest V3 的浏览器扩展，为开发者提供在任意页面上快速注入自定义 **CSS 样式** 与 **JavaScript 脚本** 的能力，并内置**本地跨域调试**开关，无需修改后端即可解决开发阶段的 CORS 问题。

---

## ✨ 功能特性

- 🎨 **样式管理**：为任意站点注入自定义 CSS，支持 URL 匹配、启用/禁用、拖拽排序。
- ⚡ **脚本管理**：在页面主世界（MAIN world）注入 JavaScript，绕过页面 CSP 限制执行。
- 🌐 **跨域调试**：通过 `declarativeNetRequest` 动态回写 CORS 响应头，支持多目标 Origin、通配符 `*`、自定义请求/响应头。
- 🖥️ **侧边栏面板**：基于 `chrome.sidePanel` 的面板，随时开关，不占用标签页。
- 🌓 **主题切换**：暗色 / 亮色 / 跟随系统三档主题。
- 🔀 **视图切换**：卡片 / 列表两种展示方式，支持关键词搜索。
- 📦 **导入 / 导出**：规则可导出为 JSON 备份，支持合并或覆盖式导入（含冲突提示）。
- 🧩 **代码编辑器**：带行号、语法高亮、Tab 缩进、`Ctrl/Cmd + S` 快捷保存的轻量编辑器。
- 🚨 **脚本执行状态**：脚本执行失败时在列表上显示错误标签，可点击查看详细堆栈。
- 📌 **URL 匹配模式**：支持留空（全部）、通配符、完整 URL、路径前缀等多种匹配方式。

---

## 📁 项目结构

```
PageForge/
├── manifest.json          # 扩展清单（Manifest V3）
├── background.js          # Service Worker：CORS 规则、脚本注入、状态管理
├── content.js             # 内容脚本：应用样式、触发脚本注入、焦点检测
├── ui/
│   ├── panel.html         # 侧边栏面板结构
│   ├── panel.css          # 面板样式（含明暗主题、玻璃拟态）
│   └── panel.js           # 面板逻辑（列表渲染、编辑器、导入导出）
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

> 注：本 README 中的 HTML/CSS/JS 文件路径默认与 `manifest.json` 中 `side_panel.default_path`（`ui/panel.html`）保持一致，请根据实际目录结构调整。

---

## 🚀 安装

### 开发模式加载（Chrome / Edge）

1. 下载或克隆本项目到本地。
2. 打开浏览器扩展管理页：
   - Chrome：`chrome://extensions/`
   - Edge：`edge://extensions/`
3. 开启右上角的 **开发者模式**。
4. 点击 **加载已解压的扩展程序**，选择项目根目录。
5. 扩展安装完成后，点击工具栏中的 PageForge 图标即可打开侧边栏。

### Firefox

本项目已声明 `browser_specific_settings.gecko`，可在 Firefox 中通过 `about:debugging#/runtime/this-firefox` → **临时载入附加组件** 选择 `manifest.json` 加载。

> 注意：Firefox 对 `sidePanel` 与 `declarativeNetRequest` 的支持与 Chrome 存在差异，部分功能可能降级或不可用。若 `sidePanel` 不可用，扩展会自动退化为在新标签页中打开面板（见 `background.js` 中的 `initPanelBehavior`）。

---

## 📖 使用指南

### 样式管理

1. 切换到 **样式管理** 标签页。
2. 点击 **新建样式**。
3. 填写：
   - **名称**：便于识别的自定义名称。
   - **URL 匹配模式**：决定该样式在哪些页面生效（见下方说明）。
   - **代码**：填写 CSS 内容。
4. 点击 **保存**，样式会立即注入当前匹配的页面。

### 脚本管理

1. 切换到 **脚本管理** 标签页。
2. 点击 **新建脚本**，填写名称、URL 匹配模式与 JavaScript 代码。
3. 保存后扩展会请求在页面 **主世界** 中执行脚本（通过 `chrome.scripting.executeScript`，`world: "MAIN"`）。
4. 若脚本执行失败，列表中会出现红色 **执行失败** 标签，点击可查看错误详情。
5. 脚本的启用/禁用会触发页面刷新；若有输入框处于聚焦状态，会先弹出确认提示。

### 跨域设置

1. 切换到 **跨域设置** 标签页。
2. 打开顶部开关启用跨域调试。
3. 配置：
   - **目标 Origin**：回写的 `Access-Control-Allow-Origin` 值，多个用逗号分隔；填 `*` 时自动禁用凭证。
   - **允许的发起方**：逗号分隔的域名，默认 `localhost,127.0.0.1`。
   - **额外允许的请求头**：追加到 `Access-Control-Allow-Headers`。
   - **暴露的响应头**：写入 `Access-Control-Expose-Headers`。
4. 面板会显示当前已写入的规则数量与明细。

> ⚠️ **安全提示**：跨域调试仅用于本地开发，长期开启会破坏同源安全策略，请勿在生产环境使用。

---

## 🔍 URL 匹配模式说明

| 写法 | 含义 |
| --- | --- |
| 留空 或 `*` | 匹配所有页面 |
| `example.com` | 自动匹配 `*://example.com/*` |
| `*.example.com` | 匹配所有子域名 |
| `https://a.com/path/*` | 完整通配符匹配 |
| `/api/*` | 仅匹配当前站点路径部分（`pathname + search`） |

匹配逻辑实现位于 `content.js` 的 `matchPattern` 函数中，会先对模式做正则转义，再将 `*` 替换为 `.*` 进行整串匹配。

---

## 🛠️ 技术实现要点

### 样式注入

- 内容脚本在 `document_start` 阶段读取 `sessionStorage` 中的样式缓存并同步应用，减少首屏闪烁。
- 异步从 `chrome.storage.local` 读取匹配的样式规则，合并后注入到 `<style id="utk-style">` 中。

### 脚本注入

- 内容脚本通过 `chrome.runtime.sendMessage` 请求后台注入，后台使用
  `chrome.scripting.executeScript({ world: "MAIN" })` 在页面主世界执行。
- **关于 CSP 的准确说明**：主世界执行仍受页面 CSP 约束。若页面 CSP 缺少
  `unsafe-eval`，内部使用 `new Function` 的注入会被拦截并上报错误。
  扩展无法"绕过"页面 CSP，只能规避扩展自身 CSP。
- 若注入失败，回退到隔离世界执行并上报错误（隔离世界不受页面 CSP 限制，
  但无法访问页面 JS 变量）。
- 脚本执行状态按 `tabId` 维护在内存 Map 中，并同步写入 `storage.session`，
  面板关闭重开后仍可查看错误信息。
  
### 跨域规则

- 使用 `declarativeNetRequest.updateDynamicRules` 动态管理规则，规则 ID 固定区间 `1–20`。
- 规则仅作用于 `resourceTypes: ["xmlhttprequest"]`，条件 `initiatorDomains` 限制发起方。
- 通配符 `*` 场景下不写入 `Access-Control-Allow-Credentials`。

### 面板行为

- 优先使用 `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`。
- 若环境不支持 `sidePanel` API 或设置失败，自动退化为 `chrome.action.onClicked` 打开新标签页。

---

## 🔐 权限说明

| 权限 | 用途 |
| --- | --- |
| `storage` | 保存规则、主题、视图偏好与 CORS 配置 |
| `scripting` | 在页面主世界注入用户脚本 |
| `activeTab` | 获取当前活动标签页信息 |
| `declarativeNetRequest` | 动态管理 CORS 响应头规则 |
| `host_permissions: <all_urls>` | 在所有站点应用样式与脚本 |

---

## 📤 导入 / 导出格式

导出的 JSON 结构如下：

```json
{
  "version": 1,
  "exportedAt": "2025-01-01T00:00:00.000Z",
  "styles": [
    {
      "id": "abc123",
      "name": "示例样式",
      "urlPattern": "example.com",
      "css": "body { background: #000; }",
      "enabled": true
    }
  ],
  "scripts": [
    {
      "id": "def456",
      "name": "示例脚本",
      "urlPattern": "",
      "code": "console.log('hello');",
      "enabled": true
    }
  ]
}
```

- **合并导入**：按 `id` 合并，同 `id` 以导入文件为准覆盖。
- **覆盖导入**：直接替换现有 `styles` 与 `scripts`。
- 导入前会提示同 `id` 冲突数量与名称。

> 导出**不包含**主题、展示方式与跨域设置。

---

## 🧪 开发

本项目为纯静态扩展，无需构建步骤：

1. 修改源码后，在扩展管理页点击 **重新加载** 图标。
2. 若修改的是 `content.js`，需刷新目标页面以使内容脚本重新注入。
3. 若修改的是 `background.js`，Service Worker 会自动重启；也可在扩展管理页点击 **Service Worker** 链接手动检查。

### 调试建议

- 面板调试：右键侧边栏 → **检查**。
- 内容脚本调试：在页面 DevTools 的 **Sources → Content scripts** 中查找 `content.js`。
- 后台调试：扩展管理页点击 **Service Worker** 打开独立 DevTools。

---

## ⚠️ 已知限制

- 脚本注入依赖 `chrome.scripting.executeScript` 的 `world: "MAIN"` 能力，旧版浏览器可能不支持。
- 脚本切换启用状态会刷新页面，可能丢失页面未保存内容（已加焦点检测确认）。
- CORS 规则最多支持 20 个目标 Origin。
- 跨域规则仅对 `xmlhttprequest` 类型请求生效，不覆盖 `fetch` 之外的资源类型（如 `image`、`script`）。
- 代码高亮为简化实现，仅用于辅助阅读，不影响实际执行。

---

## 📄 许可证

本项目未指定开源许可证。如需在开源场景使用，建议补充 `LICENSE` 文件（如 MIT）。

---

## 🤝 贡献

欢迎提交 Issue 或 Pull Request 改进本项目。

---

## 🙏 致谢

感谢所有为浏览器扩展生态做出贡献的开发者与开源项目。
