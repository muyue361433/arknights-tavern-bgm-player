"""将 tavern_dev_mock.js 打包为可直接导入 SillyTavern 酒馆助手全局脚本库的 JSON。"""

from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC_JS = HERE / "tavern_dev_mock.js"
OUT_JSON = HERE / "tavern_dev_mock_script.json"


def main() -> None:
    code = SRC_JS.read_text(encoding="utf-8")
    obj = {
        "type": "script",
        "enabled": True,
        "name": "酒馆通用流式与变量调试器",
        "id": "sillytavern-universal-dev-mock-v1",
        "content": code,
        "info": "一键开关无损接管生成请求（不动原有 API 与 Key），支持慢速流式模拟、断点暂停、提示词透视、变量覆写与楼层测试，并暴露 window.__TAVERN_DEV_MOCK__ 供自动化联动。",
        "button": {
            "enabled": False,
            "buttons": [],
        },
        "data": {},
        "export_with": {
            "data": False,
            "button": False,
        },
    }
    OUT_JSON.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {OUT_JSON} ({OUT_JSON.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
