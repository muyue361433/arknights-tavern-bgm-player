# 酒馆动态音乐播放器（SillyTavern Dynamic BGM）

一套面向 **SillyTavern（酒馆）+ 酒馆助手（JS-Slash-Runner）** 的动态配乐系统：由 AI 在剧情氛围转折时按需输出轻量指令，前端在流式输出窗口无闪烁切换背景音轨，并在楼层渲染、提示词净化与重 roll / 删楼回退上保持状态闭环。

仓库同时提供**开箱即用的《明日方舟》96 首精选成品**，以及可抽离复用给其他世界观角色卡的**通用播放器壳子与 Agent 配乐工作流**——按你的需求选下面对应的一条路看即可：

- **只想直接用现成方舟成品 / 把这套音乐塞进已有方舟角色卡**
  请看 [成品功能简介与使用指南](tavern/README.md)（内含直接导入 `dist/arknights_bgm_card.png` 试玩、常见注意事项以及 `--base-png` 一键合卡命令）。

- **想把这套播放器壳子换套曲库用到别的作品里 / 让自己的 Agent 跟着工作流扒链配乐**
  请看 [通用播放器壳子与 Agent 配乐工作流指南](docs/通用壳子与工作流指南.md)（内含四层解耦架构、`playlist.json` 数据契约、`audio_url` 免建仓直链接入，以及给 Agent 跑的四步制卡与探链规范）。

---

## 附带调试工具

- **免额度流式与变量调试器**：[tools/tavern_dev_mock/README.md](tools/tavern_dev_mock/README.md)
  独立于成品角色卡之外的全局调试脚本（`tools/tavern_dev_mock/tavern_dev_mock_script.json`），可在不消耗真实模型 API 额度的前提下，在本地酒馆内完成流式断点检查、提示词透视、变量读写与重 roll / 删楼验证。

## 仓库目录速览

- `dist/`：打包好的《明日方舟》成品角色卡（`arknights_bgm_card.png` / `.json`）
- `tavern/`：播放器模板源码（`player_template.js`）、3 条无痕隐藏局部正则（`regex_bgm_hide.json`）、打包产物及成品指南
- `worldbook/`：十区世界书文本与酒馆导入文件（`worldbook_tavern.json`）
- `data/`：精选曲库映射清单（`playlist.json`）与全量目录摘要
- `scripts/`：曲库构建、静态音频拉取转码、角色卡脚本打包（`build_tavern_bundle.py`）、合卡导出（`build_character_card.py`）及四方审计（`audit_bundle.py`）
- `tests/`：离线 Web Streams + 本地酒馆真机端到端回归测试（`e2e_mock_verify.mjs`）
- `tools/tavern_dev_mock/`：通用酒馆流式与变量调试器
- `docs/`：通用壳子与 Agent 工作流指南，以及开发记录
