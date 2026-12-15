"""Small OpenF1 / Jolpica client with throttling, retries and an on-disk JSON cache.

Every response is saved under data/raw/, so a re-run only downloads what is missing.
"""
from __future__ import annotations

import json
import time
from pathlib import Path
from urllib.parse import urlencode

import requests

OPENF1 = "https://api.openf1.org/v1"
JOLPICA = "https://api.jolpi.ca/ergast/f1"


class Client:
    def __init__(self, raw_dir: str | Path = "data/raw", min_interval: float = 0.4,
                 max_retries: int = 6, timeout: int = 60):
        self.raw_dir = Path(raw_dir)
        self.min_interval = min_interval
        self.max_retries = max_retries
        self.timeout = timeout
        self._last = 0.0
        self.http = requests.Session()
        self.http.headers["User-Agent"] = "APEX-research-pipeline/0.1"

    # ---------------------------------------------------------------- core
    def _get(self, url: str):
        for attempt in range(self.max_retries):
            wait = self.min_interval - (time.time() - self._last)
            if wait > 0:
                time.sleep(wait)
            self._last = time.time()
            try:
                r = self.http.get(url, timeout=self.timeout)
            except requests.RequestException:
                time.sleep(2 ** attempt)
                continue
            if r.status_code == 200:
                return r.json()
            if r.status_code == 404:
                # OpenF1 answers 404 {"detail": "No results found."} for empty queries
                return []
            if r.status_code in (429, 500, 502, 503, 504):
                retry_after = r.headers.get("Retry-After")
                time.sleep(float(retry_after) if retry_after else 2 ** attempt)
                continue
            r.raise_for_status()
        raise RuntimeError(f"Gave up after {self.max_retries} tries: {url}")

    def _cached(self, path: Path, url: str):
        if path.exists():
            return json.loads(path.read_text())
        data = self._get(url)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data))
        return data

    # ---------------------------------------------------------------- OpenF1
    def openf1(self, endpoint: str, cache_as: str | None = None, **params):
        url = f"{OPENF1}/{endpoint}?{urlencode(params)}"
        if cache_as is None:
            return self._get(url)
        return self._cached(self.raw_dir / "openf1" / cache_as, url)

    def sessions(self, year: int):
        return self.openf1("sessions", f"sessions_{year}.json", year=year)

    def session_table(self, session_key: int, endpoint: str, year: int):
        return self.openf1(endpoint, f"{year}/{session_key}/{endpoint}.json",
                           session_key=session_key)

    # ---------------------------------------------------------------- Jolpica
    def jolpica(self, path: str, cache_as: str, limit: int = 100):
        """Fetch every page of a Jolpica (Ergast-compatible) endpoint."""
        out_path = self.raw_dir / "jolpica" / cache_as
        if out_path.exists():
            return json.loads(out_path.read_text())
        pages, offset = [], 0
        while True:
            data = self._get(f"{JOLPICA}/{path}.json?limit={limit}&offset={offset}")
            mr = data["MRData"]
            pages.append(mr)
            offset += limit
            if offset >= int(mr["total"]):
                break
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(pages))
        return pages
