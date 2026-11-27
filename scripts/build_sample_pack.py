"""从全量曲目总表 data/catalog_all.json 抽取 30 首代表作，生成样板映射清单与世界书草案。"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
WORLDBOOK_DIR = ROOT_DIR / "worldbook"
WORLDBOOK_DIR.mkdir(parents=True, exist_ok=True)


# 30 首样板曲目定义：id 必须严格存在于 data/catalog_all.json 中
SAMPLE_DEFS: list[dict[str, Any]] = [
    # --- 蓝灯：五个长驻底色池（兼任待机音乐） ---
    {
        "id": "msr:232202",
        "pools": ["日常休整"],
        "regions": ["罗德岛与巴别塔"],
        "short_tag": "静谧舒缓 / 罗德岛主界面日常",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:125010",
        "pools": ["日常休整"],
        "regions": ["罗德岛与巴别塔"],
        "short_tag": "轻柔平稳 / 罗德岛基建日常",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "ingame:dia_path",
        "pools": ["日常休整"],
        "regions": [],
        "short_tag": "温暖明净 / 日常剧情高频铺底",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:306843",
        "pools": ["轻松惬意"],
        "regions": [],
        "short_tag": "暖意闲适 / 《踏寻往昔之风》日常",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:125015",
        "pools": ["轻松惬意"],
        "regions": ["大炎与龙门"],
        "short_tag": "轻松市井 / 《喧闹法则》茶余酒后",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:232274",
        "pools": ["轻松惬意"],
        "regions": ["大炎与龙门"],
        "short_tag": "柔和明媚人声 / 《鲤氏侦探事务所》龙门日常",
        "is_vocal": True,
        "auto_fallback": False,
    },
    {
        "id": "ingame:avg_loneliness",
        "pools": ["静谧探索"],
        "regions": [],
        "short_tag": "清冷孤寂 / 废土独行与探索",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:232266",
        "pools": ["静谧探索"],
        "regions": ["哥伦比亚与莱茵生命"],
        "short_tag": "静谧开阔 / 《孤星》特里蒙夜空探索",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:306827",
        "pools": ["静谧探索"],
        "regions": ["伊比利亚与深海"],
        "short_tag": "空灵水色 / 《水月与深蓝之树》潮汐静境",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:779425",
        "pools": ["暗流涌动"],
        "regions": [],
        "short_tag": "低沉压抑 / 权谋暗算与潜伏",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:232298",
        "pools": ["暗流涌动"],
        "regions": [],
        "short_tag": "冷峻悬疑 / 暴风雨前的阴翳",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "ingame:dia_mist",
        "pools": ["暗流涌动"],
        "regions": [],
        "short_tag": "幽深诡谲 / 未知调查与疑云",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:306859",
        "pools": ["苍凉哀伤"],
        "regions": [],
        "short_tag": "深沉悲悯 / 泰拉主线宿命感",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:779426",
        "pools": ["苍凉哀伤"],
        "regions": [],
        "short_tag": "旧梦怅惘 / 追忆与未竟之憾",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:461148",
        "pools": ["苍凉哀伤"],
        "regions": ["罗德岛与巴别塔"],
        "short_tag": "苍凉余韵 / 《巴别塔》昔日挽歌",
        "is_vocal": False,
        "auto_fallback": False,
    },
    # --- 蓝灯：四个短时脉冲爆发池（播完一遍自动回落最近长驻底色池） ---
    {
        "id": "msr:697653",
        "pools": ["紧张对峙"],
        "regions": [],
        "short_tag": "紧迫压迫 / 剑拔弩张的阵前对峙",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:953921",
        "pools": ["紧张对峙"],
        "regions": [],
        "short_tag": "急促突围 / 生死追击与撤离",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:048744",
        "pools": ["常规战斗"],
        "regions": [],
        "short_tag": "干练利落 / 常规战术接敌",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:048743",
        "pools": ["常规战斗"],
        "regions": ["乌萨斯"],
        "short_tag": "冷冽节奏 / 切尔诺伯格遭遇战",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:880378",
        "pools": ["史诗决战"],
        "regions": ["卡西米尔"],
        "short_tag": "极燃电音 / 危机合约《利刃行动》",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:880337",
        "pools": ["史诗决战"],
        "regions": ["哥伦比亚与莱茵生命"],
        "short_tag": "宏大悲壮交响 / 《孤星》星辰决战",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:125016",
        "pools": ["悲痛冲击"],
        "regions": ["乌萨斯"],
        "short_tag": "悲恸撕裂 / 第六章冬逝霜星",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:779480",
        "pools": ["悲痛冲击"],
        "regions": ["罗德岛与巴别塔"],
        "short_tag": "泣血告别 / 《巴别塔》终幕",
        "is_vocal": False,
        "auto_fallback": True,
    },
    # --- 地区绿灯样本（含干员 EP，EP 池留空防日常乱入，仅靠歌名点播） ---
    {
        "id": "msr:048797",
        "pools": [],
        "regions": ["罗德岛与巴别塔"],
        "short_tag": "温厚宿命 / 《巴别塔》罗德岛基石",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:779439",
        "pools": [],
        "regions": ["罗德岛与巴别塔"],
        "short_tag": "深邃沧桑人声 / 凯尔希个人EP，适合其高光或宿命主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:125094",
        "pools": [],
        "regions": ["大炎与龙门"],
        "short_tag": "雄浑民乐 / 《将进酒》尚蜀山水",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:048799",
        "pools": [],
        "regions": ["大炎与龙门"],
        "short_tag": "诗意民乐电音人声 / 黍个人EP，适合其高光或农桑心境主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:953928",
        "pools": [],
        "regions": ["大炎与龙门"],
        "short_tag": "明快都会日系人声 / 陈与星熊个人EP，适合龙门搭档轻松主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:514550",
        "pools": [],
        "regions": ["伊比利亚与深海"],
        "short_tag": "潮湿幽暗 / 《覆潮之下》深海低语",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:953915",
        "pools": [],
        "regions": ["伊比利亚与深海"],
        "short_tag": "荒诞弗拉门戈人声 / 《愚人号》黄金时代挽歌",
        "is_vocal": True,
        "auto_fallback": True,
    },
]

POOL_META = [
    ("日常休整", "ambient", "平静日常、舰内对话、工作生活铺底，兼任常规待机背景。"),
    ("轻松惬意", "ambient", "轻松幽默、休假闲聊、酒馆茶余，含柔和日常人声。"),
    ("静谧探索", "ambient", "调查勘探、夜景独行、理性思索与未知行进。"),
    ("暗流涌动", "ambient", "潜行渗透、权谋试探、山雨欲来的长时间压抑局面。"),
    ("苍凉哀伤", "ambient", "废土余烬、战后废墟、伤感回忆与宿命感铺底。"),
    ("紧张对峙", "burst", "谈判破裂、突发险情、剑拔弩张的交锋前夕。"),
    ("常规战斗", "burst", "一般遭遇战、小规模交火与战术推进。"),
    ("史诗决战", "burst", "Boss 战、大型战役高潮或赌上一切的绝境爆发。"),
    ("悲痛冲击", "burst", "重要角色陨落、信念崩碎、极具痛感的剧情爆发。"),
]

REGION_GREEN_LIGHTS = [
    {
        "region": "罗德岛与巴别塔",
        "comment": "地区音乐：罗德岛与巴别塔",
        "keys": ["罗德岛", "巴别塔", "卡兹戴尔", "本舰", "舰桥", "阿米娅", "凯尔希", "博士", "特蕾西娅", "维什戴尔", "逻各斯"],
        "track_ids": ["msr:048797", "msr:779439", "msr:461148", "msr:779480", "msr:232202"],
    },
    {
        "region": "大炎与龙门",
        "comment": "地区音乐：大炎与龙门",
        "keys": ["大炎", "龙门", "尚蜀", "百灶", "炎国", "岁兽", "岁相", "陈晖洁", "老陈", "陈sir", "星熊", "重岳", "老鲤", "神农", "天师府"],
        "track_ids": ["msr:125094", "msr:048799", "msr:953928", "msr:125015", "msr:232274"],
    },
    {
        "region": "伊比利亚与深海",
        "comment": "地区音乐：伊比利亚与深海",
        "keys": ["伊比利亚", "阿戈尔", "深海", "海嗣", "盐风城", "愚人号", "格兰法洛", "斯卡蒂", "歌蕾蒂娅", "幽灵鲨", "流明", "艾丽妮"],
        "track_ids": ["msr:514550", "msr:953915", "msr:306827"],
    },
]


def main() -> None:
    catalog_raw = json.loads((DATA_DIR / "catalog_all.json").read_text(encoding="utf-8"))
    by_id = {item["id"]: item for item in catalog_raw}

    tracks: dict[str, dict[str, Any]] = {}
    pool_tracks: dict[str, list[str]] = {name: [] for name, _, _ in POOL_META}
    name_index: dict[str, str] = {}

    for entry in SAMPLE_DEFS:
        tid = entry["id"]
        if tid not in by_id:
            raise KeyError(f"Track id not found in catalog_all.json: {tid}")
        src = by_id[tid]

        prts_url = ""
        intro_sec = 0.0
        if src["ingame_records"]:
            intro_sec = src["ingame_records"][0].get("intro_sec", 0.0)
            for rec in src["ingame_records"]:
                if rec.get("prts_audio_url"):
                    prts_url = rec["prts_audio_url"]
                    break

        track_obj = {
            "id": tid,
            "name": src["name"],
            "aliases": src["aliases"],
            "short_tag": entry["short_tag"],
            "album_name": src["album_name"],
            "msr_cid": src["msr_cid"],
            "prts_audio_url": prts_url,
            "audio_ext": src["audio_ext"] or "mp3",
            "intro_sec": intro_sec,
            "is_vocal": entry["is_vocal"],
            "is_ep": src["is_ep"],
            "ep_operators": src["ep_operators"],
            "scene_pools": entry["pools"],
            "regions": entry["regions"],
            "auto_fallback_ambient": entry["auto_fallback"],
        }
        tracks[tid] = track_obj
        name_index[src["name"].lower()] = tid
        for alias in src["aliases"]:
            name_index.setdefault(alias.lower(), tid)
        for p in entry["pools"]:
            pool_tracks[p].append(tid)

    pools_obj: dict[str, Any] = {}
    for name, layer, desc in POOL_META:
        pools_obj[name] = {
            "layer": layer,
            "description": desc,
            "fallback_to_ambient": layer == "burst",
            "track_ids": pool_tracks[name],
        }
    pools_obj["静音留白"] = {
        "layer": "silence",
        "description": "情绪骤停或巨大冲击时立即硬切死寂，取消渐出并中止挂起的预加载。",
        "fallback_to_ambient": False,
        "track_ids": [],
    }

    playlist_sample = {
        "schema_version": "0.1.0-sample",
        "note": "第一版 30 首样板映射清单：供检验九个蓝灯场景池、静音留白与三块地区绿灯样本的手感。",
        "playback_defaults": {
            "crossfade_ms": 1500,
            "hard_cut_on_silence": True,
            "async_preload": True,
            "default_pool_play_mode": "pool_next",
            "supported_play_modes": ["pool_next", "single_loop", "play_once_stop"],
            "burst_fallback_to_last_ambient": True,
            "history_decay_factor": 0.25,
            "local_cache_priority": True,
        },
        "tag_protocol": {
            "wrapper_tag": "bgm",
            "position": "response_top",
            "strip_brackets": ["《", "》", "<", ">"],
            "future_extensions": {
                "sfx_prefix_attr": "sfx",
                "mid_text_transition": True,
                "candidate_separator": "|",
            },
        },
        "pools": pools_obj,
        "name_index": name_index,
        "tracks": tracks,
    }

    (DATA_DIR / "playlist_sample.json").write_text(
        json.dumps(playlist_sample, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    # 生成蓝灯世界书文本
    ambient_lines: list[str] = []
    burst_lines: list[str] = []
    for name, layer, _ in POOL_META:
        formatted = "、".join(
            f"{tracks[tid]['name']} [{tracks[tid]['short_tag']}]" for tid in pool_tracks[name]
        )
        line = f"- **{name}**：{formatted}"
        if layer == "ambient":
            ambient_lines.append(line)
        else:
            burst_lines.append(line)

    blue_entry_content = "\n".join(
        [
            "[音乐播控指引]",
            "上下文顶部会提示当前正在播放的背景音乐。仅当剧情氛围、地点或战况出现明显转折，当前音乐不再贴合时，在回复最顶端先写一行 `<bgm>指令</bgm>` 再写正文；氛围未变时无需输出该标签。",
            "常规局面填写下方「长驻铺底」或「短时爆发」中的任一场景分类名即可；遇到特定地域风貌或角色重要主场时，也可直接填写清单或下方「地区扩展曲库」中的完整歌名（角色个人 EP 仅在其高光或情绪主场时点播）。若遇骤停、惊变需要瞬间彻底静默，输出 `<bgm>静音留白</bgm>`。",
            "",
            "【长驻铺底（适合延续性的大局面与日常）】",
            *ambient_lines,
            "",
            "【短时爆发（适合冲突、交火与强烈情绪转折）】",
            *burst_lines,
        ]
    )

    # 生成绿灯世界书文本：不重复点播说明，只留清晰标题与曲目短标
    green_entries: list[dict[str, Any]] = []
    for g in REGION_GREEN_LIGHTS:
        items = []
        for tid in g["track_ids"]:
            t = tracks[tid]
            items.append(f"- {t['name']} [{t['short_tag']}]")
        content = "\n".join([f"[地区扩展曲库：{g['region']}]", *items])
        green_entries.append({**g, "content": content})

    # 写人类可读的世界书草案 Markdown
    md_lines = [
        "# 世界书文本草案（30首样板）",
        "",
        "## 条目 0：蓝灯常驻（`constant: true`）",
        "",
        "```text",
        blue_entry_content,
        "```",
        "",
    ]
    for idx, ge in enumerate(green_entries, start=1):
        md_lines.extend(
            [
                f"## 条目 {idx}：绿灯按词触发 · {ge['region']}",
                f"- 触发关键词：`{', '.join(ge['keys'])}`",
                "",
                "```text",
                ge["content"],
                "```",
                "",
            ]
        )
    (WORLDBOOK_DIR / "worldbook_sample.md").write_text("\n".join(md_lines), encoding="utf-8")

    # 写 SillyTavern 可导入格式 World Info JSON
    tavern_entries: dict[str, Any] = {
        "0": {
            "uid": 0,
            "key": [],
            "keysecondary": [],
            "comment": "方舟BGM播控 · 常驻总纲与九场景池",
            "content": blue_entry_content,
            "constant": True,
            "selective": True,
            "order": 100,
            "position": 0,
            "disable": False,
            "probability": 100,
            "useProbability": True,
        }
    }
    for idx, ge in enumerate(green_entries, start=1):
        tavern_entries[str(idx)] = {
            "uid": idx,
            "key": ge["keys"],
            "keysecondary": [],
            "comment": ge["comment"],
            "content": ge["content"],
            "constant": False,
            "selective": False,
            "order": 95,
            "position": 0,
            "disable": False,
            "probability": 100,
            "useProbability": True,
        }

    (WORLDBOOK_DIR / "worldbook_sample_tavern.json").write_text(
        json.dumps({"entries": tavern_entries}, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print(f"Generated playlist_sample.json with {len(tracks)} tracks.")
    print(f"Pools summary: { {k: len(v['track_ids']) for k, v in pools_obj.items()} }")
    print(f"Generated worldbook_sample.md and worldbook_sample_tavern.json ({len(tavern_entries)} entries).")


if __name__ == "__main__":
    main()
