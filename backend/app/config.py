from __future__ import annotations

import os
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parents[2]
DATA_DIR = Path(os.getenv("DATAQUERY_DATA_DIR", ROOT_DIR / ".data")).resolve()
FRONTEND_DIST = ROOT_DIR / "dist"
META_DB = DATA_DIR / "metadata.sqlite3"
DEMO_DB = DATA_DIR / "demo_sales.sqlite3"

MAX_RESULT_ROWS = 1000
MAX_RESULT_BYTES = 20 * 1024 * 1024
QUERY_TIMEOUT_SECONDS = 30
CONFIRMATION_TTL_SECONDS = 15 * 60

