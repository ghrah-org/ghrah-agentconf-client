# SPDX-License-Identifier: Apache-2.0
"""来自同一端点的两份接纳应独立失效。"""

from types import SimpleNamespace

import pytest
from ghrah_kernel.provider import ProviderFault

from ghrah_agentconf_client.checks import CHECK, READER, Connections
from ghrah_agentconf_client.model_config import ModelConfig

ADMIN = SimpleNamespace(principal="admin", scheme_id="M")
ATTACH = {"op": "attach", "source": "S", "branch": "A", "module": 1}
ENTRY = {
    "op": "admit",
    "branch": "A",
    "module": 1,
    "source": "S",
    "target": "C",
    "domain": "c",
    "generation": 1,
    "revision": 1,
}


def test_missing_database_not_created(tmp_path):
    path = tmp_path / "empty" / "test.db"
    checks = Connections(ModelConfig(path), "admin")
    checks.manage(ADMIN, ATTACH)
    with pytest.raises(ProviderFault) as err:
        checks.manage(ADMIN, ENTRY | {"owner": "none", "endpoint": "none"})
    assert err.value.code == "STORAGE_UNAVAILABLE"
    assert not path.parent.exists()


def test_business_binding_and_source_generation(tmp_path):
    model = ModelConfig(tmp_path / "test.db")
    model.invoke(
        "provider_create",
        {
            "config": {
                "name": "示例",
                "provider_type": "openai",
                "base_url": "https://example.invalid",
            }
        },
    )
    endpoint = model.invoke(
        "endpoint_create",
        {
            "config": {
                "name": "连接",
                "provider_name": "示例",
                "model_name": "test",
                "api_format": "openai.responses",
            }
        },
    ).value
    row = ENTRY | {"endpoint": endpoint["id"], "owner": endpoint["provider_id"]}
    checks = Connections(model, "admin")
    checks.manage(ADMIN, ATTACH)
    checks.manage(ADMIN, ATTACH | {"branch": "B"})
    user = SimpleNamespace(principal=READER, fractal=None)
    with pytest.raises(ProviderFault):
        checks.manage(user, row)
    with pytest.raises(ProviderFault):
        checks.open(user, "A")
    for bad in (
        row | {"source": "replacement"},
        row | {"revision": True},
        row | {"owner": "other"},
        row | {"unknown": 1},
    ):
        with pytest.raises(ProviderFault):
            checks.manage(ADMIN, bad)
    checks.manage(ADMIN, row)

    def read(branch):
        user.fractal = {
            "mode": "target",
            "source_scheme_id": "S",
            "generation": 1,
            "grant_id": "module-" + branch,
        }
        user.provider_object_id = checks.open(user, branch)["provider_object_id"]
        user.fractal = {"mode": "resolve", "contract": CHECK, "generation": 1}
        return checks.open(user, "format")

    assert read("A")["path"] == "openai.responses"
    with pytest.raises(ProviderFault):
        read("B")
    checks.manage(ADMIN, row | {"branch": "B"})
    checks.manage(ADMIN, {"op": "withdraw", "branch": "A", "generation": 1})
    with pytest.raises(ProviderFault):
        read("A")
    assert read("B")["grant_id"] == "check-B"
    with pytest.raises(ProviderFault):
        checks.manage(ADMIN, row)
    model.invoke(
        "endpoint_update",
        {"id": endpoint["id"], "expected_revision": 1, "config": {"model_name": "new"}},
    )
    with pytest.raises(ProviderFault):
        read("B")


def test_private_discovery_needs_no_provider_resolver(tmp_path, monkeypatch):
    from agentconf import AgentsConfig

    db = tmp_path / "cold" / "model.db"
    model = ModelConfig(db)
    checks = Connections(model, "admin")
    for op in ("discover", "snapshot"):
        with pytest.raises(ProviderFault):
            checks.manage(SimpleNamespace(principal="browser"), {"op": op})
        assert checks.manage(ADMIN, {"op": op}).value == {"scheme": "M", "items": []}
    assert not db.parent.exists()

    model.invoke(
        "provider_create",
        {
            "config": {
                "name": "示例",
                "provider_type": "openai",
                "api_key": "canary-secret",
                "base_url": "https://example.invalid/v1",
            }
        },
    )
    endpoint = model.invoke(
        "endpoint_create",
        {
            "config": {
                "name": "测试端点",
                "provider_name": "示例",
                "model_name": "test",
                "api_format": "openai.responses",
            }
        },
    ).value

    def forbidden(*args, **kwargs):
        pytest.fail("检查读取了非端点字段")

    for name in ("get_provider_by_id", "list_providers", "resolve_model_endpoint"):
        monkeypatch.setattr(AgentsConfig, name, forbidden)
    result = checks.manage(ADMIN, {"op": "discover"})
    item = {
        "endpoint": endpoint["id"],
        "owner": endpoint["provider_id"],
        "label": "测试端点",
        "revision": 1,
    }
    assert result.value == {"scheme": "M", "items": [item]}
    assert result.reported_effect == "NO_EFFECT"
    assert "canary-secret" not in str(result.value)
    with pytest.raises(ProviderFault):
        checks.manage(ADMIN, {"op": "discover", "fields": ["api_key"]})
    checks.manage(ADMIN, ATTACH)
    row = ENTRY | {"endpoint": item["endpoint"], "owner": item["owner"]}
    checks.manage(ADMIN, row)
    assert checks.manage(ADMIN, {"op": "snapshot"}).value == {
        "scheme": "M",
        "items": [{k: v for k, v in row.items() if k != "op"}],
    }
    checks.manage(ADMIN, {"op": "withdraw", "branch": "A", "generation": 1})
    assert checks.manage(ADMIN, {"op": "snapshot"}).value == {"scheme": "M", "items": []}


def test_discovery_bounds_and_orders_duplicate_labels():
    rows = [
        SimpleNamespace(id=f"ep-{k:02}", provider_id="origin", name="长" * 180, revision=1)
        for k in reversed(range(40))
    ]
    checks = Connections(SimpleNamespace(check_endpoints=lambda: rows), "admin")
    items = checks.manage(ADMIN, {"op": "discover"}).value["items"]
    assert len(items) == 32 and all(len(row["label"]) <= 128 for row in items)
    assert len({row["label"] for row in items}) == 32
    assert items[0]["endpoint"] == "ep-00" and items[-1]["endpoint"] == "ep-31"
