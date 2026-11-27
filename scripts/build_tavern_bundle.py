"""将 data/playlist.json 的精简运行时索引注入 tavern/player_template.js，打包为可导入角色卡的酒馆助手脚本。"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_PLAYLIST = ROOT_DIR / "data" / "playlist.json"
TAVERN_DIR = ROOT_DIR / "tavern"
TEMPLATE_JS = TAVERN_DIR / "player_template.js"
OUT_JS = TAVERN_DIR / "player_script.js"
OUT_HELPER_JSON = TAVERN_DIR / "tavern_helper_script.json"


def build_runtime_payload(playlist: dict[str, Any], audio_base_url: str) -> dict[str, Any]:
    """提取前端播放器所需的最小运行时映射数据，压缩体积便于嵌进角色卡。"""
    slim_tracks: dict[str, Any] = {}
    for tid, t in playlist["tracks"].items():
        item: dict[str, Any] = {
            "id": t["id"],
            "name": t["name"],
            "short_tag": t["short_tag"],
            "static_filename": t.get("static_filename", ""),
            "scene_pools": t.get("scene_pools", []),
            "auto_fallback_ambient": bool(t.get("auto_fallback_ambient", False)),
        }
        if t.get("is_ep"):
            item["is_ep"] = True
        if t.get("audio_url"):
            item["audio_url"] = t["audio_url"]
        slim_tracks[tid] = item

    slim_pools: dict[str, Any] = {}
    for pname, p in playlist["pools"].items():
        slim_pools[pname] = {
            "layer": p["layer"],
            "track_ids": p["track_ids"],
        }

    hosting = dict(playlist.get("audio_hosting", {}))
    if audio_base_url:
        hosting["audio_base_url"] = audio_base_url.rstrip("/")

    payload: dict[str, Any] = {
        "schema_version": playlist.get("schema_version", "1.0.0"),
        "audio_hosting": hosting,
        "playback_defaults": playlist.get("playback_defaults", {}),
        "pools": slim_pools,
        "name_index": playlist["name_index"],
        "tracks": slim_tracks,
    }
    if isinstance(playlist.get("ui"), dict):
        payload["ui"] = playlist["ui"]
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="打包酒馆动态音乐播放器 JS 与酒馆助手导入 JSON")
    parser.add_argument("--playlist", type=Path, default=DEFAULT_PLAYLIST)
    parser.add_argument("--audio-base-url", default="", help="可选：预先写入脚本的默认静态音频仓 Base URL")
    parser.add_argument("--script-name", default="明日方舟动态音乐播放器", help="可选：酒馆助手脚本显示名称")
    parser.add_argument("--script-id", default="arknights-dynamic-bgm-player-v1", help="可选：酒馆助手脚本唯一 ID")
    parser.add_argument(
        "--script-info",
        default="解析回复顶端 <bgm>指令</bgm>（支持 96 首精选曲目歌名、9 大场景池与静音留白），自动交叉淡入淡出、脉冲回落、重 roll 快照回退与当前曲目反哺。",
        help="可选：酒馆助手脚本说明文字",
    )
    args = parser.parse_args()

    playlist = json.loads(args.playlist.read_text(encoding="utf-8"))
    template_src = TEMPLATE_JS.read_text(encoding="utf-8")
    if "__PLAYLIST_DATA__" not in template_src:
        raise RuntimeError("Placeholder __PLAYLIST_DATA__ not found in player_template.js")

    runtime_payload = build_runtime_payload(playlist, args.audio_base_url)
    payload_json = json.dumps(runtime_payload, ensure_ascii=False, separators=(",", ":"))
    bundled_js = template_src.replace("__PLAYLIST_DATA__", payload_json, 1)

    OUT_JS.write_text(bundled_js, encoding="utf-8")

    helper_script_obj = {
        "type": "script",
        "enabled": True,
        "name": args.script_name,
        "id": args.script_id,
        "content": bundled_js,
        "info": args.script_info,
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
    OUT_HELPER_JSON.write_text(
        json.dumps(helper_script_obj, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    print(f"Wrote {OUT_JS} ({OUT_JS.stat().st_size} bytes, {len(runtime_payload['tracks'])} tracks)")
    print(f"Wrote {OUT_HELPER_JSON} ({OUT_HELPER_JSON.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
