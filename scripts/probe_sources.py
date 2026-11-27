"""探测塞壬唱片官网 API 与 PRTS 游戏内音乐一览的连通性与数据结构。"""

from __future__ import annotations

import json
import subprocess
import urllib.parse
from pathlib import Path

RAW_DIR = Path(__file__).resolve().parent.parent / "data" / "raw"
RAW_DIR.mkdir(parents=True, exist_ok=True)


def fetch_with_curl(url: str, timeout: int = 20) -> bytes:
    """使用 Windows 自带 curl.exe 抓取，自动兼容系统代理与现代 TLS。"""
    cmd = [
        "curl.exe",
        "-sSL",
        "--max-time",
        str(timeout),
        "-H",
        "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "-H",
        "Accept: application/json, text/html, */*",
        url,
    ]
    res = subprocess.run(cmd, capture_output=True, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"curl failed ({res.returncode}): {res.stderr.decode('utf-8', 'replace')}")
    return res.stdout


def main() -> None:
    targets = {
        "msr_songs.json": "https://monster-siren.hypergryph.com/api/songs",
        "msr_albums.json": "https://monster-siren.hypergryph.com/api/albums",
        "prts_music_wikitext.json": (
            "https://prts.wiki/api.php?"
            + urllib.parse.urlencode(
                {
                    "action": "query",
                    "titles": "音乐鉴赏/游戏内音乐一览",
                    "prop": "revisions",
                    "rvprop": "content",
                    "rvslots": "main",
                    "format": "json",
                    "formatversion": "2",
                }
            )
        ),
    }

    for filename, url in targets.items():
        try:
            raw = fetch_with_curl(url)
            out_path = RAW_DIR / filename
            out_path.write_bytes(raw)
            print(f"[OK] {filename}: {len(raw)} bytes -> {out_path}")
            data = json.loads(raw.decode("utf-8"))
            if filename == "msr_songs.json":
                songs = data.get("data", {}).get("list", [])
                print(f"  MSR songs count: {len(songs)}, sample: {songs[:2]}")
                if songs:
                    cid = songs[0]["cid"]
                    detail_raw = fetch_with_curl(f"https://monster-siren.hypergryph.com/api/song/{cid}")
                    (RAW_DIR / "msr_song_sample.json").write_bytes(detail_raw)
                    print(f"  MSR song detail sample ({cid}): {detail_raw.decode('utf-8')[:300]}")
            elif filename == "msr_albums.json":
                albums = data.get("data", [])
                print(f"  MSR albums count: {len(albums)}, sample: {albums[:2]}")
            elif filename == "prts_music_wikitext.json":
                pages = data.get("query", {}).get("pages", [])
                if pages and "revisions" in pages[0]:
                    wikitext = pages[0]["revisions"][0]["slots"]["main"]["content"]
                    (RAW_DIR / "prts_music_wikitext.txt").write_text(wikitext, encoding="utf-8")
                    print(f"  PRTS wikitext length: {len(wikitext)} chars")
                    print(f"  PRTS preview:\n{wikitext[:600]}")
                else:
                    print(f"  PRTS unexpected structure: {str(data)[:400]}")
        except Exception as exc:
            print(f"[ERR] {filename}: {exc}")


if __name__ == "__main__":
    main()
