# SPDX-License-Identifier: Apache-2.0
"""由连接模块核验端点归属，只向获准的本地检查提供格式类别。"""

from dataclasses import asdict, dataclass
from typing import NoReturn

from ghrah_kernel.context import ProviderContext
from ghrah_kernel.integration.grants import GrantLifetime, issue_grant
from ghrah_kernel.integration.identity import Subject
from ghrah_kernel.provider import ProviderFault, ProviderResult

from .model_config import ModelConfig

CONTRACT = "ghrah.connections/v1"
CHECK = "ghrah.format-check/v1"
SCHEME = {"name": "connections", "contract": CONTRACT, "actions": ["check_admin"]}
READER = Subject("ghrah", "system-settings", "service").ref


def deny() -> NoReturn:
    """拒绝旧代、身份替换和从命名根直达模块。"""
    raise ProviderFault("ACCESS_DENIED", "检查未接纳或端点已变化", effect="NO_EFFECT")


@dataclass(frozen=True, slots=True)
class Admission:
    """固定直接来源以及业务对象的归属和修订。"""

    source: str
    branch: str
    module: int
    endpoint: str
    owner: str
    revision: int
    target: str
    domain: str
    generation: int


class Connections:
    """每份来路独立接纳检查，管理操作只开放给引导方。"""

    def __init__(self, model: ModelConfig, administrator: str):
        self.model = model
        self.admin = administrator
        self.modules: dict[str, tuple[str, int]] = {}
        self.active: dict[str, Admission] = {}
        self.generations: dict[str, int] = {}

    def _discover(self) -> list[dict]:
        """按稳定编号投影管理器可以接纳的至多 32 项。"""
        rows = sorted(self.model.check_endpoints(), key=lambda item: item.id)
        labels: set[str] = set()
        items = []
        for row in rows:
            if len(items) == 32:
                break
            if not all(
                value and value.isprintable() and len(value) <= 128
                for value in (row.id, row.provider_id)
            ):
                continue
            if not 0 < row.revision <= 2**53 - 1:
                continue
            name = " ".join(row.name.split())
            if not name.isprintable() or not name:
                name = "模型连接"
            label = name
            if len(name) > 128 or name in labels:
                label = f"{name[:114]}… · {row.id[-8:]}"
            suffix = 2
            while label in labels:
                label = f"{name[:114]} · {suffix}"
                suffix += 1
            labels.add(label)
            items.append(
                {
                    "endpoint": row.id,
                    "owner": row.provider_id,
                    "revision": row.revision,
                    "label": label,
                }
            )
        return items

    def manage(self, context: ProviderContext, args: dict) -> ProviderResult:
        """从管理引用固定真实 Scheme、端点和版本，按代撤回。"""
        if context.principal != self.admin or not isinstance(args, dict):
            deny()
        if args == {"op": "identity"}:
            return ProviderResult({"scheme": context.scheme_id}, "NO_EFFECT")
        if args == {"op": "discover"}:
            return ProviderResult(
                {"scheme": context.scheme_id, "items": self._discover()}, "NO_EFFECT"
            )
        if args == {"op": "snapshot"}:
            return ProviderResult(
                {
                    "scheme": context.scheme_id,
                    "items": [asdict(item) for item in self.active.values()],
                },
                "NO_EFFECT",
            )
        branch = args.get("branch")
        if not isinstance(branch, str) or not branch.isalnum() or len(branch) > 32:
            deny()
        if args.get("op") == "attach":
            source, module = args.get("source"), args.get("module")
            if (
                not isinstance(source, str)
                or not source
                or (len(self.modules) >= 32 and branch not in self.modules)
                or type(module) is not int
                or module <= self.modules.get(branch, ("", 0))[1]
                or branch in self.active
            ):
                deny()
            self.modules[branch] = (source, module)
            return ProviderResult({"attached": True}, "EFFECT_OCCURRED")
        if args.get("op") == "admit":
            try:
                row = Admission(**{k: v for k, v in args.items() if k != "op"})
            except TypeError:
                deny()
            if (
                type(row.generation) is not int
                or type(row.module) is not int
                or type(row.revision) is not int
                or not all(
                    isinstance(value, str) and value.strip()
                    for value in (row.target, row.domain, row.endpoint, row.owner)
                )
                or self.modules.get(branch) != (row.source, row.module)
                or row.generation <= self.generations.get(branch, 0)
                or branch in self.active
            ):
                deny()
            self._format(row)
            self.generations[branch] = row.generation
            self.active[branch] = row
        elif args.get("op") == "withdraw":
            row = self.active.get(branch)
            if (
                not row
                or type(args.get("generation")) is not int
                or row.generation != args.get("generation")
            ):
                deny()
            del self.active[branch]
        else:
            deny()
        return ProviderResult(
            {
                "scheme_id": context.scheme_id,
                "grant_id": "check-" + branch,
                "revision": row.generation,
            },
            "EFFECT_OCCURRED",
        )

    def _format(self, row: Admission) -> str:
        (endpoint,) = self.model.check_endpoints(row.endpoint)
        if (endpoint.id, endpoint.provider_id, endpoint.revision) != (
            row.endpoint,
            row.owner,
            row.revision,
        ):
            deny()
        value = endpoint.api_format
        return (
            value
            if value in {"openai.chat_completions", "openai.responses", "anthropic.messages"}
            else "other"
        )

    def open(self, context: ProviderContext, path: str) -> dict:
        """仅由受信父对象决定来路，绝不从浏览器取端点编号。"""
        details = context.fractal
        if not details or context.principal != READER:
            deny()
        if details.get("mode") == "target":
            module = self.modules.get(path)
            if not module or details != {
                "mode": "target",
                "source_scheme_id": module[0],
                "generation": module[1],
                "grant_id": "module-" + path,
            }:
                deny()
            return {
                "result": "opened",
                "provider_object_id": f"{path}:{module[1]}",
                "actions": [],
                "derive": True,
                "grant": issue_grant(READER, "connections-" + path, (), GrantLifetime("instance")),
            }
        branch = context.provider_object_id.split(":", 1)[0]
        row = self.active.get(branch)
        if (
            not row
            or context.provider_object_id != f"{branch}:{row.module}"
            or path != "format"
            or details != {"mode": "resolve", "generation": row.generation, "contract": CHECK}
        ):
            deny()
        return {
            "result": "admitted",
            "scheme_id": row.target,
            "domain_id": row.domain,
            "generation": row.generation,
            "grant_id": "check-" + row.branch,
            "path": self._format(row),
        }
