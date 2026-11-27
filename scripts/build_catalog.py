"""将塞壬唱片全量 API 缓存与 PRTS 维基原始数据清洗合并为全量曲目元数据总表。"""

from __future__ import annotations

import html
import json
import re
from collections import Counter
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT_DIR / "data" / "raw"
DATA_DIR = ROOT_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)


def strip_wiki_markup(text: str) -> str:
    """清理 MediaWiki 常见标记，保留可读纯文本。"""
    text = html.unescape(text)
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    text = re.sub(r"<ref[^>]*>.*?</ref>", "", text, flags=re.S)
    text = re.sub(r"<ref[^/]*/>", "", text)
    text = re.sub(r"<br\s*/?>", " | ", text, flags=re.I)
    text = re.sub(r"\{\{dot\}\}", " | ", text)
    text = re.sub(r"\{\{color\|[^|}]+\|([^}]+)\}\}", r"\1", text)
    text = re.sub(r"\{\{exlink2?\|[^}]*\}\}", "", text)
    text = re.sub(r"\{\{[^}]+\}\}", "", text)
    # [[目标|显示文本]] -> 显示文本；[[目标]] -> 目标
    text = re.sub(r"\[\[[^|\]]+\|([^\]]+)\]\]", r"\1", text)
    text = re.sub(r"\[\[([^\]]+)\]\]", r"\1", text)
    # [https://... 显示文本] -> 显示文本
    text = re.sub(r"\[https?://\S+\s+([^\]]+)\]", r"\1", text)
    text = re.sub(r"\[https?://\S+\]", "", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = text.replace("''", "")
    text = re.sub(r"\s+", " ", text).strip()
    return text


def split_pipe_list(text: str) -> list[str]:
    cleaned = strip_wiki_markup(text)
    return [item.strip() for item in cleaned.split("|") if item.strip()]


def norm_key(name: str) -> str:
    """用于跨源曲名对齐的标准化键。"""
    s = html.unescape(name).lower().strip()
    s = re.sub(r"\s+", " ", s)
    s = s.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    s = s.replace("‐", "-").replace("–", "-").replace("—", "-")
    return s


def extract_templates(wikitext: str, template_name: str) -> list[str]:
    """提取大括号配对完整的 {{模板名|...}} 块。"""
    marker = "{{" + template_name + "|"
    blocks: list[str] = []
    pos = 0
    n = len(wikitext)
    while True:
        idx = wikitext.find(marker, pos)
        if idx == -1:
            break
        depth = 0
        i = idx
        while i < n:
            if wikitext[i : i + 2] == "{{":
                depth += 1
                i += 2
            elif wikitext[i : i + 2] == "}}":
                depth -= 1
                i += 2
                if depth == 0:
                    blocks.append(wikitext[idx + 2 : i - 2])
                    pos = i
                    break
            else:
                i += 1
        else:
            break
    return blocks


def split_top_level_params(block: str) -> list[str]:
    """仅在 [[...]] 与 {{...}} 之外按 | 切分模板参数。"""
    parts: list[str] = []
    buf: list[str] = []
    brace_depth = 0
    bracket_depth = 0
    i = 0
    n = len(block)
    while i < n:
        two = block[i : i + 2]
        if two == "{{":
            brace_depth += 1
            buf.append(two)
            i += 2
        elif two == "}}" and brace_depth > 0:
            brace_depth -= 1
            buf.append(two)
            i += 2
        elif two == "[[":
            bracket_depth += 1
            buf.append(two)
            i += 2
        elif two == "]]" and bracket_depth > 0:
            bracket_depth -= 1
            buf.append(two)
            i += 2
        elif block[i] == "|" and brace_depth == 0 and bracket_depth == 0:
            parts.append("".join(buf))
            buf.clear()
            i += 1
        else:
            buf.append(block[i])
            i += 1
    parts.append("".join(buf))
    return parts


def parse_prts_ingame() -> list[dict[str, Any]]:
    wikitext = (RAW_DIR / "prts_ingame_music.wiki").read_text(encoding="utf-8")
    blocks = extract_templates(wikitext, "音乐一览")
    records: list[dict[str, Any]] = []
    for block in blocks:
        params = split_top_level_params(block)
        positional: list[str] = []
        named: dict[str, str] = {}
        for raw in params[1:]:
            if "=" in raw:
                k, v = raw.split("=", 1)
                k_clean = k.strip()
                # 防止链接里的 = 误判为命名参数
                if re.fullmatch(r"[a-zA-Z0-9_\u4e00-\u9fff]+", k_clean):
                    named[k_clean] = v.strip()
                    continue
            positional.append(raw.strip())

        ingame_id = positional[0] if len(positional) > 0 else ""
        ingame_path = positional[1] if len(positional) > 1 else ""
        intro_raw = positional[2] if len(positional) > 2 else "0"
        other_info = positional[3] if len(positional) > 3 else ""

        try:
            intro_sec = round(float(intro_raw), 3) if intro_raw else 0.0
        except ValueError:
            intro_sec = 0.0

        msr_match = re.search(r"monster-siren\.hypergryph\.com/music/(\d+)", other_info)
        netease_match = re.search(r"music\.163\.com/#/song\?id=(\d+)", other_info)

        album_match = re.search(r"\[\[([^\]]+?)\]\]\s*-\s*([^\n<]+)", other_info)
        prts_album = album_match.group(1).split("|")[-1].strip() if album_match else ""

        filename = ingame_path.rsplit("/", 1)[-1]
        prefix_match = re.match(r"m_([a-zA-Z0-9]+?)_", filename)
        prefix = prefix_match.group(1).lower() if prefix_match else (
            ingame_id.split("_", 1)[0].lower() if "_" in ingame_id else "other"
        )

        avg_scenes = split_pipe_list(named.get("avg", ""))
        bat_scenes = split_pipe_list(named.get("bat", ""))
        oth_scenes = split_pipe_list(named.get("oth", ""))

        records.append(
            {
                "ingame_id": ingame_id,
                "ingame_path": ingame_path,
                "prefix": prefix,
                "intro_sec": intro_sec,
                "prts_title": strip_wiki_markup(named.get("title", "")),
                "ver": named.get("ver", "").strip(),
                "release_date": named.get("date", "").strip(),
                "msr_cid": msr_match.group(1) if msr_match else None,
                "netease_id": netease_match.group(1) if netease_match else None,
                "prts_album": prts_album,
                "avg_scenes": avg_scenes,
                "bat_scenes": bat_scenes,
                "oth_scenes": oth_scenes,
                "avg_count": len(avg_scenes),
                "bat_count": len(bat_scenes),
            }
        )
    return records


def parse_prts_ost_audio_links() -> dict[str, str]:
    """从 prts_ost.wiki 提取游戏内文件名 -> PRTS 静态音频直链的映射。"""
    wikitext = (RAW_DIR / "prts_ost.wiki").read_text(encoding="utf-8")
    links: dict[str, str] = {}
    for url in re.findall(r"https?://(?:static|torappu)\.prts\.wiki/[^\s|<>\"]+\.(?:mp3|wav|ogg)", wikitext):
        fname = url.rsplit("/", 1)[-1].rsplit(".", 1)[0]
        # 优先保留非 deprecated 链接
        if fname not in links or "/deprecated/" in links[fname]:
            links[fname] = url
    return links


def extract_wiki_links_list(cell: str) -> list[str]:
    """提取单元格里的干员/活动名词列表，避免把 [[时间啊，向前！]] 内部逗号切碎。"""
    items: list[str] = []
    cell_clean = re.sub(r"<br\s*/?>", "、", cell, flags=re.I)
    for part in re.split(r"(?![^\[]*\]\])[、，,]+", cell_clean):
        cleaned = strip_wiki_markup(part).strip()
        if cleaned and cleaned != "-":
            items.append(cleaned)
    return items


def parse_prts_derivative() -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    """解析 PRTS《衍生作品/音乐》里的 EP 角色表与单曲表。"""
    wikitext = (RAW_DIR / "prts_derivative_music.wiki").read_text(encoding="utf-8")
    ep_by_key: dict[str, dict[str, Any]] = {}
    single_by_key: dict[str, dict[str, Any]] = {}

    section = ""
    subsection = ""
    headers: list[str] = []
    in_table = False
    row_cells: list[str] = []

    def flush_row() -> None:
        if not row_cells or not headers:
            return
        # MediaWiki 表格行通常以 | 开头拼起来
        row_text = "\n".join(row_cells)
        cols = [c.strip() for c in re.split(r"\s*\|\|\s*", row_text)]
        if len(cols) < 2:
            return
        if section == "EP" and len(cols) >= 5:
            raw_title = cols[0]
            # 标题单元格常为 [[Speed of Light]]<br/>飞驰如光 或 [[示岁]]<br/>''Timeless''
            parts = [strip_wiki_markup(p) for p in re.split(r"<br\s*/?>", raw_title, flags=re.I) if strip_wiki_markup(p)]
            primary = parts[0] if parts else strip_wiki_markup(raw_title)
            secondary = parts[1] if len(parts) > 1 else ""
            # 检查 [[链接|显示]] 里的原页面名
            link_targets = re.findall(r"\[\[([^|\]]+)(?:\|[^\]]+)?\]\]", raw_title)
            operators = extract_wiki_links_list(cols[2])
            events = extract_wiki_links_list(cols[3])
            info = {
                "is_ep": True,
                "year": subsection,
                "primary_title": primary,
                "secondary_title": secondary,
                "artists": [strip_wiki_markup(a) for a in re.split(r"<br\s*/?>", cols[1], flags=re.I) if strip_wiki_markup(a)],
                "operators": operators,
                "events": events,
                "release_date": f"{subsection}-{strip_wiki_markup(cols[4])}" if subsection else strip_wiki_markup(cols[4]),
                "collection_album": strip_wiki_markup(cols[5]) if len(cols) > 5 else "",
            }
            for cand in [primary, secondary, *link_targets]:
                if cand:
                    ep_by_key[norm_key(cand)] = info
        elif section == "单曲" and len(cols) >= 4:
            raw_title = cols[0]
            parts = [strip_wiki_markup(p) for p in re.split(r"<br\s*/?>", raw_title, flags=re.I) if strip_wiki_markup(p)]
            primary = parts[0] if parts else strip_wiki_markup(raw_title)
            secondary = parts[1] if len(parts) > 1 else ""
            link_targets = re.findall(r"\[\[([^|\]]+)(?:\|[^\]]+)?\]\]", raw_title)
            info = {
                "single_category": subsection or "单曲",
                "primary_title": primary,
                "secondary_title": secondary,
                "artists": [strip_wiki_markup(a) for a in re.split(r"<br\s*/?>", cols[1], flags=re.I) if strip_wiki_markup(a)],
                "program": strip_wiki_markup(cols[2]),
                "release_date": strip_wiki_markup(cols[3]),
            }
            for cand in [primary, secondary, *link_targets]:
                if cand:
                    single_by_key[norm_key(cand)] = info

    for line in wikitext.splitlines():
        s = line.strip()
        if s.startswith("== ") and s.endswith(" =="):
            flush_row()
            row_cells = []
            in_table = False
            section = s.strip("= ").strip()
            subsection = ""
            continue
        if s.startswith("=== ") and s.endswith(" ==="):
            flush_row()
            row_cells = []
            in_table = False
            subsection = s.strip("= ").strip()
            continue
        if s.startswith("{|"):
            in_table = True
            headers = []
            row_cells = []
            continue
        if s.startswith("|}"):
            flush_row()
            row_cells = []
            in_table = False
            continue
        if not in_table:
            continue
        if s.startswith("!"):
            headers = [h.strip() for h in s[1:].split("||")]
        elif s.startswith("|-"):
            flush_row()
            row_cells = []
        elif s.startswith("|"):
            row_cells.append(s[1:].strip())

    return ep_by_key, single_by_key


def parse_prts_singles_list() -> set[str]:
    """提取《音乐鉴赏/独立单曲》里的曲名集合，辅助识别非游戏内正式发行的单曲。"""
    wikitext = (RAW_DIR / "prts_singles.wiki").read_text(encoding="utf-8")
    titles = set()
    for m in re.findall(r"\|标题\d+=(.+)", wikitext):
        titles.add(norm_key(strip_wiki_markup(m)))
    return titles


def detect_audio_ext(source_url: str | None) -> str:
    if not source_url:
        return ""
    path = source_url.split("?", 1)[0]
    if "." in path.rsplit("/", 1)[-1]:
        return path.rsplit(".", 1)[-1].lower()
    return ""


def is_variant_or_jingle(
    name: str,
    album_name: str,
    ingame_records: list[dict[str, Any]],
    has_msr: bool,
) -> tuple[bool, list[str]]:
    """标记可能的纯伴奏/混音现场版/未发行纯系统提示音，供初筛时快速滤除参考。"""
    reasons: list[str] = []
    low = name.lower()
    if any(k in low for k in ["(instrumental)", "(伴奏)", "instrumental ver", "off vocal", "karaoke"]):
        reasons.append("instrumental_variant")
    if any(k in low for k in ["(live)", "音律联觉", "ambience synesthesia"]) or "音律联觉" in album_name:
        reasons.append("live_or_concert")
    if any(k in low for k in ["remix", "soundtrack mix", "piano version", "acoustic"]):
        reasons.append("remix_or_arrangement")
    if (
        not has_msr
        and ingame_records
        and all(r["prefix"] == "sys" and r["avg_count"] == 0 and r["bat_count"] == 0 for r in ingame_records)
    ):
        reasons.append("unreleased_sys_only")
    return bool(reasons), reasons


def main() -> None:
    msr_songs = json.loads((RAW_DIR / "msr_songs.json").read_text(encoding="utf-8"))["data"]["list"]
    msr_albums_list = json.loads((RAW_DIR / "msr_albums.json").read_text(encoding="utf-8"))["data"]
    msr_album_details = json.loads((RAW_DIR / "msr_album_details.json").read_text(encoding="utf-8"))
    msr_song_details = json.loads((RAW_DIR / "msr_song_details.json").read_text(encoding="utf-8"))

    album_map = {a["cid"]: a for a in msr_albums_list}
    ingame_records = parse_prts_ingame()
    prts_audio_links = parse_prts_ost_audio_links()
    ep_by_key, single_by_key = parse_prts_derivative()
    singles_titles = parse_prts_singles_list()

    # 为每个 ingame record 挂上 PRTS 静态直链（如有）
    for rec in ingame_records:
        fname = rec["ingame_path"].rsplit("/", 1)[-1]
        rec["prts_audio_url"] = prts_audio_links.get(fname, "")

    ingame_by_cid: dict[str, list[dict[str, Any]]] = {}
    ingame_orphan: list[dict[str, Any]] = []
    for rec in ingame_records:
        if rec["msr_cid"]:
            ingame_by_cid.setdefault(rec["msr_cid"], []).append(rec)
        else:
            ingame_orphan.append(rec)

    # 尝试按曲名把没有 msr_cid 的 PRTS 记录与 MSR 曲目再做一次精确匹配
    msr_by_norm_name: dict[str, list[str]] = {}
    for s in msr_songs:
        msr_by_norm_name.setdefault(norm_key(s["name"]), []).append(s["cid"])

    still_ingame_only: list[dict[str, Any]] = []
    name_matched_count = 0
    for rec in ingame_orphan:
        k = norm_key(rec["prts_title"])
        cids = msr_by_norm_name.get(k, [])
        if len(cids) == 1:
            ingame_by_cid.setdefault(cids[0], []).append(rec)
            name_matched_count += 1
        else:
            still_ingame_only.append(rec)

    catalog: list[dict[str, Any]] = []

    # 1) 塞壬唱片全量曲目（带或不带游戏内关联）
    for idx, song in enumerate(msr_songs):
        cid = song["cid"]
        detail = msr_song_details.get(cid, {})
        album_cid = song.get("albumCid", "")
        album_meta = album_map.get(album_cid, {})
        album_detail = msr_album_details.get(album_cid, {})
        album_name = album_detail.get("name") or album_meta.get("name", "")
        album_intro = (album_detail.get("intro") or "").strip()

        linked_ingame = ingame_by_cid.get(cid, [])
        nk = norm_key(song["name"])
        ep_info = ep_by_key.get(nk)
        single_info = single_by_key.get(nk)
        aliases: list[str] = []
        if ep_info:
            for alt in (ep_info.get("primary_title"), ep_info.get("secondary_title")):
                if alt and norm_key(alt) != nk and alt not in aliases:
                    aliases.append(alt)
        if single_info:
            for alt in (single_info.get("primary_title"), single_info.get("secondary_title")):
                if alt and norm_key(alt) != nk and alt not in aliases:
                    aliases.append(alt)
        for rec in linked_ingame:
            t = rec.get("prts_title", "")
            if t and norm_key(t) != nk and t not in aliases:
                aliases.append(t)

        lyric_url = detail.get("lyricUrl") or ""
        audio_ext = detect_audio_ext(detail.get("sourceUrl"))
        flag, flag_reasons = is_variant_or_jingle(song["name"], album_name, linked_ingame, has_msr=True)

        total_avg = sum(r["avg_count"] for r in linked_ingame)
        total_bat = sum(r["bat_count"] for r in linked_ingame)

        catalog.append(
            {
                "id": f"msr:{cid}",
                "name": song["name"],
                "aliases": aliases,
                "source_type": "msr_and_ingame" if linked_ingame else "msr_only",
                "msr_cid": cid,
                "msr_order": idx,
                "album_cid": album_cid,
                "album_name": album_name,
                "album_intro": album_intro,
                "artists": detail.get("artists") or song.get("artists") or [],
                "cover_url": album_detail.get("coverUrl") or album_meta.get("coverUrl", ""),
                "has_lyrics": bool(lyric_url),
                "lyric_url": lyric_url,
                "has_mv": bool(detail.get("mvUrl")),
                "audio_ext": audio_ext,
                "is_ep": bool(ep_info),
                "ep_operators": ep_info["operators"] if ep_info else [],
                "ep_events": ep_info["events"] if ep_info else [],
                "ep_release_date": (
                    ep_info["release_date"]
                    if ep_info
                    else (single_info["release_date"] if single_info else "")
                ),
                "single_category": single_info["single_category"] if single_info else "",
                "in_prts_singles": nk in singles_titles,
                "ingame_records": linked_ingame,
                "total_avg_scenes": total_avg,
                "total_bat_scenes": total_bat,
                "filter_flags": flag_reasons,
                "is_filter_candidate": flag,
            }
        )

    # 2) 游戏内独有（塞壬唱片未正式发行，或未在官方库找到）
    for rec in still_ingame_only:
        flag, flag_reasons = is_variant_or_jingle(rec["prts_title"], rec["prts_album"], [rec], has_msr=False)
        catalog.append(
            {
                "id": f"ingame:{rec['ingame_id']}",
                "name": rec["prts_title"] or rec["ingame_id"],
                "aliases": [],
                "source_type": "ingame_only",
                "msr_cid": None,
                "msr_order": None,
                "album_cid": "",
                "album_name": rec["prts_album"],
                "album_intro": "",
                "artists": [],
                "cover_url": "",
                "has_lyrics": False,
                "lyric_url": "",
                "has_mv": False,
                "audio_ext": detect_audio_ext(rec.get("prts_audio_url")),
                "is_ep": False,
                "ep_operators": [],
                "ep_events": [],
                "ep_release_date": rec["release_date"],
                "single_category": "",
                "in_prts_singles": False,
                "ingame_records": [rec],
                "total_avg_scenes": rec["avg_count"],
                "total_bat_scenes": rec["bat_count"],
                "filter_flags": flag_reasons,
                "is_filter_candidate": flag,
            }
        )

    out_json = DATA_DIR / "catalog_all.json"
    out_json.write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8")

    # 生成统计摘要
    source_counts = Counter(item["source_type"] for item in catalog)
    vocal_count = sum(1 for item in catalog if item["has_lyrics"])
    ep_count = sum(1 for item in catalog if item["is_ep"])
    ext_counts = Counter(item["audio_ext"] or "unknown" for item in catalog)
    flag_counts = Counter(f for item in catalog for f in item["filter_flags"])
    ingame_with_url = sum(
        1
        for item in catalog
        if item["source_type"] == "ingame_only"
        and any(r.get("prts_audio_url") for r in item["ingame_records"])
    )

    top_avg = sorted(catalog, key=lambda x: x["total_avg_scenes"], reverse=True)[:25]
    top_bat = sorted(catalog, key=lambda x: x["total_bat_scenes"], reverse=True)[:25]

    lines = [
        "# 明日方舟全量曲目元数据汇总",
        "",
        f"- 去重合并总曲目数：**{len(catalog)}** 首",
        f"  - 塞壬唱片 + 游戏内同时收录（`msr_and_ingame`）：{source_counts['msr_and_ingame']} 首（其中 {name_matched_count} 首靠标题对齐）",
        f"  - 仅塞壬唱片发行（`msr_only`，含 EP/印象曲/演唱会/伴奏等）：{source_counts['msr_only']} 首",
        f"  - 仅游戏内出现（`ingame_only`，未在塞壬发行）：{source_counts['ingame_only']} 首（其中 {ingame_with_url} 首有 PRTS 直链）",
        f"- 带官方歌词文件（`has_lyrics=true`）：{vocal_count} 首",
        f"- 匹配到 PRTS 干员/主题 EP 记录：{ep_count} 首",
        f"- 音频封装格式分布：{dict(ext_counts)}",
        f"- 自动过滤提示标记分布（供初筛参考）：{dict(flag_counts)}",
        "",
        "## 游戏内剧情（AVG）出场次数 Top 25",
        "",
    ]
    for item in top_avg:
        prefixes = sorted({r["prefix"] for r in item["ingame_records"]})
        lines.append(
            f"- `{item['id']}` **{item['name']}**（专辑：{item['album_name'] or '游戏内未发行'} | 前缀：{','.join(prefixes)} | avg={item['total_avg_scenes']} | bat={item['total_bat_scenes']}）"
        )

    lines.extend(["", "## 游戏内战斗（BAT）出场次数 Top 25", ""])
    for item in top_bat:
        prefixes = sorted({r["prefix"] for r in item["ingame_records"]})
        lines.append(
            f"- `{item['id']}` **{item['name']}**（专辑：{item['album_name'] or '游戏内未发行'} | 前缀：{','.join(prefixes)} | bat={item['total_bat_scenes']} | avg={item['total_avg_scenes']}）"
        )

    out_md = DATA_DIR / "catalog_summary.md"
    out_md.write_text("\n".join(lines), encoding="utf-8")

    print(f"Wrote {out_json} ({out_json.stat().st_size} bytes)")
    print(f"Wrote {out_md}")
    print("\n".join(lines[:14]))


if __name__ == "__main__":
    main()
