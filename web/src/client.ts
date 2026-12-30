import type { ObserverHost, ObserverJson } from "@ghrah/observer-web/host";

export type JsonObject = { readonly [key: string]: ObserverJson };

export interface Provider {
  id: string;
  revision: number;
  name: string;
  name_truncated?: true;
  provider_type: string;
  provider_type_truncated?: true;
  base_url: string;
  api_key_configured: boolean;
  connection_options?: JsonObject | null;
}

export interface Endpoint {
  id: string;
  revision: number;
  name: string;
  name_truncated?: true;
  provider_id: string;
  provider_name: string;
  model_name: string;
  model_type: string;
  api_format: string;
  capabilities_key: string | null;
}

export interface Profile {
  model_key: string;
  display_name: string;
  model_type: string;
  origin: string;
  capabilities?: JsonObject;
}

export interface Resolved {
  provider_name: string;
  base_url: string;
  api_key_configured: boolean;
  model_name: string;
  api_format: string;
  capabilities: JsonObject;
  capability_sources: Record<string, string>;
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export function configApi(host: ObserverHost) {
  async function call<T>(action: string, body: JsonObject, signal: AbortSignal): Promise<T> {
    return await host.request("/api/agentconf/" + action, "POST", { body, signal }) as T;
  }

  async function all<T>(action: string, body: JsonObject, signal: AbortSignal): Promise<T[]> {
    const rows = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const result: Page<T> = await call(action, { ...body, cursor }, signal);
      rows.push(...result.items);
      cursor = result.next_cursor;
      if (cursor !== null) {
        if (seen.has(cursor)) throw new Error("分页游标重复");
        seen.add(cursor);
      }
    } while (cursor !== null);
    return rows;
  }

  return { call, all };
}

export function errorCode(failure: unknown) {
  return failure instanceof Error && "code" in failure ? failure.code : undefined;
}

export function explain(failure: unknown) {
  switch (errorCode(failure)) {
    case "DISCOVERY_AUTH": return "供应商拒绝了请求，请核对服务入口、密钥和账号权限。";
    case "DISCOVERY_ADDRESS": return "请核对 HTTP 或 HTTPS 地址、端口和路径。旧版服务仅支持公网 HTTPS 默认端口。";
    case "DISCOVERY_BLOCKED": return "地址包含特殊用途 IP 或同时指向不同网络，已停止访问。";
    case "DISCOVERY_TIMEOUT": return "获取模型列表超时，请检查服务和网络连接。";
    case "DISCOVERY_DNS": return "无法解析服务地址，请检查域名和网络连接。";
    case "DISCOVERY_CERTIFICATE": return "无法验证服务证书，请检查域名及服务所在环境的受信任证书。";
    case "DISCOVERY_CONFIRMATION": return "该地址需要本次访问确认，请更新设置页或手动添加模型。";
    case "DISCOVERY_EXPIRED": return "确认已失效，请重新获取模型列表。";
    case "DISCOVERY_FAILED": return "无法读取模型列表。请检查网络与接口格式，或手动添加模型。";
    case "MIGRATION_REQUIRED": return "这个库需要先用 agentconf migrate prepare/apply 迁移，之后才能编辑。";
    case "REVISION_CONFLICT": return "记录已经变化。请重新读取当前配置后再试。";
    case "RESOURCE_IN_USE": return "这条记录仍被引用。";
    case "CONFLICT": return "已经有同名记录，或关联配置无效。";
    case "NOT_FOUND": return "这条配置已不存在。请刷新列表。";
    case "INVALID_ARGUMENT": return "请检查名称、地址、认证和连接选项。";
    case "ACCESS_DENIED": return "当前入口没有此操作的许可。";
    case "STORAGE_UNAVAILABLE": return "Agentconf 配置库暂时不可用。";
    case "ROUTE_UNAVAILABLE": return "此操作入口暂不可用，或发行版尚未开放该动作。";
    default: return "操作未确认。请刷新后核对配置。";
  }
}
