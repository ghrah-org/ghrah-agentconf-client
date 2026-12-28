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


def _models(host, path, headers, deadline):
    assert host == "api.deepseek.com" and path == "/models"
    assert headers["Authorization"] == "Bearer example-fake-key"
    return {"data": [{"id": "deepseek-chat"}, {"id": "demo-new"}]}


with TemporaryDirectory() as home, patch("ghrah_agentconf_client.discovery._read", _models):
    service = ModelConfig(Path(home) / "test.db")
    for line in sys.stdin:
        action, body = json.loads(line)
        assert action in BROWSER_ACTIONS
        try:
            result = service.invoke(action, body, initialize=True).value
            if action == "status":
                result["browser_actions"] = BROWSER_ACTIONS
            response = json.dumps({"result": result})
            assert "example-fake-key" not in response
        except ProviderFault as failure:
            response = json.dumps({"error": failure.code})
        print(response, flush=True)
