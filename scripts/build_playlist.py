"""从全量曲目总表 data/catalog_all.json 抽取正式版精选曲库（96 首），生成正式映射清单与十区全量世界书。"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
WORLDBOOK_DIR = ROOT_DIR / "worldbook"
WORLDBOOK_DIR.mkdir(parents=True, exist_ok=True)


# 正式版精选曲目定义：id 必须严格存在于 data/catalog_all.json 中
# 约定：干员个人 EP 的 pools 留空 []（仅通过地区绿灯歌名点播，防止日常场景乱入高存在感人声）
TRACK_DEFS: list[dict[str, Any]] = [
    # =========================================================
    # 一、蓝灯：五个长驻底色池（兼任当前局面待机音乐，共 25 首）
    # =========================================================
    # 1. 日常休整（5 首）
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
        "id": "ingame:avg_warm",
        "pools": ["日常休整"],
        "regions": [],
        "short_tag": "温情柔和 / 日常关怀与治愈时刻",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:232201",
        "pools": ["日常休整"],
        "regions": [],
        "short_tag": "明朗笃定 / 新章启程与同行日常",
        "is_vocal": False,
        "auto_fallback": False,
    },
    # 2. 轻松惬意（5 首，含挑出来的柔和日常人声）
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
        "id": "ingame:dia_farce",
        "pools": ["轻松惬意"],
        "regions": [],
        "short_tag": "俏皮诙谐 / 轻松日常与吐槽",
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
        "id": "msr:953920",
        "pools": ["轻松惬意"],
        "regions": [],
        "short_tag": "慵懒爵士律动 / 企鹅物流与大帝派对",
        "is_vocal": False,
        "auto_fallback": False,
    },
    # 3. 静谧探索（5 首）
    {
        "id": "ingame:avg_loneliness",
        "pools": ["静谧探索"],
        "regions": [],
        "short_tag": "清冷孤寂 / 废土独行与探索",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "ingame:avg_ponder",
        "pools": ["静谧探索"],
        "regions": [],
        "short_tag": "冷静思索 / 线索推理与复盘",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "ingame:avg_drift",
        "pools": ["静谧探索"],
        "regions": [],
        "short_tag": "微风行旅 / 长途跋涉与异乡见闻",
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
    # 4. 暗流涌动（5 首）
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
        "id": "ingame:avg_suspenseful",
        "pools": ["暗流涌动"],
        "regions": [],
        "short_tag": "试探紧绷 / 暗中交锋与线索迫近",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "ingame:avg_longmendarkalley",
        "pools": ["暗流涌动"],
        "regions": ["大炎与龙门"],
        "short_tag": "潮湿潜行 / 街头暗流与地下交易",
        "is_vocal": False,
        "auto_fallback": False,
    },
    # 5. 苍凉哀伤（5 首）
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
    {
        "id": "ingame:avg_distressed",
        "pools": ["苍凉哀伤"],
        "regions": [],
        "short_tag": "低徊痛楚 / 失落与旧日伤痕",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:048711",
        "pools": ["苍凉哀伤"],
        "regions": ["乌萨斯"],
        "short_tag": "荒原冷寂 / 《遗尘漫步》雪夜旧痕",
        "is_vocal": False,
        "auto_fallback": False,
    },

    # =========================================================
    # 二、蓝灯：四个短时脉冲爆发池（播完一遍自动回落最近长驻底色池，共 18 首）
    # =========================================================
    # 6. 紧张对峙（4 首）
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
        "id": "ingame:avg_tense",
        "pools": ["紧张对峙"],
        "regions": [],
        "short_tag": "局促逼近 / 突发警报与冲突前夜",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "ingame:avg_nervous",
        "pools": ["紧张对峙"],
        "regions": [],
        "short_tag": "神经紧绷 / 险情骤临的压迫感",
        "is_vocal": False,
        "auto_fallback": True,
    },
    # 7. 常规战斗（5 首）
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
        "id": "ingame:bat_normal02",
        "pools": ["常规战斗"],
        "regions": [],
        "short_tag": "紧凑行动 / 常规突击作战",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "ingame:bat_longmenbat",
        "pools": ["常规战斗"],
        "regions": ["大炎与龙门"],
        "short_tag": "凌厉电音 / 龙门都市高速交火",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:697630",
        "pools": ["常规战斗"],
        "regions": ["卡西米尔"],
        "short_tag": "华丽激昂 / 《玛莉娅·临光》竞技交锋",
        "is_vocal": False,
        "auto_fallback": True,
    },
    # 8. 史诗决战（5 首）
    {
        "id": "msr:880378",
        "pools": ["史诗决战"],
        "regions": [],
        "short_tag": "极燃电音 / 危机合约《利刃行动》",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:048747",
        "pools": ["史诗决战"],
        "regions": [],
        "short_tag": "燃爆摇滚 / 危机合约《黄铁行动》",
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
        "id": "msr:461158",
        "pools": ["史诗决战"],
        "regions": ["哥伦比亚与莱茵生命"],
        "short_tag": "壮阔高燃 / 《孤星》星门决战",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:953979",
        "pools": ["史诗决战"],
        "regions": ["罗德岛与巴别塔"],
        "short_tag": "烈焰悲壮 / 《巴别塔》生死决战",
        "is_vocal": False,
        "auto_fallback": True,
    },
    # 9. 悲痛冲击（4 首）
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
    {
        "id": "msr:306854",
        "pools": ["悲痛冲击"],
        "regions": ["乌萨斯"],
        "short_tag": "凄绝悲壮 / 雪原绝唱与信念碰撞",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "ingame:dia_calamity",
        "pools": ["悲痛冲击"],
        "regions": [],
        "short_tag": "绝望重压 / 灭顶天灾与惨烈牺牲",
        "is_vocal": False,
        "auto_fallback": True,
    },

    # =========================================================
    # 三、十块地区绿灯扩展曲库（含干员 EP 与地域特色 BGM，共 53 首新增）
    # =========================================================
    # --- 1. 罗德岛与巴别塔（新增 5 首） ---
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
        "id": "msr:953984",
        "pools": [],
        "regions": ["罗德岛与巴别塔"],
        "short_tag": "温柔怀旧人声 / 凯尔希、迷迭香与阿米娅温暖羁绊",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:514584",
        "pools": [],
        "regions": ["罗德岛与巴别塔"],
        "short_tag": "张狂摇滚说唱 / W个人EP，适合其登场或爆破主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:880323",
        "pools": [],
        "regions": ["罗德岛与巴别塔"],
        "short_tag": "炽烈电子摇滚 / 维什戴尔个人EP，适合其火力全开主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    # --- 2. 大炎与龙门（新增 6 首） ---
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
        "id": "msr:779481",
        "pools": [],
        "regions": ["大炎与龙门"],
        "short_tag": "苍劲鼓点民乐 / 《怀黍离》岁兽试炼交锋",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:880350",
        "pools": [],
        "regions": ["大炎与龙门"],
        "short_tag": "水墨清幽 / 《画中人》烟雨画境",
        "is_vocal": False,
        "auto_fallback": False,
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
        "id": "msr:697631",
        "pools": [],
        "regions": ["大炎与龙门"],
        "short_tag": "慵懒爵士街景 / 《喧闹法则》龙门夜色",
        "is_vocal": False,
        "auto_fallback": False,
    },
    # --- 3. 乌萨斯（新增 5 首） ---
    {
        "id": "msr:880361",
        "pools": [],
        "regions": ["乌萨斯"],
        "short_tag": "冷峻铁血 / 主线切尔诺伯格战火交锋",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:514579",
        "pools": [],
        "regions": ["乌萨斯"],
        "short_tag": "急迫行军 / 凯尔希小队切城突进",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:125018",
        "pools": [],
        "regions": ["乌萨斯"],
        "short_tag": "泣血镇魂曲 / 霜星主题人声，雪原告别高光",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:125014",
        "pools": [],
        "regions": ["乌萨斯"],
        "short_tag": "凄美安魂摇篮曲 / 浮士德与梅菲斯特主题人声",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:048741",
        "pools": [],
        "regions": ["乌萨斯"],
        "short_tag": "孤寒哀婉 / 乌萨斯学生自治团雪夜往事",
        "is_vocal": False,
        "auto_fallback": False,
    },
    # --- 4. 雪境与萨米（新增 6 首） ---
    {
        "id": "msr:306834",
        "pools": [],
        "regions": ["雪境与萨米"],
        "short_tag": "凛冽风雪 / 《风雪过境》谢拉格暗流",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:953974",
        "pools": [],
        "regions": ["雪境与萨米"],
        "short_tag": "萨满祭祀咏叹 / 《探索者的银凇止境》萨米冰原交战",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:697619",
        "pools": [],
        "regions": ["雪境与萨米"],
        "short_tag": "野性压迫 / 萨米冰原危局接敌",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:779429",
        "pools": [],
        "regions": ["雪境与萨米"],
        "short_tag": "深沉弦乐人声 / 银灰个人EP，适合其谋局或决断主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:461144",
        "pools": [],
        "regions": ["雪境与萨米"],
        "short_tag": "冷冽锋锐人声 / 锏个人EP，适合黑骑士剑锋主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:697628",
        "pools": [],
        "regions": ["雪境与萨米"],
        "short_tag": "原始苍凉吟唱 / 提丰个人EP，适合萨米狩猎主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    # --- 5. 维多利亚（新增 6 首） ---
    {
        "id": "msr:779412",
        "pools": [],
        "regions": ["维多利亚"],
        "short_tag": "炽烈苏格兰战鼓 / 《照我以火》伦蒂尼姆与塔拉战火",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:953965",
        "pools": [],
        "regions": ["维多利亚"],
        "short_tag": "燃铸王冠摇滚 / 维娜·维多利亚个人EP，重铸剑锋主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:880363",
        "pools": [],
        "regions": ["维多利亚"],
        "short_tag": "铁血军号交响 / 号角个人EP，伦蒂尼姆突围主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:514562",
        "pools": [],
        "regions": ["维多利亚"],
        "short_tag": "凯尔特烈焰女声 / 焰影苇草个人EP，塔拉挽歌主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:514530",
        "pools": [],
        "regions": ["维多利亚"],
        "short_tag": "圣洁回响女声 / 魔王（阿米娅）主题曲，宿命觉醒主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:306844",
        "pools": [],
        "regions": ["维多利亚"],
        "short_tag": "温柔信念女声 / 琴柳个人EP，高卢旧影与微光",
        "is_vocal": True,
        "auto_fallback": True,
    },
    # --- 6. 哥伦比亚与莱茵生命（新增 3 首，连同蓝灯复用共 6 首） ---
    {
        "id": "msr:232276",
        "pools": [],
        "regions": ["哥伦比亚与莱茵生命"],
        "short_tag": "清透灵动人声 / 缪尔赛思个人EP，适合其独白或水影主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:880368",
        "pools": [],
        "regions": ["哥伦比亚与莱茵生命"],
        "short_tag": "科幻电子流行 / 多萝西个人EP，适合莱茵实验与理想主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:461190",
        "pools": [],
        "regions": ["哥伦比亚与莱茵生命"],
        "short_tag": "明快励志人声 / 麦哲伦与梅尔极地科考主题",
        "is_vocal": True,
        "auto_fallback": True,
    },
    # --- 7. 卡西米尔（新增 5 首） ---
    {
        "id": "msr:697642",
        "pools": [],
        "regions": ["卡西米尔"],
        "short_tag": "耀眼号角 / 《长夜临光》大骑士领决战",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:953900",
        "pools": [],
        "regions": ["卡西米尔"],
        "short_tag": "悲壮冲锋 / 《长夜临光》烛火抗争",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:048738",
        "pools": [],
        "regions": ["卡西米尔"],
        "short_tag": "圣光燃曲人声 / 耀骑士临光个人EP，高光破晓主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:461173",
        "pools": [],
        "regions": ["卡西米尔"],
        "short_tag": "冷峻深沉摇滚 / 玛恩纳个人EP，无锋重剑主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:048748",
        "pools": [],
        "regions": ["卡西米尔"],
        "short_tag": "清亮温暖弦乐 / 瑕光个人EP，骑士初心主场",
        "is_vocal": False,
        "auto_fallback": False,
    },
    # --- 8. 拉特兰（新增 6 首） ---
    {
        "id": "msr:697636",
        "pools": [],
        "regions": ["拉特兰"],
        "short_tag": "轻快管风琴电子 / 《吾导先路》拉特兰风波",
        "is_vocal": False,
        "auto_fallback": False,
    },
    {
        "id": "msr:880335",
        "pools": [],
        "regions": ["拉特兰"],
        "short_tag": "圣咏电音交响 / 《空想花庭》钟声审判",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:125041",
        "pools": [],
        "regions": ["拉特兰"],
        "short_tag": "宏大圣歌 / 《众生行记》圣城启示",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:880374",
        "pools": [],
        "regions": ["拉特兰"],
        "short_tag": "疾走都市流行 / 企鹅物流（德克萨斯与能天使）经典电音",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:779428",
        "pools": [],
        "regions": ["拉特兰"],
        "short_tag": "炽烈金属摇滚 / 菲亚梅塔个人EP，复仇之焰主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:306818",
        "pools": [],
        "regions": ["拉特兰"],
        "short_tag": "冷峻工业摇滚 / 圣约送葬人个人EP，铳火裁决主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    # --- 9. 叙拉古（新增 6 首） ---
    {
        "id": "msr:880356",
        "pools": [],
        "regions": ["叙拉古"],
        "short_tag": "肃杀弦乐歌剧 / 《叙拉古人》新秩序交锋",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:514563",
        "pools": [],
        "regions": ["叙拉古"],
        "short_tag": "狂野孤高歌剧人声 / 《叙拉古人》狼群啸月",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:953955",
        "pools": [],
        "regions": ["叙拉古"],
        "short_tag": "冷艳紧张 / 《红丝绒》霓虹暗流交锋",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:697641",
        "pools": [],
        "regions": ["叙拉古"],
        "short_tag": "优雅摇滚人声 / 缄默德克萨斯个人EP，雨夜孤狼主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:125090",
        "pools": [],
        "regions": ["叙拉古"],
        "short_tag": "激昂法庭交响摇滚 / 斥罪个人EP，铁锤裁决主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:232242",
        "pools": [],
        "regions": ["叙拉古"],
        "short_tag": "癫狂华丽摇滚 / 荒芜拉普兰德个人EP，狂欢与獠牙主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    # --- 10. 伊比利亚与深海（新增 5 首） ---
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
    {
        "id": "msr:880340",
        "pools": [],
        "regions": ["伊比利亚与深海"],
        "short_tag": "深海迷幻压迫 / 《水月与深蓝之树》海嗣交战",
        "is_vocal": False,
        "auto_fallback": True,
    },
    {
        "id": "msr:461182",
        "pools": [],
        "regions": ["伊比利亚与深海"],
        "short_tag": "神圣空灵女声 / 归溟幽灵鲨个人EP，海潮歌咏主场",
        "is_vocal": True,
        "auto_fallback": True,
    },
    {
        "id": "msr:779488",
        "pools": [],
        "regions": ["伊比利亚与深海"],
        "short_tag": "厚重怒涛摇滚 / 乌尔比安个人EP，深海猎人誓约主场",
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

# 十块大区绿灯词表：严格避免单字、单字母以及日常泛用词（如 博士、家族、总辖、律法、大群），防止无关剧情误亮绿灯
REGION_GREEN_LIGHTS: list[dict[str, Any]] = [
    {
        "region": "罗德岛与巴别塔",
        "comment": "地区音乐：罗德岛与巴别塔",
        "keys": [
            "罗德岛", "巴别塔", "卡兹戴尔", "本舰", "舰桥", "罗德岛甲板",
            "阿米娅", "凯尔希", "特蕾西娅", "维什戴尔", "逻各斯", "可露希尔", "迷迭香", "煌姐",
        ],
        "track_ids": [
            "msr:048797", "msr:779439", "msr:953984", "msr:514584", "msr:880323",
            "msr:461148", "msr:779480", "msr:953979", "msr:232202",
        ],
    },
    {
        "region": "大炎与龙门",
        "comment": "地区音乐：大炎与龙门",
        "keys": [
            "大炎", "龙门", "尚蜀", "百灶", "玉门", "炎国", "岁兽", "岁相",
            "近卫局", "企鹅物流", "鲤氏侦探", "怀黍离", "将进酒",
            "陈晖洁", "老陈", "陈sir", "星熊", "重岳", "老鲤", "神农", "天师府", "魏彦吾", "诗怀雅",
        ],
        "track_ids": [
            "msr:125094", "msr:048799", "msr:779481", "msr:880350", "msr:953928",
            "msr:697631", "msr:125015", "msr:232274", "ingame:bat_longmenbat",
        ],
    },
    {
        "region": "乌萨斯",
        "comment": "地区音乐：乌萨斯",
        "keys": [
            "乌萨斯", "切尔诺伯格", "整合运动", "雪怪小队", "北境冻原", "乌萨斯帝国", "学生自治团",
            "爱国者", "霜星", "塔露拉", "梅菲斯特", "浮士德", "凛冬", "真理", "古米", "赫拉格",
        ],
        "track_ids": [
            "msr:880361", "msr:514579", "msr:125018", "msr:125014", "msr:048741",
            "msr:125016", "msr:306854", "msr:048743", "msr:048711",
        ],
    },
    {
        "region": "雪境与萨米",
        "comment": "地区音乐：雪境与萨米",
        "keys": [
            "谢拉格", "喀兰贸易", "蔓珠院", "萨米", "无垠冰原", "银凇", "雪境",
            "银灰", "恩希欧迪斯", "初雪", "崖心", "灵知", "角峰", "黑骑士", "锏姐",
            "提丰", "寒檀", "圣聆初雪", "凛御银灰",
        ],
        "track_ids": [
            "msr:306834", "msr:953974", "msr:697619", "msr:779429", "msr:461144", "msr:697628",
        ],
    },
    {
        "region": "维多利亚",
        "comment": "地区音乐：维多利亚",
        "keys": [
            "维多利亚", "伦蒂尼姆", "塔拉", "深池", "军事委员会", "蒸汽骑士", "高卢",
            "维娜", "推进之王", "风笛", "号角", "苇草", "焰影苇草", "赫德雷", "伊内丝", "琴柳", "阿斯卡纶",
        ],
        "track_ids": [
            "msr:779412", "msr:953965", "msr:880363", "msr:514562", "msr:514530", "msr:306844",
        ],
    },
    {
        "region": "哥伦比亚与莱茵生命",
        "comment": "地区音乐：哥伦比亚与莱茵生命",
        "keys": [
            "哥伦比亚", "莱茵生命", "特里蒙", "莱茵总辖", "孤星", "能量科", "生态科", "防卫科", "结构科",
            "塞雷娅", "赫默", "白面鸮", "伊芙利特", "缪尔赛思", "克里斯汀", "多萝西", "梅尔", "麦哲伦", "霍尔海雅",
        ],
        "track_ids": [
            "msr:232266", "msr:461158", "msr:880337", "msr:232276", "msr:880368", "msr:461190",
        ],
    },
    {
        "region": "卡西米尔",
        "comment": "地区音乐：卡西米尔",
        "keys": [
            "卡西米尔", "大骑士领", "无胄盟", "商业联合会", "监正会", "红松骑士团", "血骑士",
            "临光", "玛莉娅", "瑕光", "玛恩纳", "耀骑士", "鞭刃", "焰尾", "远牙", "灰毫", "白金", "砾骑士",
        ],
        "track_ids": [
            "msr:697630", "msr:697642", "msr:953900", "msr:048738", "msr:461173", "msr:048748",
        ],
    },
    {
        "region": "拉特兰",
        "comment": "地区音乐：拉特兰",
        "keys": [
            "拉特兰", "万国峰会", "教皇厅", "拉特兰律法", "公证所", "萨科塔", "铳骑", "先驱者",
            "能天使", "莫斯提马", "菲亚梅塔", "送葬人", "圣约送葬人", "蕾缪安", "塞茜莉亚", "安多恩", "见行者",
        ],
        "track_ids": [
            "msr:697636", "msr:880335", "msr:125041", "msr:880374", "msr:779428", "msr:306818",
        ],
    },
    {
        "region": "叙拉古",
        "comment": "地区音乐：叙拉古",
        "keys": [
            "叙拉古", "沃尔西尼", "新沃尔西尼", "叙拉古家族", "狼之主", "红丝绒", "贝洛内", "萨卢佐",
            "德克萨斯", "拉普兰德", "缄默德克萨斯", "荒芜拉普兰德", "斥罪", "拉维妮娅", "伺夜",
        ],
        "track_ids": [
            "msr:880356", "msr:514563", "msr:953955", "msr:697641", "msr:125090", "msr:232242",
        ],
    },
    {
        "region": "伊比利亚与深海",
        "comment": "地区音乐：伊比利亚与深海",
        "keys": [
            "伊比利亚", "阿戈尔", "深海猎人", "海嗣", "审判庭", "大静谧", "盐风城", "愚人号", "格兰法洛",
            "斯卡蒂", "歌蕾蒂娅", "幽灵鲨", "乌尔比安", "流明", "艾丽妮", "大群意志",
        ],
        "track_ids": [
            "msr:514550", "msr:953915", "msr:306827", "msr:880340", "msr:461182", "msr:779488",
        ],
    },
]


def main() -> None:
    catalog_raw = json.loads((DATA_DIR / "catalog_all.json").read_text(encoding="utf-8"))
    by_id = {item["id"]: item for item in catalog_raw}

    # 校验单字触发词与重复定义
    seen_ids: set[str] = set()
    for entry in TRACK_DEFS:
        tid = entry["id"]
        if tid in seen_ids:
            raise ValueError(f"Duplicate track id in TRACK_DEFS: {tid}")
        seen_ids.add(tid)
        if tid not in by_id:
            raise KeyError(f"Track id not found in catalog_all.json: {tid}")

    for g in REGION_GREEN_LIGHTS:
        for kw in g["keys"]:
            if len(kw.strip()) < 2:
                raise ValueError(f"Single-char/empty keyword forbidden in '{g['region']}': {kw!r}")
        for tid in g["track_ids"]:
            if tid not in seen_ids:
                raise KeyError(f"Region '{g['region']}' references track not in TRACK_DEFS: {tid}")

    tracks: dict[str, dict[str, Any]] = {}
    pool_tracks: dict[str, list[str]] = {name: [] for name, _, _ in POOL_META}
    name_index: dict[str, str] = {}

    for entry in TRACK_DEFS:
        tid = entry["id"]
        src = by_id[tid]

        prts_url = ""
        ingame_path = ""
        netease_id = None
        intro_sec = 0.0
        if src["ingame_records"]:
            intro_sec = src["ingame_records"][0].get("intro_sec", 0.0)
            for rec in src["ingame_records"]:
                if not prts_url and rec.get("prts_audio_url"):
                    prts_url = rec["prts_audio_url"]
                if not ingame_path and rec.get("ingame_path"):
                    ingame_path = rec["ingame_path"]
                if not netease_id and rec.get("netease_id"):
                    netease_id = rec["netease_id"]

        if not prts_url and ingame_path:
            clean_p = ingame_path if ingame_path.startswith("/") else "/" + ingame_path
            prts_url = f"https://static.prts.wiki/music/music{clean_p}.mp3"

        static_filename = f"{tid.replace(':', '_')}.mp3"

        track_obj = {
            "id": tid,
            "name": src["name"],
            "aliases": src["aliases"],
            "short_tag": entry["short_tag"],
            "album_name": src["album_name"],
            "static_filename": static_filename,
            "msr_cid": src["msr_cid"],
            "prts_audio_url": prts_url,
            "netease_id": netease_id,
            "source_audio_ext": src["audio_ext"] or "mp3",
            "intro_sec": intro_sec,
            "is_vocal": entry["is_vocal"],
            "is_ep": src["is_ep"],
            "ep_operators": src["ep_operators"],
            "scene_pools": entry["pools"],
            "regions": entry["regions"],
            "auto_fallback_ambient": entry["auto_fallback"],
        }
        tracks[tid] = track_obj

        nk = src["name"].lower()
        if nk in name_index and name_index[nk] != tid:
            raise ValueError(f"Duplicate track name collision: {src['name']}")
        name_index[nk] = tid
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

    playlist_data = {
        "schema_version": "1.0.0",
        "note": "正式版 96 首精选曲库映射清单：9 个常驻/爆发场景池 + 静音留白 + 10 大地区扩展曲库，音频走独立静态仓高质量 MP3 按需加载与内存临时缓存。",
        "audio_hosting": {
            "audio_base_url": "https://muyue361433.github.io/arknights-tavern-bgm-audio",
            "static_ext": "mp3",
            "target_quality": "keep_original_mp3_or_transcode_wav_192kbps",
            "on_demand_blob_cache": True,
            "max_cached_tracks": 20,
            "release_on_unload": True,
        },
        "playback_defaults": {
            "crossfade_ms": 1500,
            "hard_cut_on_silence": True,
            "async_preload": True,
            "default_pool_play_mode": "pool_next",
            "supported_play_modes": ["pool_next", "single_loop", "play_once_stop"],
            "burst_fallback_to_last_ambient": True,
            "history_decay_factor": 0.25,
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

    (DATA_DIR / "playlist.json").write_text(
        json.dumps(playlist_data, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    # 生成蓝灯世界书文本（按确认修改：用「上下文中会标明……」且不含任何内部机制术语）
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
            "上下文中会标明当前正在播放的背景音乐。仅当剧情氛围、地点或战况出现明显转折，当前音乐不再贴合时，在回复最顶端先写一行 `<bgm>指令</bgm>` 再写正文；氛围未变时无需输出该标签。",
            "常规局面填写下方「长驻铺底」或「短时爆发」中的任一场景分类名即可；遇到特定地域风貌或角色重要主场时，也可直接填写清单或下方「地区扩展曲库」中的完整歌名（角色个人 EP 仅在其高光或情绪主场时点播）。若遇骤停或惊变，需先瞬间停掉当前音乐制造真空、再随下文推进缓缓起新曲，可写 `<bgm>静音留白 | 歌名或场景分类名</bgm>`（如 `<bgm>静音留白 | 悲痛冲击</bgm>`）；若确实需要彻底保持无声静默，则单写 `<bgm>静音留白</bgm>`。",
            "",
            "【长驻铺底（适合延续性的大局面与日常）】",
            *ambient_lines,
            "",
            "【短时爆发（适合冲突、交火与强烈情绪转折）】",
            *burst_lines,
        ]
    )

    green_entries: list[dict[str, Any]] = []
    for g in REGION_GREEN_LIGHTS:
        items = []
        for tid in g["track_ids"]:
            t = tracks[tid]
            items.append(f"- {t['name']} [{t['short_tag']}]")
        content = "\n".join([f"[地区扩展曲库：{g['region']}]", *items])
        green_entries.append({**g, "content": content})

    md_lines = [
        f"# 正式版世界书文本（{len(tracks)}首精选）",
        "",
        "## 条目 0：常驻总纲与九场景池（`constant: true`）",
        "",
        "```text",
        blue_entry_content,
        "```",
        "",
    ]
    for idx, ge in enumerate(green_entries, start=1):
        md_lines.extend(
            [
                f"## 条目 {idx}：地区扩展 · {ge['region']}",
                f"- 触发关键词：`{', '.join(ge['keys'])}`",
                "",
                "```text",
                ge["content"],
                "```",
                "",
            ]
        )
    (WORLDBOOK_DIR / "worldbook.md").write_text("\n".join(md_lines), encoding="utf-8")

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

    (WORLDBOOK_DIR / "worldbook_tavern.json").write_text(
        json.dumps({"entries": tavern_entries}, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    # 校验每一首都具备可下载源（msr_cid 或 prts_audio_url）
    no_source = [tid for tid, t in tracks.items() if not t["msr_cid"] and not t["prts_audio_url"]]
    if no_source:
        raise RuntimeError(f"Tracks missing downloadable source: {no_source}")

    print(f"Generated playlist.json with {len(tracks)} tracks.")
    print(f"Pools summary: { {k: len(v['track_ids']) for k, v in pools_obj.items()} }")
    print(f"Generated worldbook.md and worldbook_tavern.json ({len(tavern_entries)} entries).")
    print(f"All {len(tracks)} tracks verified to have msr_cid or prts_audio_url.")


if __name__ == "__main__":
    main()
