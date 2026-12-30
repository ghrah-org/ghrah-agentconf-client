# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""在临时库内驱动正式设置服务，仅替换厂商网络响应。"""

import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from ghrah_agentconf_client.model_config import BROWSER_ACTIONS, ModelConfig
from ghrah_kernel.provider import ProviderFault


def _addresses(host, port, **kwargs):
    ip = {"local.invalid": "127.0.0.1", "corp.invalid": "10.1.2.3"}.get(host, "8.8.8.8")
    return [(None, None, None, None, (ip, port))]


def _models(target, path, headers, deadline):
    if target.host in ("local.invalid", "corp.invalid"):
        assert "Authorization" not in headers
        return {"data": [{"id": "internal-model"}]}
    if target.host == "gateway.invalid":
        assert target.port == 8000 and path == "/team/v1/models"
        if "Authorization" not in headers:
            return {"data": [{"id": "anonymous-model"}]}
        assert headers["Authorization"] == "Bearer example-fake-key"
        return {"data": [{"id": "authenticated-model"}]}
    assert target.host == "api.deepseek.com" and path == "/models"
    assert headers["Authorization"] == "Bearer example-fake-key"
    return {"data": [{"id": "deepseek-chat"}, {"id": "demo-new"}]}


with (
    TemporaryDirectory() as home,
    patch("ghrah_agentconf_client.discovery._read", _models),
    patch("socket.getaddrinfo", _addresses),
):
    service = ModelConfig(Path(home) / "test.db")
    for line in sys.stdin:
        action, body = json.loads(line)
        assert action in BROWSER_ACTIONS
        try:
            result = service.invoke(action, body, initialize=True).value
            if action == "status":
                result["browser_actions"] = BROWSER_ACTIONS
                result["discovery_confirmation"] = True
            response = json.dumps({"result": result})
            assert "example-fake-key" not in response
        except ProviderFault as failure:
            response = json.dumps({"error": failure.code})
        print(response, flush=True)
