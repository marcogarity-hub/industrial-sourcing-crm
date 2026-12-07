"""Run the local sourcing CRM with ``python3 -m crm``."""

from __future__ import annotations

import argparse
import os
from wsgiref.simple_server import WSGIRequestHandler, make_server

from .server import CRMApplication, DEFAULT_DB_PATH, _is_loopback, load_demo_store
from .store import Store


class QuietRequestHandler(WSGIRequestHandler):
    """Avoid logging URLs, query filters, or request fields from the workspace."""

    def log_message(self, format, *args):
        return


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Run the private local sourcing CRM and its public demo.")
    parser.add_argument("--host", default="127.0.0.1", help="bind address (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8765, help="HTTP port (default: 8765)")
    parser.add_argument(
        "--db",
        default=DEFAULT_DB_PATH,
        help=f"private workspace SQLite file (default: {DEFAULT_DB_PATH})",
    )
    parser.add_argument(
        "--allow-network",
        action="store_true",
        help="deliberately allow a non-loopback bind; use only behind a trusted TLS reverse proxy",
    )
    parser.add_argument(
        "--secure-cookie",
        action="store_true",
        help="add the Secure cookie attribute when HTTPS is provided by a trusted reverse proxy",
    )
    args = parser.parse_args(argv)

    if not 0 <= args.port <= 65535:
        parser.error("--port must be between 0 and 65535")
    if not _is_loopback(args.host) and not args.allow_network:
        parser.error("non-loopback binding requires the deliberate --allow-network option")

    password = os.environ.get("CRM_PASSWORD")
    if not password:
        parser.error("set a non-empty CRM_PASSWORD environment variable before starting the server")

    # New SQLite files and state directories are private to the operator (0600/0700).
    # This only affects newly created paths; existing user paths are left as-is.
    os.umask(0o077)
    workspace_store = Store(os.path.expanduser(args.db))
    demo_store, demo_directory = load_demo_store()
    app = CRMApplication(
        workspace_store,
        demo_store,
        password=password,
        host=args.host,
        port=args.port,
        secure_cookie=args.secure_cookie,
    )
    try:
        with make_server(args.host, args.port, app, handler_class=QuietRequestHandler) as httpd:
            app.configure_listener(args.host, httpd.server_port, actual_name=httpd.server_name)
            print(f"CRM listening on {args.host}:{httpd.server_port}")
            httpd.serve_forever()
    except KeyboardInterrupt:
        print("CRM stopped.")
    finally:
        workspace_store.close()
        demo_store.close()
        demo_directory.cleanup()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
