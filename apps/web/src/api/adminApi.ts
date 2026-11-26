import { getApiBaseUrl } from "./roomsApi";

/** Mirrors the Worker's AdminFlags (apps/worker/src/adminFlags.ts). */
export interface AdminFlags {
  enabled: boolean;
  allowNewRooms: boolean;
  allowRelay: boolean;
  message: string;
}

export interface AdminProvider {
  id: "metered" | "xirsys" | "openrelay";
  configured: boolean;
  usedBytes: number;
  capBytes: number;
}

export interface AdminConfig {
  flags: AdminFlags;
  turn: { providers: AdminProvider[] };
  serverTime: number;
}

export type AdminErrorKind = "unauthorized" | "rate_limited" | "not_configured" | "network";

export class AdminError extends Error {
  constructor(public kind: AdminErrorKind) {
    super(kind);
  }
}

async function call<T>(password: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${getApiBaseUrl()}${path}`, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${password}`, "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new AdminError("network");
  }
  if (res.status === 401) throw new AdminError("unauthorized");
  if (res.status === 429) throw new AdminError("rate_limited");
  if (res.status === 503) throw new AdminError("not_configured");
  if (!res.ok) throw new AdminError("network");
  return (await res.json()) as T;
}

export const fetchAdminConfig = (password: string) => call<AdminConfig>(password, "/api/admin/config");

export const updateAdminFlags = (password: string, patch: Partial<AdminFlags>) =>
  call<AdminConfig>(password, "/api/admin/config", { method: "POST", body: patch });

export const resetRelayUsage = (password: string, provider: AdminProvider["id"]) =>
  call<AdminConfig>(password, "/api/admin/usage-reset", { method: "POST", body: { provider } });
