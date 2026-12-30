# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""按用户指令读取兼容接口的模型标识，不向浏览器转交上游响应。"""

import http.client
import json
import re
import socket
import ssl
import time
from dataclasses import dataclass
from urllib.parse import urlencode, urlsplit

from .discovery_targets import Confirmations, Target, fault as _fault

OPENAI = ("openai.chat_completions", "openai.responses")
ANTHROPIC = "anthropic.messages"
GEMINI = "google.generate_content"
MAX_RESPONSE = 4 * 1024 * 1024


def _remaining(deadline: float) -> float:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError
    return remaining


def _read(target: Target, path: str, headers: dict[str, str], deadline: float) -> dict:
    # 直接使用已检查的 IP，保留原主机和端口，不走代理或跟随重定向。
    context = ssl.create_default_context() if target.scheme == "https" else None
    if context:
        conn = http.client.HTTPSConnection(
            target.host, target.port, context=context, timeout=_remaining(deadline)
        )
    else:
        conn = http.client.HTTPConnection(target.host, target.port, timeout=_remaining(deadline))
    try:
        for ip in target.addresses:
            try:
                conn.sock = socket.create_connection((ip, target.port), _remaining(deadline))
                break
            except TimeoutError:
                if ip == target.addresses[-1]:
                    raise
            except OSError:
                continue
        else:
            raise _fault()
        conn.sock.settimeout(_remaining(deadline))
        if context:
            conn.sock = context.wrap_socket(conn.sock, server_hostname=target.host)
        conn.request("GET", path, headers=headers)
        with conn.getresponse() as response:
            if response.status in (401, 403):
                raise _fault("DISCOVERY_AUTH")
            if response.status != 200:
                raise _fault()
            body = bytearray()
            while chunk := response.read1(65536):
                body.extend(chunk)
                if len(body) > MAX_RESPONSE:
                    raise _fault()
                timeout = _remaining(deadline)
                if conn.sock:
                    conn.sock.settimeout(timeout)
            return json.loads(body)
    finally:
        conn.close()


@dataclass(frozen=True, repr=False)
class Discovery:
    """仅在一次操作内使用的连接快照，离开数据库读锁后执行。"""

    base_url: str
    api_key: str
    api_format: str
    source: tuple[str | None, int | None] = (None, None)
    confirmation: str | None = None
    anonymous: bool = False

    def fetch(self, confirmations: Confirmations | None = None) -> dict:
        """检查本次访问范围，返回待确认来源或有限的模型列表。"""
        try:
            return self._fetch(confirmations or Confirmations())
        except ssl.SSLCertVerificationError:
            raise _fault("DISCOVERY_CERTIFICATE") from None
        except TimeoutError:
            raise _fault("DISCOVERY_TIMEOUT") from None
        except (OSError, ValueError, TypeError, http.client.HTTPException, RecursionError):
            raise _fault() from None

    def _fetch(self, confirmations: Confirmations) -> dict:
        if self.api_format not in (*OPENAI, ANTHROPIC, GEMINI):
            raise _fault("INVALID_ARGUMENT")
        if self.api_key and not re.fullmatch(r"[!-~]+", self.api_key):
            raise _fault("INVALID_ARGUMENT")
        deadline = time.monotonic() + 8
        target = confirmations.prepare(
            self.base_url, self.api_format, self.api_key, self.source, self.confirmation, self.anonymous
        )
        if isinstance(target, dict):
            return target
        key = "" if self.anonymous else self.api_key
        headers = {"Accept": "application/json"}
        url = urlsplit(self.base_url)
        path = url.path.rstrip("/")
        if self.api_format == ANTHROPIC:
            headers["anthropic-version"] = "2023-06-01"
            if not path.endswith("/v1"):
                path += "/v1"
            if key:
                headers["x-api-key"] = key
        elif self.api_format == GEMINI:
            if key:
                headers["x-goog-api-key"] = key
        elif key:
            headers["Authorization"] = "Bearer " + key
        path += "/models"
        seen = set()
        models = []
        remaining = 34000
        query = ""
        limited = False
        for _ in range(8):
            data = _read(target, path + query, headers, deadline)
            if not isinstance(data, dict):
                raise _fault()
            google = self.api_format == GEMINI
            items = data.get("models" if google else "data")
            if not isinstance(items, list):
                raise _fault()
            for item in items:
                if not isinstance(item, dict):
                    continue
                name = item.get("name" if google else "id")
                if not isinstance(name, str):
                    continue
                if google:
                    methods = item.get("supportedGenerationMethods")
                    if methods is not None and "generateContent" not in methods:
                        continue
                    name = name.removeprefix("models/")
                if name in seen:
                    continue
                if (not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9./_:@+~-]{0,254}", name)
                        or self.api_key and self.api_key in name):
                    limited = True
                    continue
                remaining -= len(name) + 4
                if remaining < 0 or len(models) >= 1000:
                    return {"models": models, "limited": True}
                seen.add(name)
                models.append(name)
            if google:
                cursor = data.get("nextPageToken")
                param = "pageToken"
            else:
                cursor = data.get("last_id") if data.get("has_more") else None
                param = "after_id" if self.api_format == ANTHROPIC else "after"
            if not cursor:
                return {"models": models, "limited": limited or bool(data.get("has_more"))}
            if not isinstance(cursor, str) or len(cursor) > 2048:
                raise _fault()
            query = "?" + urlencode({param: cursor})
        return {"models": models, "limited": True}
