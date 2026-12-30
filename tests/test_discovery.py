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
def service(tmp_path, monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", lambda *a, **kw: [
        (None, None, None, None, ("8.8.8.8", 443))
    ])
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
        calls.append((host.host, path, headers))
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
        assert host.host == "example.invalid"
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
    "ftp://example.invalid", "https://example.invalid:0/v1", "https://user@example.invalid/",
    "https://example.invalid/?key=test", "https://example.invalid/#fragment", "https://example.invalid/../private",
    "http://example.invalid:99999", "http://example.invalid//other", "http://[fe80::1%25eth0]",
    "http://example.invalid:80\n", "http://example.invalid:/v1", "https://example.invalid/?",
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


def _addresses(monkeypatch, *ips):
    from unittest.mock import Mock

    resolver = Mock(return_value=[(None, None, None, None, (ip, 80)) for ip in ips])
    monkeypatch.setattr(socket, "getaddrinfo", resolver)
    monkeypatch.setattr(socket, "create_connection", lambda *a, **kw: pytest.fail("意外建连"))
    return resolver


def _reject(service, args, code):
    with pytest.raises(ProviderFault) as failure:
        service.invoke("provider_discover", args)
    assert failure.value.code == code
    assert SECRET not in str(failure.value)


@pytest.mark.parametrize("ip,scope", [
    ("8.8.8.8", "public"), ("10.1.2.3", "private"), ("172.16.0.1", "private"),
    ("192.168.0.1", "private"), ("fd00::2", "private"), ("127.0.0.1", "loopback"),
    ("::1", "loopback"), ("::ffff:127.0.0.1", "loopback"),
])
def test_http_requires_single_use_confirmation(service, monkeypatch, ip, scope):
    resolver = _addresses(monkeypatch, ip)
    args = dict(base_url="http://gateway.invalid:8000/team/v1", api_key=SECRET, api_format=CHAT)
    _reject(service, args, "DISCOVERY_CONFIRMATION")
    resolver.reset_mock()
    prompt = service.invoke("provider_discover", args | {"confirmation": "prompt"}).value
    assert prompt == dict(confirmation=prompt["confirmation"], origin="http://gateway.invalid:8000",
                          scope=scope, has_key=True)
    assert SECRET not in str(prompt)
    approved = args | {"confirmation": prompt["confirmation"]}
    calls = []

    def read(target, path, headers, deadline):
        calls.append((target, path))
        assert headers["Authorization"] == "Bearer " + SECRET
        if len(calls) == 1:
            return {"data": [], "has_more": True, "last_id": "page"}
        return {"data": [{"id": "gateway-model"}]}

    monkeypatch.setattr(discovery, "_read", read)
    result = service.invoke("provider_discover", approved)
    assert result.value["models"] == ["gateway-model"]
    assert [p for _, p in calls] == ["/team/v1/models", "/team/v1/models?after=page"]
    assert calls[0][0] is calls[1][0]
    assert calls[0][0].addresses == (ip.removeprefix("::ffff:"),)
    resolver.assert_called_once_with("gateway.invalid", 8000, type=socket.SOCK_STREAM)
    _reject(service, approved, "DISCOVERY_EXPIRED")
    assert len(calls) == 2


@pytest.mark.parametrize("fmt", [CHAT, "openai.responses", discovery.ANTHROPIC, discovery.GEMINI])
def test_saved_anonymous_does_not_clear_key_or_send_auth(service, monkeypatch, fmt):
    _addresses(monkeypatch, "8.8.8.8")
    row = service.invoke("provider_create", {"config": dict(
        name="代理", provider_type="custom", base_url="http://gateway.invalid/v1", api_key=SECRET,
    )}).value
    saved = dict(id=row["id"], expected_revision=row["revision"])
    args = dict(**saved, api_format=fmt, confirmation="prompt")
    prompt = service.invoke("provider_discover", args).value
    assert prompt["origin"] == "http://gateway.invalid:80"

    def read(target, path, headers, deadline):
        assert set(headers) <= {"Accept", "anthropic-version"}
        return {"models": [], "data": []}

    monkeypatch.setattr(discovery, "_read", read)
    service.invoke("provider_discover", dict(args, confirmation=prompt["confirmation"], anonymous=True))
    assert service.invoke("provider_get", {"id": row["id"]}).value == row
    token = service.invoke("provider_discover", args).value["confirmation"]
    with pytest.raises(ProviderFault, match="请检查"):
        service.invoke("provider_update", dict(saved, config={"base_url": "http://other.invalid"}))
    service.invoke("provider_update", dict(saved, config={"api_key": None}))
    _reject(service, dict(args, confirmation=token), "REVISION_CONFLICT")
    _reject(service, dict(args, confirmation=token, expected_revision=2), "DISCOVERY_EXPIRED")


@pytest.mark.parametrize("change", [
    {"base_url": "http://other.invalid/v1"}, {"base_url": "http://gateway.invalid:81/v1"},
    {"base_url": "http://gateway.invalid/private/v1"}, {"api_key": "new"},
    {"api_format": discovery.ANTHROPIC},
])
def test_confirmation_is_bound_to_request(service, monkeypatch, change):
    _addresses(monkeypatch, "8.8.8.8")
    args = dict(base_url="http://gateway.invalid/v1", api_format=CHAT, api_key=SECRET,
                confirmation="prompt")
    token = service.invoke("provider_discover", args).value["confirmation"]
    _reject(service, dict(args, confirmation=token) | change, "DISCOVERY_EXPIRED")
    _reject(service, dict(args, confirmation=token), "DISCOVERY_EXPIRED")


