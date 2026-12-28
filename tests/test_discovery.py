# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0
"""只用临时库和虚构的模型目录验证发现动作。"""

import socket

import pytest
from ghrah_agentconf_client import discovery
from ghrah_agentconf_client.model_config import ModelConfig
from ghrah_kernel.provider import ProviderFault

SECRET = "sample-only-key"
CHAT = "openai.chat_completions"


@pytest.fixture
def service(tmp_path):
    model = ModelConfig(tmp_path / "test.db")
    model.invoke("status", {}, initialize=True)
    return model


def test_only_stored_destination_can_use_stored_key(service, monkeypatch):
    saved = service.invoke("provider_create", {"config": {
        "name": "模型", "provider_type": "openai",
        "base_url": "https://example.invalid/private/v1", "api_key": SECRET,
    }}).value
    args = dict(id=saved["id"], expected_revision=1, api_format="openai.responses")
    calls = []

    def read(host, path, headers, deadline):
        calls.append((host, path, headers))
        assert service.invoke("status", {}).value["schema_version"]
        return {"data": [{"id": "one", "description": SECRET}, {"id": "one"},
                         {"id": SECRET}, {"id": "invalid\nname"}]}

    monkeypatch.setattr(discovery, "_read", read)
    for extra, code in [
        (dict(base_url="https://another.invalid"), "INVALID_ARGUMENT"),
        (dict(expected_revision=2), "REVISION_CONFLICT"),
        (dict(api_format="custom"), "INVALID_ARGUMENT"),
        (dict(api_key="first\nsecond"), "INVALID_ARGUMENT"),
    ]:
        with pytest.raises(ProviderFault) as failure:
            service.invoke("provider_discover", args | extra)
        assert failure.value.code == code
    assert not calls
    result = service.invoke("provider_discover", args)
    assert result.value == {"models": ["one"], "limited": True}
    assert result.reported_effect == "NO_EFFECT"
    assert calls[0][:2] == ("example.invalid", "/private/v1/models")
    assert calls[0][2]["Authorization"] == "Bearer " + SECRET
    service.invoke("provider_discover", args | {"api_key": ""})
    assert "Authorization" not in calls[-1][2]
    assert service.invoke("provider_get", {"id": saved["id"]}).value == saved
    profiles = service.invoke("capability_list", {"hints": True, "query": "deepseek/deepseek-chat"})
    assert profiles.value["items"][0]["capabilities"]["max_context_length"] > 0


@pytest.mark.parametrize("fmt,path,auth", [
    (CHAT, "/v1/models", "Authorization"),
    ("anthropic.messages", "/v1/models", "x-api-key"),
    ("google.generate_content", "/v1beta/models", "x-goog-api-key"),
])
def test_protocols_and_pagination(service, monkeypatch, fmt, path, auth):
    google = fmt == "google.generate_content"
    calls = []

    def read(host, target, headers, deadline):
        assert host == "example.invalid"
        assert SECRET in headers[auth]
        calls.append(target)
        if len(calls) == 1:
            if google:
                return {"models": [{"name": "models/one"}, {"name": "models/embed",
                        "supportedGenerationMethods": ["embedContent"]}], "nextPageToken": "a&b"}
            return {"data": [{"id": "one"}], "has_more": True, "last_id": "a&b"}
        return {"models": [{"name": "models/two"}]} if google else {"data": [{"id": "two"}]}

    monkeypatch.setattr(discovery, "_read", read)
    base = "https://example.invalid" + ("/v1beta/" if google else "/v1/" if fmt == CHAT else "")
    result = service.invoke("provider_discover", dict(api_format=fmt, base_url=base, api_key=SECRET))
    assert result.value == {"models": ["one", "two"], "limited": False}
    param = "pageToken" if google else "after" if fmt == CHAT else "after_id"
    assert calls == [path, f"{path}?{param}=a%26b"]
    assert service.invoke("provider_list", {}).value["items"] == []


@pytest.mark.parametrize("base", [
    "http://example.invalid", "https://example.invalid:123/v1", "https://user@example.invalid/",
    "https://example.invalid/?key=test", "https://example.invalid/#fragment", "https://local.invalid",
])
def test_unavailable_destination(service, monkeypatch, base):
    monkeypatch.setattr(socket, "getaddrinfo", lambda *a, **kw: [(None, None, None, None, ("127.0.0.1", 443))])
    monkeypatch.setattr(socket, "create_connection", lambda *a, **kw: pytest.fail("unexpected connection"))
    with pytest.raises(ProviderFault) as failure:
        service.invoke("provider_discover", dict(base_url=base, api_format=CHAT, api_key=SECRET))
    assert failure.value.code == "DISCOVERY_ADDRESS"
    assert SECRET not in str(failure.value)


def test_error_and_limit(service, monkeypatch):
    args = dict(base_url="https://example.invalid", api_format=CHAT, api_key=SECRET)

    def fail(*args):
        raise OSError(SECRET)

    monkeypatch.setattr(discovery, "_read", fail)
    with pytest.raises(ProviderFault) as failure:
        service.invoke("provider_discover", args)
    assert SECRET not in str(failure.value)
    monkeypatch.setattr(discovery, "_read", lambda *a: {"data": [{"id": str(i)} for i in range(1500)]})
    result = service.invoke("provider_discover", args)
    assert result.value["limited"]
    assert len(result.value["models"]) == 1000


@pytest.mark.parametrize("status,code", [
    (200, None), (302, "DISCOVERY_FAILED"), (403, "DISCOVERY_AUTH"), (500, "DISCOVERY_FAILED"),
])
def test_transport_only_gets_the_checked_host(monkeypatch, status, code):
    from io import BytesIO
    from unittest.mock import MagicMock

    raw = MagicMock()
    tls = MagicMock()
    context = MagicMock()
    context.wrap_socket.return_value = tls
    tls.makefile.return_value = BytesIO(
        f"HTTP/1.1 {status} Reply\r\nLocation: https://other.invalid/\r\nConnection: close\r\n\r\n".encode()
        + b'{"data":[{"id":"sample"}]}'
    )
    connect = MagicMock(return_value=raw)
    monkeypatch.setattr(socket, "create_connection", connect)
    monkeypatch.setattr(socket, "getaddrinfo", lambda *a, **k: [(None, None, None, None, ("8.8.8.8", 443))])
    monkeypatch.setattr(discovery.ssl, "create_default_context", lambda: context)
    request = discovery.Discovery("https://example.invalid/v1", SECRET, CHAT)
    if code:
        with pytest.raises(ProviderFault) as failure:
            request.fetch()
        assert failure.value.code == code
    else:
        assert request.fetch() == {"models": ["sample"], "limited": False}
    assert connect.call_count == 1
    assert connect.call_args.args[0] == ("8.8.8.8", 443)
    context.wrap_socket.assert_called_once_with(raw, server_hostname="example.invalid")
    sent = tls.sendall.call_args.args[0]
    assert sent.startswith(b"GET /v1/models HTTP/1.1\r\n")
    assert b"Host: example.invalid\r\n" in sent
