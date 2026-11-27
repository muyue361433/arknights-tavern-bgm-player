"""本地联调静态服务器：为 dev/simulator.html 与 static_audio/ 提供带 CORS 头的 HTTP 访问。"""

from __future__ import annotations

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent


class CorsStaticHandler(SimpleHTTPRequestHandler):
    """允许跨域与 Range 请求，便于模拟静态音频仓与内存 Blob 缓存。"""

    def end_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.end_headers()


def main() -> None:
    parser = argparse.ArgumentParser(description="启动明日方舟酒馆播放器本地测试台服务器")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()

    handler = partial(CorsStaticHandler, directory=str(ROOT_DIR))
    server = ThreadingHTTPServer((args.host, args.port), handler)
    print(f"AK-BGM Dev Simulator running at: http://{args.host}:{args.port}/dev/simulator.html")
    print(f"Static audio base URL: http://{args.host}:{args.port}/static_audio")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