def test_expiry_and_invalid_confirmation(service, monkeypatch):
    from ghrah_agentconf_client import discovery_targets

    _addresses(monkeypatch, "10.0.0.1")
    args = dict(base_url="https://gateway.invalid/v1", api_format=CHAT, confirmation="prompt")
    for change in [{"confirmation": True}, {"anonymous": 1}, {"anonymous": True}]:
        _reject(service, args | change, "INVALID_ARGUMENT")
    prompt = service.invoke("provider_discover", args).value
    assert prompt["scope"] == "private" and not prompt["has_key"]
    now = discovery_targets.time.monotonic()
    monkeypatch.setattr(discovery_targets.time, "monotonic", lambda: now + 121)
    _reject(service, dict(args, confirmation=prompt["confirmation"]), "DISCOVERY_EXPIRED")


@pytest.mark.parametrize("ips", [
    ("169.254.169.254",), ("::ffff:169.254.169.254",), ("168.63.129.16",), ("fd00:ec2::254",),
    ("100.100.100.200",), ("0.0.0.0",), ("::",), ("fe80::1",), ("ff02::1",), ("224.0.0.1",),
    ("8.8.8.8", "10.0.0.1"), ("::1", "fd00::2"), ("10.0.0.1", "169.254.0.1"),
])
def test_special_or_mixed_networks_never_connect(service, monkeypatch, ips):
    _addresses(monkeypatch, *ips)
    _reject(service, dict(base_url="http://gateway.invalid", api_format=CHAT, confirmation="prompt"),
            "DISCOVERY_BLOCKED")


@pytest.mark.parametrize("url,ip,port,host", [
    ("http://gateway.invalid/team/v1", "8.8.8.8", 80, "gateway.invalid"),
    ("http://192.168.1.5:8000/team/v1", "192.168.1.5", 8000, "192.168.1.5:8000"),
    ("http://[fd00::1]:11434/team/v1", "fd00::1", 11434, "[fd00::1]:11434"),
    ("https://gateway.invalid:8443/team/v1", "10.0.0.1", 8443, "gateway.invalid:8443"),
])
def test_host_port_and_tls(service, monkeypatch, url, ip, port, host):
    from io import BytesIO
    from unittest.mock import MagicMock

    _addresses(monkeypatch, ip)
    raw, tls, context = MagicMock(), MagicMock(), MagicMock()
    context.wrap_socket.return_value = tls
    factory = MagicMock(return_value=context)
    monkeypatch.setattr(discovery.ssl, "create_default_context", factory)
    connect = MagicMock(return_value=raw)
    monkeypatch.setattr(socket, "create_connection", connect)
    wire = tls if url.startswith("https:") else raw
    wire.makefile.return_value = BytesIO(b'HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{"data":[]}')
    args = dict(base_url=url, api_format=CHAT, confirmation="prompt")
    result = service.invoke("provider_discover", args).value
    if "confirmation" in result:
        connect.assert_not_called()
        result = service.invoke("provider_discover", dict(args, confirmation=result["confirmation"])).value
    assert result == {"models": [], "limited": False}
    assert connect.call_args.args[0] == (ip, port)
    if wire is tls:
        context.wrap_socket.assert_called_once_with(raw, server_hostname="gateway.invalid")
    else:
        factory.assert_not_called()
    sent = wire.sendall.call_args.args[0]
    assert sent.startswith(b"GET /team/v1/models HTTP/1.1\r\n")
    assert f"Host: {host}\r\n".encode() in sent
    assert b"Authorization:" not in sent


def test_dns_timeout_and_certificate_errors(service, monkeypatch):
    from unittest.mock import MagicMock

    args = dict(base_url="https://gateway.invalid:8443/v1", api_format=CHAT, api_key=SECRET)
    resolver = _addresses(monkeypatch, "8.8.8.8")
    resolver.side_effect = socket.gaierror(SECRET)
    _reject(service, args, "DISCOVERY_DNS")
    resolver.side_effect = None
    connect = MagicMock(side_effect=TimeoutError(SECRET))
    monkeypatch.setattr(socket, "create_connection", connect)
    _reject(service, args, "DISCOVERY_TIMEOUT")
    connect.side_effect = None
    context = MagicMock()
    context.wrap_socket.side_effect = discovery.ssl.SSLCertVerificationError(SECRET)
    monkeypatch.setattr(discovery.ssl, "create_default_context", lambda: context)
    _reject(service, args, "DISCOVERY_CERTIFICATE")
    assert connect.call_count == 2
    connect.return_value.sendall.assert_not_called()


def test_http_wire_does_not_follow_redirect_or_reuse_confirmation(service, monkeypatch):
    from io import BytesIO
    from unittest.mock import MagicMock

    _addresses(monkeypatch, "8.8.8.8")
    args = dict(base_url="http://gateway.invalid:8080/v1", api_format=CHAT, api_key=SECRET)
    prompt = service.invoke("provider_discover", dict(args, confirmation="prompt")).value
    raw = MagicMock()
    raw.makefile.return_value = BytesIO(
        b"HTTP/1.1 302 Found\r\nLocation: http://other.invalid/\r\nConnection: close\r\n\r\n"
    )
    connect = MagicMock(return_value=raw)
    monkeypatch.setattr(socket, "create_connection", connect)
    approved = dict(args, confirmation=prompt["confirmation"])
    _reject(service, approved, "DISCOVERY_FAILED")
    _reject(service, approved, "DISCOVERY_EXPIRED")
    assert connect.call_count == 1
    assert connect.call_args.args[0] == ("8.8.8.8", 8080)
    sent = raw.sendall.call_args.args[0]
    assert b"Host: gateway.invalid:8080\r\n" in sent
    assert f"Authorization: Bearer {SECRET}\r\n".encode() in sent
