"""按正式版映射清单抓取原曲并生成独立静态音频仓目录（保留官源 MP3，WAV 转高质量 MP3）。"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_PLAYLIST = ROOT_DIR / "data" / "playlist.json"
DEFAULT_OUT_DIR = ROOT_DIR / "static_audio"
DEFAULT_RAW_DIR = ROOT_DIR / "audio_cache" / "raw"


def run_curl(url: str, *, out_path: Path | None = None, empty_ua: bool = False, timeout: int = 120) -> bytes:
    """调用 Windows 自带 curl.exe 获取接口 JSON 或下载音频文件。"""
    cmd = ["curl.exe", "-fsSL", "--max-time", str(timeout)]
    if empty_ua:
        cmd.extend(["-H", "User-Agent:"])
    else:
        cmd.extend(["-H", "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)"])
    if out_path is not None:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = out_path.with_suffix(out_path.suffix + ".part")
        cmd.extend(["-o", str(tmp_path), url])
        res = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if res.returncode != 0:
            if tmp_path.exists():
                tmp_path.unlink()
            raise RuntimeError(f"curl download failed ({res.returncode}): {res.stderr.strip()}")
        tmp_path.replace(out_path)
        return b""
    cmd.append(url)
    res = subprocess.run(cmd, capture_output=True, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"curl fetch failed ({res.returncode}): {res.stderr.decode('utf-8', 'replace').strip()}")
    return res.stdout


def resolve_msr_source_url(cid: str) -> tuple[str, str]:
    """用稳定 cid 实时换取塞壬唱片最新签名直链及扩展名。"""
    raw = run_curl(f"https://monster-siren.hypergryph.com/api/song/{cid}", timeout=20)
    payload = json.loads(raw.decode("utf-8"))
    source_url = (payload.get("data") or {}).get("sourceUrl") or ""
    if not source_url:
        raise RuntimeError(f"MSR API returned empty sourceUrl for cid={cid}")
    path_part = source_url.split("?", 1)[0].lower()
    ext = "wav" if path_part.endswith(".wav") else "mp3"
    return source_url, ext


def transcode_to_mp3(ffmpeg_bin: str, src_path: Path, dst_path: Path, track: dict[str, Any], bitrate: str) -> None:
    """将无损 WAV 转为高质量 MP3，并写入曲名与专辑元数据。"""
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = dst_path.with_suffix(".tmp.mp3")
    cmd = [
        ffmpeg_bin,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(src_path),
        "-vn",
        "-codec:a",
        "libmp3lame",
        "-b:a",
        bitrate,
        "-map_metadata",
        "-1",
        "-metadata",
        f"title={track['name']}",
        "-metadata",
        f"album={track.get('album_name') or 'Arknights OST'}",
        str(tmp_path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if res.returncode != 0:
        if tmp_path.exists():
            tmp_path.unlink()
        raise RuntimeError(f"ffmpeg failed ({res.returncode}): {res.stderr.strip()}")
    tmp_path.replace(dst_path)


def process_track(
    track: dict[str, Any],
    *,
    out_dir: Path,
    raw_dir: Path,
    ffmpeg_bin: str | None,
    bitrate: str,
    force: bool,
) -> dict[str, Any]:
    """处理单首曲目：命中跳过、拉取原档、保留 MP3 或转码 WAV。"""
    static_name = track["static_filename"]
    out_path = out_dir / static_name
    if out_path.exists() and not force:
        return {"id": track["id"], "name": track["name"], "status": "cached", "bytes": out_path.stat().st_size}

    base_stem = track["id"].replace(":", "_")
    downloaded_path: Path | None = None
    source_kind = ""

    # 优先走塞壬官网原档，确保音质最优
    if track.get("msr_cid"):
        try:
            url, ext = resolve_msr_source_url(track["msr_cid"])
            cand_raw = raw_dir / f"{base_stem}.{ext}"
            if not cand_raw.exists() or force:
                run_curl(url, out_path=cand_raw, empty_ua=False, timeout=180)
            downloaded_path = cand_raw
            source_kind = f"msr_{ext}"
        except Exception as exc:
            if not track.get("prts_audio_url"):
                raise
            print(f"  [WARN] MSR failed for {track['id']} ({exc}), falling back to PRTS...", file=sys.stderr)

    if downloaded_path is None and track.get("prts_audio_url"):
        cand_raw = raw_dir / f"{base_stem}.mp3"
        if not cand_raw.exists() or force:
            run_curl(track["prts_audio_url"], out_path=cand_raw, empty_ua=True, timeout=120)
        downloaded_path = cand_raw
        source_kind = "prts_mp3"

    if downloaded_path is None:
        raise RuntimeError(f"No downloadable audio source for {track['id']}")

    if downloaded_path.suffix.lower() == ".mp3":
        out_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(downloaded_path, out_path)
        action = "copied_mp3"
    else:
        if not ffmpeg_bin:
            raise RuntimeError(f"ffmpeg is required to transcode {downloaded_path.name} to MP3")
        transcode_to_mp3(ffmpeg_bin, downloaded_path, out_path, track, bitrate)
        action = f"transcoded_{bitrate}"

    return {
        "id": track["id"],
        "name": track["name"],
        "status": action,
        "source": source_kind,
        "raw_bytes": downloaded_path.stat().st_size,
        "out_bytes": out_path.stat().st_size,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="拉取正式版曲库并生成独立静态音频目录")
    parser.add_argument("--playlist", type=Path, default=DEFAULT_PLAYLIST)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--raw-dir", type=Path, default=DEFAULT_RAW_DIR)
    parser.add_argument("--bitrate", default="192k", help="WAV 转 MP3 码率，默认 192k")
    parser.add_argument("--ids", nargs="*", help="仅处理指定的 track_id 列表")
    parser.add_argument("--limit", type=int, default=0, help="最多处理前 N 首（0 表示全部）")
    parser.add_argument("--force", action="store_true", help="忽略本地已有文件重新拉取转码")
    args = parser.parse_args()

    playlist = json.loads(args.playlist.read_text(encoding="utf-8"))
    tracks: dict[str, dict[str, Any]] = playlist["tracks"]
    ffmpeg_bin = shutil.which("ffmpeg")

    selected = list(tracks.values())
    if args.ids:
        wanted = set(args.ids)
        selected = [t for t in selected if t["id"] in wanted]
    if args.limit and args.limit > 0:
        selected = selected[: args.limit]

    print(f"Preparing {len(selected)} tracks -> {args.out_dir} (ffmpeg={ffmpeg_bin or 'NOT_FOUND'}, bitrate={args.bitrate})")

    results: list[dict[str, Any]] = []
    errors: list[str] = []
    for idx, track in enumerate(selected, start=1):
        try:
            res = process_track(
                track,
                out_dir=args.out_dir,
                raw_dir=args.raw_dir,
                ffmpeg_bin=ffmpeg_bin,
                bitrate=args.bitrate,
                force=args.force,
            )
            results.append(res)
            size_mb = (res.get("out_bytes") or res.get("bytes", 0)) / (1024 * 1024)
            print(f"[{idx}/{len(selected)}] OK {track['id']} {track['name']} -> {res['status']} ({size_mb:.2f} MB)")
        except Exception as exc:
            msg = f"{track['id']} {track['name']}: {exc}"
            errors.append(msg)
            print(f"[{idx}/{len(selected)}] ERR {msg}", file=sys.stderr)

    args.out_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = args.out_dir / "manifest.json"
    manifest_path.write_text(json.dumps({"results": results, "errors": errors}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Done. ok={len(results)}, err={len(errors)}. Manifest -> {manifest_path}")
    if errors:
        sys.exit(1)


if __name__ == "__main__":
    main()
