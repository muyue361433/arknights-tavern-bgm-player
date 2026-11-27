"""一键打包角色卡脚本：将世界书、局部正则与酒馆助手脚本合并导出为标准 V2/V3 JSON 与 PNG 角色卡。"""

from __future__ import annotations

import argparse
import base64
import copy
import json
import struct
import zipfile
import zlib
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_WORLDBOOK = ROOT_DIR / "worldbook" / "worldbook_tavern.json"
DEFAULT_REGEX = ROOT_DIR / "tavern" / "regex_bgm_hide.json"
DEFAULT_HELPER_SCRIPT = ROOT_DIR / "tavern" / "tavern_helper_script.json"
DEFAULT_OUT_DIR = ROOT_DIR / "dist"

PNG_SIG = b"\x89PNG\r\n\x1a\n"


def worldbook_to_v2_character_book(wb_data: dict[str, Any], name: str = "明日方舟动态音乐世界书") -> dict[str, Any]:
    """将 SillyTavern 独立世界书 JSON 转换为角色卡内嵌 character_book 格式。"""
    entries_raw = wb_data.get("entries", {})
    iter_entries = entries_raw if isinstance(entries_raw, list) else list(entries_raw.values())
    converted: list[dict[str, Any]] = []

    for idx, entry in enumerate(iter_entries):
        pos_num = int(entry.get("position", 0) or 0)
        converted.append({
            "id": entry.get("uid", idx),
            "keys": list(entry.get("key", [])),
            "secondary_keys": list(entry.get("keysecondary", [])),
            "comment": entry.get("comment", ""),
            "content": entry.get("content", ""),
            "constant": bool(entry.get("constant", False)),
            "selective": bool(entry.get("selective", True)),
            "insertion_order": int(entry.get("order", 100) or 100),
            "enabled": not bool(entry.get("disable", False)),
            "position": "before_char" if pos_num == 0 else "after_char",
            "use_regex": True,
            "extensions": {
                "position": pos_num,
                "probability": int(entry.get("probability", 100) or 100),
                "useProbability": bool(entry.get("useProbability", True)),
                "depth": int(entry.get("depth", 4) or 4),
                "role": int(entry.get("role", 0) or 0),
            },
        })

    return {
        "name": name,
        "entries": converted,
    }


