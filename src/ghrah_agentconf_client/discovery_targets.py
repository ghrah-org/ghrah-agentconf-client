# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""模型发现的目标校验与单次确认。等待确认时只保留请求摘要和已检查的连接地址。"""

import hashlib
import ipaddress
import json
import re
import secrets
import socket
import time
from dataclasses import dataclass
from threading import Lock
from urllib.parse import urlsplit

from ghrah_kernel.provider import ProviderFault

_PRIVATE = tuple(map(ipaddress.ip_network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7")))
_DENIED = {"168.63.129.16", "fd00:ec2::254"}
_HOST = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?")


def fault(code: str = "DISCOVERY_FAILED") -> ProviderFault:
    """将上游和地址错误收敛到固定错误码。"""
    return ProviderFault(code, "无法获取模型列表", effect="NO_EFFECT")


@dataclass(frozen=True)
class Target:
    """一次获取的固定连接集合，主机名用于 Host 和 TLS。"""

    scheme: str
    host: str
    port: int
    addresses: tuple[str, ...]
    scope: str

    @property
    def origin(self) -> str:
        """返回可用于确认的来源，省略路径。"""
        host = f"[{self.host}]" if ":" in self.host else self.host
        return f"{self.scheme}://{host}:{self.port}"


def _scope(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> str:
    if str(ip) in _DENIED or ip.is_link_local or ip.is_multicast or ip.is_unspecified:
        raise fault("DISCOVERY_BLOCKED")
    if ip.is_loopback:
        return "loopback"
    if any(ip in network for network in _PRIVATE):
        return "private"
    if ip.is_global and not ip.is_reserved and not (ip.version == 6 and ip.is_site_local):
        return "public"
    raise fault("DISCOVERY_BLOCKED")


def resolve(base_url: str) -> Target:
    """只解析一次，拒绝跨网络类型的混合结果和特殊用途地址。"""
    try:
        url = urlsplit(base_url)
        host = url.hostname
        port = url.port
        if (
            url.scheme not in ("http", "https") or not host or url.username is not None
            or port == 0 or url.netloc.endswith(":") or len(host) > 254
            or re.search(r"[?#%\\\x00-\x20\x7f]", base_url)
            or not re.fullmatch(r"[/a-zA-Z0-9._~-]*", url.path)
            or ".." in url.path.split("/") or url.path.startswith("//")
        ):
            raise ValueError
        if ":" in host:
            ipaddress.IPv6Address(host)
            if not re.fullmatch(r"\[[0-9a-fA-F:.]+\](?::[0-9]+)?", url.netloc):
                raise ValueError
        elif not all(_HOST.fullmatch(label) for label in host.removesuffix(".").split(".")):
            raise ValueError
    except ValueError:
        raise fault("DISCOVERY_ADDRESS") from None
    port = port if port is not None else (443 if url.scheme == "https" else 80)
    try:
        records = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError:
        raise fault("DISCOVERY_DNS") from None
    if not records:
        raise fault("DISCOVERY_DNS")
    addresses = set()
    for *_, addr in records:
        ip = ipaddress.ip_address(addr[0])
        addresses.add(ip.ipv4_mapped if ip.version == 6 and ip.ipv4_mapped else ip)
    scopes = {_scope(ip) for ip in addresses}
    if len(scopes) != 1:
        raise fault("DISCOVERY_BLOCKED")
    ips = tuple(str(ip) for ip in sorted(addresses, key=lambda ip: (ip.version, int(ip))))
    return Target(url.scheme, host, port, ips, scopes.pop())


class Confirmations:
    """每个服务实例各自维护限时、一次性的确认请求，不保存密钥或完整路径。"""

    def __init__(self) -> None:
        self._pending: dict[str, tuple[float, bytes, Target]] = {}
        self._lock = Lock()

    def prepare(
        self, base_url: str, api_format: str, api_key: str, source: tuple[str | None, int | None],
        confirmation: str | None, anonymous: bool,
    ) -> Target | dict:
        """绑定草稿或保存版本、密钥、协议和解析结果。匿名选择只能减去凭据。"""
        digest = hashlib.sha256(json.dumps([base_url, api_format, api_key, source]).encode()).digest()
        if confirmation not in (None, "prompt"):
            with self._lock:
                pending = self._pending.pop(confirmation, None)
            if not pending or pending[0] <= time.monotonic() or pending[1] != digest:
                raise fault("DISCOVERY_EXPIRED")
            return pending[2]
        if anonymous:
            raise fault("INVALID_ARGUMENT")
        target = resolve(base_url)
        if target.scope == "public" and (target.scheme == "https" or not api_key):
            return target
        if confirmation is None:
            raise fault("DISCOVERY_CONFIRMATION")
        token = secrets.token_urlsafe(24)
        with self._lock:
            now = time.monotonic()
            while self._pending:
                first = next(iter(self._pending))
                if len(self._pending) < 64 and self._pending[first][0] > now:
                    break
                self._pending.pop(first)
            self._pending[token] = (now + 120, digest, target)
        return {"confirmation": token, "scope": target.scope, "origin": target.origin,
                "has_key": bool(api_key)}
