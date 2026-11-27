"""零依赖四方一致性审计脚本：校验世界书 <-> playlist.json <-> player_script.js <-> static_audio 严丝合缝。"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
PLAYLIST_PATH = ROOT_DIR / "data" / "playlist.json"
WORLDBOOK_PATH = ROOT_DIR / "worldbook" / "worldbook_tavern.json"
REGEX_PATH = ROOT_DIR / "tavern" / "regex_bgm_hide.json"
PLAYER_JS_PATH = ROOT_DIR / "tavern" / "player_script.js"
HELPER_JSON_PATH = ROOT_DIR / "tavern" / "tavern_helper_script.json"
STATIC_AUDIO_DIR = ROOT_DIR / "static_audio"

FORBIDDEN_WORLDBOOK_TERMS = ["蓝灯", "绿灯", "自动回落", "ak_bgm_dev_"]
FORBIDDEN_PLAYER_TOKENS = ["ak_bgm_dev_stream", "ak_bgm_dev_receive"]


def extract_embedded_playlist(player_js: str) -> dict:
    m = re.search(r"const\s+PLAYLIST_DATA\s*=\s*(\{.*?\});\s*\n", player_js, flags=re.S)
    if not m:
        raise RuntimeError("未能从 tavern/player_script.js 中解析出 PLAYLIST_DATA")
    return json.loads(m.group(1))


def main() -> int:
    errors: list[str] = []
    warnings: list[str] = []

    playlist = json.loads(PLAYLIST_PATH.read_text(encoding="utf-8"))
    worldbook = json.loads(WORLDBOOK_PATH.read_text(encoding="utf-8"))
    regex_raw = json.loads(REGEX_PATH.read_text(encoding="utf-8"))
    regex_list = regex_raw if isinstance(regex_raw, list) else [regex_raw]
    player_js = PLAYER_JS_PATH.read_text(encoding="utf-8")
    helper_json = json.loads(HELPER_JSON_PATH.read_text(encoding="utf-8"))

    if not any(r.get("markdownOnly") for r in regex_list):
        errors.append("regex_bgm_hide.json 缺少 markdownOnly 展示正则")
    if not any(r.get("promptOnly") for r in regex_list):
        errors.append("regex_bgm_hide.json 缺少 promptOnly 提示词清理正则")

    tracks: dict = playlist["tracks"]
    pools: dict = playlist["pools"]
    name_index: dict[str, str] = playlist["name_index"]

    # 1. 校验 player_script.js 与 tavern_helper_script.json 同步及无后门残留
    if helper_json.get("content") != player_js:
        errors.append("tavern_helper_script.json 的 content 与 tavern/player_script.js 不一致，请重新运行 build_tavern_bundle.py")

    for bad in FORBIDDEN_PLAYER_TOKENS:
        if bad in player_js:
            errors.append(f"player_script.js 仍残留测试后门标识: {bad}")

    embedded = extract_embedded_playlist(player_js)
    if set(embedded["tracks"].keys()) != set(tracks.keys()):
        errors.append("player_script.js 内嵌曲目 ID 与 data/playlist.json 不一致")
    if set(embedded["pools"].keys()) != set(pools.keys()):
        errors.append("player_script.js 内嵌场景池与 data/playlist.json 不一致")

    # 2. 校验世界书条目中列出的所有场景池名、歌名与触发词规则
    entries = worldbook.get("entries", {})
    if not entries:
        errors.append("worldbook_tavern.json entries 为空")

    for eid, entry in entries.items():
        comment = entry.get("comment", f"entry#{eid}")
        content = entry.get("content", "")
        for bad in FORBIDDEN_WORLDBOOK_TERMS:
            if bad in content:
                errors.append(f"世界书[{comment}]出现禁用内部机制词汇: {bad}")

        # 触发词防单字误触发（仅针对非常驻条目的 key）
        if not entry.get("constant", False):
            for kw in entry.get("key", []):
                if len(str(kw).strip()) <= 1:
                    errors.append(f"世界书[{comment}]存在高风险单字触发词: {kw!r}")

        # 校验九大场景池加粗项
        for pool_match in re.finditer(r"-\s+\*\*([^*]+)\*\*\s*：", content):
            pool_name = pool_match.group(1).strip()
            if pool_name not in pools:
                errors.append(f"世界书[{comment}]引用的场景池不存在于 playlist.json: {pool_name}")

        # 校验每首以 "歌名 [短标]" 形式出现的歌曲
        for line in content.splitlines():
            # 总纲里的场景池整行格式为 "- **池名**：歌A [标]、歌B [标]"
            if line.startswith("- **") and "**：" in line:
                items_part = line.split("**：", 1)[1]
                for seg in items_part.split("]、"):
                    seg = seg.strip()
                    if "[" in seg:
                        song_name = seg.split("[", 1)[0].strip()
                        if song_name.lower() not in name_index:
                            errors.append(f"世界书[{comment}]总纲歌名未收录进 name_index: {song_name!r}")
            elif line.startswith("- ") and "[" in line:
                song_name = line[2:].split("[", 1)[0].strip()
                if song_name.lower() not in name_index:
                    errors.append(f"世界书[{comment}]地区歌名未收录进 name_index: {song_name!r}")

    # 3. 校验静态音频文件实际存在性（优先检查 static_audio/ 目录；若未生成则检查 manifest.json）
    manifest_path = STATIC_AUDIO_DIR / "manifest.json"
    if STATIC_AUDIO_DIR.is_dir():
        missing_files = []
        empty_files = []
        for tid, t in tracks.items():
            fn = t.get("static_filename", "")
            if t.get("audio_url") and not fn:
                continue
            fp = STATIC_AUDIO_DIR / fn
            if not fn or not fp.is_file():
                missing_files.append(f"{tid} -> {fn}")
            elif fp.stat().st_size < 1024:
                empty_files.append(f"{tid} -> {fn} ({fp.stat().st_size}B)")
        if missing_files:
            errors.append(f"static_audio/ 缺失 {len(missing_files)} 个音频文件，如: {', '.join(missing_files[:5])}")
        if empty_files:
            errors.append(f"static_audio/ 存在过小疑似损坏音频: {', '.join(empty_files[:5])}")

        if manifest_path.is_file():
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            m_tracks = {item.get("id") for item in manifest.get("tracks", []) if isinstance(item, dict)}
            if m_tracks and m_tracks != set(tracks.keys()):
                warnings.append("static_audio/manifest.json 曲目集合与 data/playlist.json 有差异")
    else:
        warnings.append("本地未检测到 static_audio/ 目录，跳过本地音频文件实盘检查")

    print(f"[Audit] Tracks={len(tracks)} | Pools={len(pools)} | WorldbookEntries={len(entries)}")
    for w in warnings:
        print(f"  WARN: {w}")
    for e in errors:
        print(f"  FAIL: {e}")

    if errors:
        print(f"[Audit] FAILED with {len(errors)} error(s).")
        return 1
    print("[Audit] ALL PASSED.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
