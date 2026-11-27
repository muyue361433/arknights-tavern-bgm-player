# 酒馆通用流式与变量调试器（SillyTavern Universal Dev Mock）

一套单文件、零外部依赖的 **SillyTavern + 酒馆助手（JS-Slash-Runner）通用全局调试脚本**，完全与具体角色卡解耦。

专门用来在不消耗任何真实模型 Token、也不改动你原本配好的 API 地址 / Key / 预设的前提下，在本地酒馆里实测任意角色卡的：
- 世界书绿灯关键词激活与条目注入顺序
- 正则替换、流式半截预隐藏与 DOM 闪烁排查
- 变量读写（`chat` / `global` / `character` / `preset`）与楼层重 roll / 删楼事件闭环

> **不会看代码或看不懂抓出来的数据？**
> 直接把面板里的提示词透视切到 **全文**（或点 **复制JSON**），把抓到的完整 `messages` 或变量 JSON 直接丢给你的 AI Agent 帮忙诊断就行——绝大部分世界书漏触发、正则没剥干净或状态机错位都能一眼看出来。

---

## 安装与卸载

1. 打开酒馆助手的 **「全局脚本库」**。
2. 导入 [tavern_dev_mock_script.json](tavern_dev_mock_script.json) 并启用即可（或新建一条全局脚本，把 [tavern_dev_mock.js](tavern_dev_mock.js) 源码直接贴进去）。
3. 彻底不用时，先点面板上的关闭接管（恢复原始请求通道），再在全局脚本库里关闭或删除即可。

---

## 人工界面调试怎么用

导入启用后，酒馆页面左下角会出现可拖拽的 `MOCK` 小浮窗：

1. **开启接管 / 无损回退**：点 **已关闭 ➔ 接管中**（绿灯）。此时只有发往 `/api/backends/chat-completions/generate` 与 `/api/backends/text-completions/generate` 的请求会被拦截在浏览器本地，你原本填的 API URL、Key 和预设完全不动；测完点一下即可无损退回真模型。
2. **模拟流式吐字与自定义预设**：在 **「流式与透视」** 页签点通用示例预设，或自己写一段测试回复；常用的角色卡回复可以直接点 **+存预设** 保存在本地浏览器里，也可调节每次吐字数与毫秒间隔，然后像平时一样在酒馆点发送或重 roll（Swipe）。
3. **界面设断点抓正则闪烁**：在 **「流式断点」** 输入框里填数字（如 `12`，表示吐到第 12 个字暂停）或匹配词（如 `</status>`、`</bgm>`，表示吐到该片段末尾暂停）。发消息后会精准卡在半截流式状态，方便你用肉眼或开发者工具检查页面有没有闪出原始标签，检查完点 **继续断点吐字** 即可放行剩余内容。
4. **提示词透视（查世界书与注入）**：每次触发发送或重 roll，下方都会列出酒馆刚才实际打包的完整 `messages`；点 **全文** 可解除单条 260 字截断限制，点 **复制JSON** 可一键复制最近一次请求全貌交给 Agent 分析。
5. **多作用域变量与楼层/事件体检**：切到 **「变量与楼层」** 页签可切换 `chat` / `global` / `character` / `preset` 作用域读写变量 JSON，还能一键新建空白测试房、直接插入假 AI 楼层、删最后一楼（会补发原生 `MESSAGE_DELETED` 事件），以及点击 **查全部监听** 排查有没有重复注册事件监听器。

---

## 自动化与 Agent 联动接口（`window.__TAVERN_DEV_MOCK__`）

调试器在主窗口挂了统一的编程控制接口，配合 Playwright / CDP 无需点击脆性 DOM 按钮即可完成端到端自动化验证：

- `enable()` / `disable()` / `isEnabled()`：切换接管与无损回退（`disable()` 会将 `window.fetch` 按原始引用精确还原）。
- `queueReply(textOrOpts)` / `clearQueue()` / `setDefaultReply(text)`：排入模拟回复，支持 `{ chunkSize, chunkDelayMs, pauseAfterChars, pauseMatch }` 确定性断点参数。
- `resume()` / `isPausedAtBreakpoint()`：放行被断点挂起的流式吐字。
- `getLastPrompt()` / `getCapturedRequests()` / `clearCaptured()`：读取截获的完整请求体与 `messages` 列表。
- `getVars(scope)` / `setVars(data, scope)` / `newChat()` / `addMessages(list)` / `deleteLastMessage()` / `getListenerCounts(names?)`。
- `setPresetReplies(list)`：供特定角色卡或测试脚本临时注入专属快捷预设按钮。
- `getState()` / `subscribe(fn)`：获取或监听调试器当前运行状态。

如果修改了 [tavern_dev_mock.js](tavern_dev_mock.js)，运行以下命令重新打包 JSON 产物：
```bash
python tools/tavern_dev_mock/build_dev_mock_bundle.py
```
