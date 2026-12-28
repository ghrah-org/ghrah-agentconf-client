# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""按用户指令读取兼容接口的模型标识，不向浏览器转交上游响应。"""

import http.client
import ipaddress
import json
import re
import socket
import ssl
import time
from dataclasses import dataclass
from urllib.parse import urlencode, urlsplit

from ghrah_kernel.provider import ProviderFault

OPENAI = ("openai.chat_completions", "openai.responses")
ANTHROPIC = "anthropic.messages"
GEMINI = "google.generate_content"
MAX_RESPONSE = 4 * 1024 * 1024


def _fault(code: str = "DISCOVERY_FAILED") -> ProviderFault:
    return ProviderFault(code, "无法获取模型列表", effect="NO_EFFECT")


def _remaining(deadline: float) -> float:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError
    return remaining


def _read(host: str, path: str, headers: dict[str, str], deadline: float) -> dict:
    # 只连接已检查的公网地址，TLS 仍使用原主机名校验证书。不使用代理或跟随重定向。
    addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    targets = [ipaddress.ip_address(addr[4][0]) for addr in addresses]
    if not targets or any(not ip.is_global or ip.is_multicast for ip in targets):
        raise _fault("DISCOVERY_ADDRESS")
    context = ssl.create_default_context()
    conn = http.client.HTTPSConnection(host, context=context, timeout=_remaining(deadline))
    try:
        for ip in sorted(targets, key=lambda addr: addr.version):
            try:
                sock = socket.create_connection((str(ip), 443), _remaining(deadline))
                break
            except OSError:
                continue
        else:
            raise _fault()
        with sock:
            sock.settimeout(_remaining(deadline))
            conn.sock = context.wrap_socket(sock, server_hostname=host)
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

    def fetch(self) -> dict:
        """限定访问范围、分页与返回大小，只交付模型标识。"""
        try:
            return self._fetch()
        except (OSError, ValueError, TypeError, http.client.HTTPException, RecursionError):
            raise _fault() from None

    def _fetch(self) -> dict:
        url = urlsplit(self.base_url)
        if (
            url.scheme != "https" or not url.hostname or url.username is not None
            or url.port not in (None, 443) or url.query or url.fragment
            or not re.fullmatch(r"[a-zA-Z0-9.-]+", url.hostname)
            or not re.fullmatch(r"[/a-zA-Z0-9._~-]*", url.path)
            or ".." in url.path.split("/")
        ):
            raise _fault("DISCOVERY_ADDRESS")
        if self.api_format not in (*OPENAI, ANTHROPIC, GEMINI):
            raise _fault("INVALID_ARGUMENT")
        if self.api_key and not re.fullmatch(r"[!-~]+", self.api_key):
            raise _fault("INVALID_ARGUMENT")
        headers = {"Accept": "application/json"}
        path = url.path.rstrip("/")
        if self.api_format == ANTHROPIC:
            headers["anthropic-version"] = "2023-06-01"
            if not path.endswith("/v1"):
                path += "/v1"
            if self.api_key:
                headers["x-api-key"] = self.api_key
        elif self.api_format == GEMINI:
            if self.api_key:
                headers["x-goog-api-key"] = self.api_key
        elif self.api_key:
            headers["Authorization"] = "Bearer " + self.api_key
        path += "/models"
        deadline = time.monotonic() + 8
        seen = set()
        models = []
        remaining = 34000
        query = ""
        limited = False
        for _ in range(8):
            data = _read(url.hostname, path + query, headers, deadline)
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