def make_placeholder_png(width: int = 256, height: int = 256) -> bytes:
    """零依赖生成一张罗德岛深蓝配色的最小合法 PNG 底图。"""
    raw_rows = bytearray()
    for y in range(height):
        raw_rows.append(0)  # filter type 0
        for x in range(width):
            # 简洁深青灰底色 + 中心青蓝微光菱形
            dx = abs(x - width // 2)
            dy = abs(y - height // 2)
            in_diamond = (dx + dy) < 52 and (dx + dy) > 36
            if in_diamond:
                raw_rows.extend((34, 187, 255))
            else:
                raw_rows.extend((18, 24, 34))

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    idat = zlib.compress(bytes(raw_rows), level=6)
    return PNG_SIG + build_png_chunk(b"IHDR", ihdr) + build_png_chunk(b"IDAT", idat) + build_png_chunk(b"IEND", b"")


def parse_png_chunks(buf: bytes) -> list[tuple[bytes, bytes]]:
    if not buf.startswith(PNG_SIG):
        raise ValueError("输入文件不是有效的 PNG 图片")
    chunks: list[tuple[bytes, bytes]] = []
    pos = len(PNG_SIG)
    while pos < len(buf):
        length = struct.unpack(">I", buf[pos : pos + 4])[0]
        ctype = buf[pos + 4 : pos + 8]
        cdata = buf[pos + 8 : pos + 8 + length]
        chunks.append((ctype, cdata))
        pos += 12 + length
        if ctype == b"IEND":
            break
    return chunks


def build_png_chunk(ctype: bytes, cdata: bytes) -> bytes:
    crc = zlib.crc32(ctype + cdata) & 0xFFFFFFFF
    return struct.pack(">I", len(cdata)) + ctype + cdata + struct.pack(">I", crc)


def make_text_chunk(keyword: str, payload_obj: dict[str, Any]) -> tuple[bytes, bytes]:
    b64 = base64.b64encode(json.dumps(payload_obj, ensure_ascii=False).encode("utf-8"))
    return b"tEXt", keyword.encode("latin-1") + b"\x00" + b64


def extract_card_from_png(chunks: list[tuple[bytes, bytes]]) -> dict[str, Any] | None:
    for preferred in (b"ccv3", b"chara"):
        for ctype, cdata in chunks:
            if ctype == b"tEXt" and b"\x00" in cdata:
                key, val = cdata.split(b"\x00", 1)
                if key.lower() == preferred:
                    try:
                        return json.loads(base64.b64decode(val).decode("utf-8"))
                    except Exception:
                        pass
    return None


def upsert_by_id(items: list[dict[str, Any]], new_item: dict[str, Any]) -> list[dict[str, Any]]:
    new_id = new_item.get("id")
    out = [x for x in items if not (new_id and isinstance(x, dict) and x.get("id") == new_id)]
    out.append(new_item)
    return out


def build_base_card(char_name: str) -> dict[str, Any]:
    return {
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": {
            "name": char_name,
            "description": "集成《明日方舟》96 首精选曲库、9 大场景池、十区按需扩展世界书、流式无痕隐藏正则与酒馆助手播放器脚本的成品模板卡；可直接开聊试听，也可将卡内的世界书、局部正则与角色脚本加载到任意方舟角色卡中复用。",
            "personality": "",
            "scenario": "罗德岛本舰及泰拉各地的剧情演绎舞台。",
            "first_mes": "夜色低垂，舰桥的指示灯在暗处平稳明灭。空气中流淌着熟悉的白噪音，今天想去哪一片区域看看？",
            "mes_example": "",
            "creator_notes": "含《明日方舟》动态音乐播放器完整三件套（十区世界书 + 3 条局部隐藏正则 + 酒馆助手角色脚本）。需先安装并启用「酒馆助手（JS-Slash-Runner）」，导卡时请允许角色卡脚本与局部正则；若与全屏前端/立绘卡共用，请确保本卡的 <bgm> 隐藏正则排在前端渲染正则之前（第一位）；外部音频直链请求域名：muyue361433.github.io（可在右下角悬浮窗替换为自定义静态源）。",
            "system_prompt": "",
            "post_history_instructions": "",
            "tags": ["Arknights", "BGM", "TavernHelper"],
            "creator": "沐月 & 点墨",
            "character_version": "1.0.0",
            "alternate_greetings": [],
            "extensions": {
                "regex_scripts": [],
                "tavern_helper": {
                    "scripts": [],
                    "variables": {},
                },
            },
        },
    }


OBSOLETE_REGEX_IDS = {"ak-bgm-fold-rich-0001", "ak-bgm-fold-plain-0002"}


def merge_card_components(
    card_obj: dict[str, Any],
    wb_data: dict[str, Any],
    regex_obj: dict[str, Any] | list[dict[str, Any]],
    script_obj: dict[str, Any],
    char_name: str | None = None,
) -> dict[str, Any]:
    card = copy.deepcopy(card_obj)
    data = card.setdefault("data", {})
    if char_name:
        data["name"] = char_name

    data["character_book"] = worldbook_to_v2_character_book(wb_data, name=f"{data.get('name', '方舟')} · BGM世界书")
    exts = data.setdefault("extensions", {})
    exts["world"] = data["character_book"]["name"]

    # 局部正则（清理旧版折叠正则与同 ID 项后置于列表最前面，防止与全屏前端/立绘匹配抢跑冲突）
    existing_regex = exts.get("regex_scripts")
    if not isinstance(existing_regex, list):
        existing_regex = []
    regex_items = regex_obj if isinstance(regex_obj, list) else [regex_obj]
    managed_ids = OBSOLETE_REGEX_IDS | {rx.get("id") for rx in regex_items if isinstance(rx, dict) and rx.get("id")}
    remaining_regex = [
        x for x in existing_regex if not (isinstance(x, dict) and x.get("id") in managed_ids)
    ]
    exts["regex_scripts"] = [*regex_items, *remaining_regex]

    # 酒馆助手局部脚本（兼容新版 tavern_helper 对象结构）
    th = exts.get("tavern_helper")
    if not isinstance(th, dict):
        th = {"scripts": [], "variables": {}}
    scripts = th.get("scripts")
    if not isinstance(scripts, list):
        scripts = []
    th["scripts"] = upsert_by_id(scripts, script_obj)
    th.setdefault("variables", {})
    exts["tavern_helper"] = th

    return card


def main() -> None:
    parser = argparse.ArgumentParser(description="一键将世界书、局部正则与酒馆助手脚本打包进角色卡 PNG/JSON")
    parser.add_argument("--name", default="明日方舟动态音乐播放器", help="新卡角色名（注入已有卡且不传时保留原名）")
    parser.add_argument("--base-png", type=Path, default=None, help="可选：现有角色卡 PNG 底图或已导出卡，在此基础上增量更新组件")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--stem", default="arknights_bgm_card")
    args = parser.parse_args()

    wb_data = json.loads(DEFAULT_WORLDBOOK.read_text(encoding="utf-8"))
    regex_obj = json.loads(DEFAULT_REGEX.read_text(encoding="utf-8"))
    script_obj = json.loads(DEFAULT_HELPER_SCRIPT.read_text(encoding="utf-8"))

    if args.base_png and args.base_png.is_file():
        png_bytes = args.base_png.read_bytes()
        chunks = parse_png_chunks(png_bytes)
        existing = extract_card_from_png(chunks)
        card_v2 = merge_card_components(
            existing if existing else build_base_card(args.name),
            wb_data,
            regex_obj,
            script_obj,
            char_name=None if existing else args.name,
        )
    else:
        png_bytes = make_placeholder_png()
        chunks = parse_png_chunks(png_bytes)
        card_v2 = merge_card_components(build_base_card(args.name), wb_data, regex_obj, script_obj)

    # 同时构造一份 v3 元数据副本，分别写入 chara 与 ccv3 块
    card_v2["spec"] = "chara_card_v2"
    card_v2["spec_version"] = "2.0"
    card_v3 = copy.deepcopy(card_v2)
    card_v3["spec"] = "chara_card_v3"
    card_v3["spec_version"] = "3.0"

    filtered_chunks = [
        (ctype, cdata)
        for ctype, cdata in chunks
        if not (
            ctype == b"tEXt"
            and b"\x00" in cdata
            and cdata.split(b"\x00", 1)[0].lower() in (b"chara", b"ccv3")
        )
        and ctype != b"IEND"
    ]
    filtered_chunks.append(make_text_chunk("chara", card_v2))
    filtered_chunks.append(make_text_chunk("ccv3", card_v3))
    filtered_chunks.append((b"IEND", b""))

    out_png_bytes = PNG_SIG + b"".join(build_png_chunk(t, d) for t, d in filtered_chunks)

    args.out_dir.mkdir(parents=True, exist_ok=True)
    out_json = args.out_dir / f"{args.stem}.json"
    out_png = args.out_dir / f"{args.stem}.png"

    out_json.write_text(json.dumps(card_v2, ensure_ascii=False, indent=2), encoding="utf-8")
    out_png.write_bytes(out_png_bytes)

    # 回读校验
    verify_chunks = parse_png_chunks(out_png.read_bytes())
    verified = extract_card_from_png(verify_chunks)
    if not verified:
        raise RuntimeError("PNG 回读校验失败：未能解析角色卡数据块")
    wb_count = len(verified["data"]["character_book"]["entries"])
    rx_count = len(verified["data"]["extensions"]["regex_scripts"])
    sc_count = len(verified["data"]["extensions"]["tavern_helper"]["scripts"])

    print(f"Wrote {out_json} ({out_json.stat().st_size} bytes)")
    print(f"Wrote {out_png} ({out_png.stat().st_size} bytes) | worldbook={wb_count} regex={rx_count} scripts={sc_count}")

    if not args.base_png:
        three_piece_zip = args.out_dir / "arknights_bgm_three_piece.zip"
        with zipfile.ZipFile(three_piece_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.write(DEFAULT_WORLDBOOK, "worldbook_tavern.json")
            zf.write(DEFAULT_REGEX, "regex_bgm_hide.json")
            zf.write(DEFAULT_HELPER_SCRIPT, "tavern_helper_script.json")
            zf.write(ROOT_DIR / "tavern" / "player_script.js", "player_script.js")
            zf.write(ROOT_DIR / "tavern" / "README.md", "README.md")

        shell_kit_zip = args.out_dir / "generic_bgm_shell_kit.zip"
        with zipfile.ZipFile(shell_kit_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.write(ROOT_DIR / "tavern" / "player_template.js", "tavern/player_template.js")
            zf.write(DEFAULT_REGEX, "tavern/regex_bgm_hide.json")
            zf.write(ROOT_DIR / "scripts" / "build_tavern_bundle.py", "scripts/build_tavern_bundle.py")
            zf.write(ROOT_DIR / "scripts" / "build_character_card.py", "scripts/build_character_card.py")
            zf.write(ROOT_DIR / "scripts" / "audit_bundle.py", "scripts/audit_bundle.py")
            zf.write(ROOT_DIR / "docs" / "通用壳子与工作流指南.md", "docs/通用壳子与工作流指南.md")

        print(f"Wrote {three_piece_zip} ({three_piece_zip.stat().st_size} bytes)")
        print(f"Wrote {shell_kit_zip} ({shell_kit_zip.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
