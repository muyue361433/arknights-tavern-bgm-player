"""将最新打包的角色卡 PNG 与全局调试器脚本直接写入本地 SillyTavern 用户目录（先自动备份，写完回读自检）。"""

from __future__ import annotations

import argparse
import base64
import datetime
import json
import shutil
import struct
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_ST_USER_DIR = Path(r"./SillyTavern/data/default-user")
SRC_CARD_PNG = ROOT_DIR / "dist" / "arknights_bgm_card.png"
SRC_WORLDBOOK_JSON = ROOT_DIR / "worldbook" / "worldbook_tavern.json"
SRC_DEV_MOCK_JSON = ROOT_DIR / "tools" / "tavern_dev_mock" / "tavern_dev_mock_script.json"
BACKUP_DIR = ROOT_DIR / ".tmp-install-backups"
PNG_SIG = b"\x89PNG\r\n\x1a\n"


def read_png_card_meta(png_path: Path) -> dict[str, Any]:
    buf = png_path.read_bytes()
    if not buf.startswith(PNG_SIG):
        raise RuntimeError(f"非有效 PNG 文件: {png_path}")
    pos = len(PNG_SIG)
    while pos < len(buf):
        length = struct.unpack(">I", buf[pos : pos + 4])[0]
        ctype = buf[pos + 4 : pos + 8]
        cdata = buf[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"tEXt" and b"\x00" in cdata:
            key, val = cdata.split(b"\x00", 1)
            if key.lower() in (b"ccv3", b"chara"):
                return json.loads(base64.b64decode(val).decode("utf-8"))
    raise RuntimeError(f"PNG 中未找到角色卡数据块: {png_path}")


def update_global_script_in_settings(obj: Any, mock_script: dict[str, Any]) -> int:
    """在 settings.json 任意嵌套的酒馆助手 scripts 数组中按 name 更新调试器脚本。"""
    updated = 0
    if isinstance(obj, dict):
        scripts = obj.get("scripts")
        if isinstance(scripts, list) and any(isinstance(x, dict) and x.get("type") == "script" for x in scripts):
            for item in scripts:
                if isinstance(item, dict) and item.get("name") == mock_script["name"]:
                    item["content"] = mock_script["content"]
                    item["info"] = mock_script["info"]
                    item["enabled"] = True
                    updated += 1
        for v in obj.values():
            if isinstance(v, (dict, list)):
                updated += update_global_script_in_settings(v, mock_script)
    elif isinstance(obj, list):
        for v in obj:
            if isinstance(v, (dict, list)):
                updated += update_global_script_in_settings(v, mock_script)
    return updated


def main() -> None:
    parser = argparse.ArgumentParser(description="将最新测试卡与全局调试器同步写入本地 SillyTavern 目录")
    parser.add_argument("--st-user-dir", type=Path, default=DEFAULT_ST_USER_DIR)
    parser.add_argument("--card-filename", default="罗德岛BGM播放器测试卡.png")
    args = parser.parse_args()

    st_user = args.st_user_dir
    if not st_user.is_dir():
        raise FileNotFoundError(f"未找到 SillyTavern 用户目录: {st_user}")

    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)

    # 1. 备份并更新角色卡 PNG
    dst_card = st_user / "characters" / args.card_filename
    if dst_card.is_file():
        bak_card = BACKUP_DIR / f"{dst_card.stem}.{stamp}.png"
        shutil.copy2(dst_card, bak_card)
        print(f"已备份原角色卡 -> {bak_card}")

    shutil.copy2(SRC_CARD_PNG, dst_card)
    verified_card = read_png_card_meta(dst_card)
    card_script_len = len(verified_card["data"]["extensions"]["tavern_helper"]["scripts"][0]["content"])
    print(f"已写入角色卡 -> {dst_card} (scripts={len(verified_card['data']['extensions']['tavern_helper']['scripts'])}, content={card_script_len} chars)")

    # 1.5 同步更新绑定的独立世界书 JSON（SillyTavern 运行时认 worlds/<world_name>.json）
    world_name = (verified_card.get("data", {}).get("extensions", {}) or {}).get("world")
    if world_name and SRC_WORLDBOOK_JSON.is_file():
        worlds_dir = st_user / "worlds"
        worlds_dir.mkdir(parents=True, exist_ok=True)
        dst_world = worlds_dir / f"{world_name}.json"
        if dst_world.is_file():
            bak_world = BACKUP_DIR / f"{dst_world.stem}.{stamp}.json"
            shutil.copy2(dst_world, bak_world)
            print(f"已备份原世界书 -> {bak_world}")
        wb_payload = json.loads(SRC_WORLDBOOK_JSON.read_text(encoding="utf-8"))
        dst_world.write_text(json.dumps(wb_payload, ensure_ascii=False, indent=2), encoding="utf-8")
        reloaded_wb = json.loads(dst_world.read_text(encoding="utf-8"))
        assert len(reloaded_wb.get("entries", {})) == len(wb_payload.get("entries", {}))
        print(f"已写入绑定世界书 -> {dst_world} (entries={len(reloaded_wb.get('entries', {}))})")

    # 2. 备份并更新 settings.json 中的全局调试器脚本
    settings_path = st_user / "settings.json"
    if settings_path.is_file():
        bak_settings = BACKUP_DIR / f"settings.{stamp}.json"
        shutil.copy2(settings_path, bak_settings)
        print(f"已备份原 settings.json -> {bak_settings}")

        settings_obj = json.loads(settings_path.read_text(encoding="utf-8"))
        mock_script = json.loads(SRC_DEV_MOCK_JSON.read_text(encoding="utf-8"))
        hits = update_global_script_in_settings(settings_obj, mock_script)
        if hits == 0:
            raise RuntimeError("settings.json 中未找到名为「酒馆通用流式与变量调试器」的全局脚本条目")

        settings_path.write_text(json.dumps(settings_obj, ensure_ascii=False, indent=4), encoding="utf-8")

        # 回读校验
        reloaded = json.loads(settings_path.read_text(encoding="utf-8"))
        verify_hits = update_global_script_in_settings(copy_obj := json.loads(json.dumps(reloaded)), mock_script)
        assert verify_hits == hits
        print(f"已更新全局脚本 -> {settings_path} (命中 {hits} 条，已回读校验一致)")


if __name__ == "__main__":
    main()
