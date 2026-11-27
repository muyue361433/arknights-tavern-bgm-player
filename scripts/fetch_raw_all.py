"""批量拉取塞壬唱片专辑/单曲详情与 PRTS 音乐维基原始文本到本地 data/raw/。"""

from __future__ import annotations

import json
import subprocess
import tempfile
import urllib.parse
from pathlib import Path

RAW_DIR = Path(__file__).resolve().parent.parent / "data" / "raw"
RAW_DIR.mkdir(parents=True, exist_ok=True)

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"


def curl_get(url: str, timeout: int = 20, use_browser_ua: bool = True) -> bytes:
    cmd = ["curl.exe", "-fsSL", "--max-time", str(timeout)]
    if use_browser_ua:
        cmd.extend(["-A", UA])
    cmd.append(url)
    res = subprocess.run(cmd, capture_output=True, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"curl failed ({res.returncode}) for {url}")
    return res.stdout


def curl_parallel_json(urls_by_id: dict[str, str], batch_size: int = 80) -> dict[str, dict]:
    """使用 curl -Z 并发拉取多个 JSON 接口，显著减少进程启动开销。"""
    items = list(urls_by_id.items())
    results: dict[str, dict] = {}
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        for start in range(0, len(items), batch_size):
            batch = items[start : start + batch_size]
            cfg_lines: list[str] = []
            out_files: list[tuple[str, Path]] = []
            for key, url in batch:
                out_path = tmp_dir / f"{key}.json"
                out_files.append((key, out_path))
                cfg_lines.append(f'url = "{url}"')
                cfg_lines.append(f'output = "{out_path.as_posix()}"')
            cfg_path = tmp_dir / f"batch_{start}.curl"
            cfg_path.write_text("\n".join(cfg_lines), encoding="utf-8")
            subprocess.run(
                [
                    "curl.exe",
                    "-sSL",
                    "-Z",
                    "--parallel-max",
                    "24",
                    "--max-time",
                    "20",
                    "-A",
                    UA,
                    "-K",
                    str(cfg_path),
                ],
                capture_output=True,
                check=False,
            )
            for key, out_path in out_files:
                if not out_path.exists():
                    continue
                try:
                    parsed = json.loads(out_path.read_text(encoding="utf-8"))
                    if isinstance(parsed, dict) and parsed.get("code") == 0:
                        results[key] = parsed.get("data", {})
                except Exception:
                    continue
            print(f"  batch {start + len(batch)}/{len(items)} -> ok={len(results)}")
    return results


def main() -> None:
    print("[1/4] Fetching MSR songs & albums index...")
    songs_raw = curl_get("https://monster-siren.hypergryph.com/api/songs")
    albums_raw = curl_get("https://monster-siren.hypergryph.com/api/albums")
    (RAW_DIR / "msr_songs.json").write_bytes(songs_raw)
    (RAW_DIR / "msr_albums.json").write_bytes(albums_raw)

    songs = json.loads(songs_raw.decode("utf-8"))["data"]["list"]
    albums = json.loads(albums_raw.decode("utf-8"))["data"]
    print(f"  songs={len(songs)}, albums={len(albums)}")

    print("[2/4] Fetching MSR album details (for intro & track order)...")
    album_urls = {
        a["cid"]: f"https://monster-siren.hypergryph.com/api/album/{a['cid']}/detail"
        for a in albums
    }
    album_details = curl_parallel_json(album_urls)
    (RAW_DIR / "msr_album_details.json").write_text(
        json.dumps(album_details, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print("[3/4] Fetching MSR song details (for lyricUrl & audio format)...")
    song_urls = {
        s["cid"]: f"https://monster-siren.hypergryph.com/api/song/{s['cid']}"
        for s in songs
    }
    song_details = curl_parallel_json(song_urls)
    (RAW_DIR / "msr_song_details.json").write_text(
        json.dumps(song_details, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print("[4/4] Fetching PRTS wiki pages...")
    prts_pages = {
        "prts_ingame_music.wiki": "音乐鉴赏/游戏内音乐一览",
        "prts_ost.wiki": "音乐鉴赏",
        "prts_singles.wiki": "音乐鉴赏/独立单曲",
        "prts_derivative_music.wiki": "衍生作品/音乐",
    }
    for fname, title in prts_pages.items():
        url = "https://prts.wiki/index.php?" + urllib.parse.urlencode(
            {"title": title, "action": "raw"}
        )
        data = curl_get(url, timeout=25, use_browser_ua=False)
        (RAW_DIR / fname).write_bytes(data)
        print(f"  {fname}: {len(data)} bytes")


if __name__ == "__main__":
    main()
