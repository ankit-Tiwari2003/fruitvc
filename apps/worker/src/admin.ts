import type { TurnProviderId } from "../../../packages/shared/src/protocol";
import { DEFAULT_ADMIN_FLAGS, type AdminFlags } from "./adminFlags";
import { configuredProviders, type TurnEnv } from "./turn";
import { getProviderUsageBytes, providerCapBytes, resetProviderUsage } from "./usage";
import { jsonResponse } from "./utils";

export interface AdminEnv extends TurnEnv {
  RATE_LIMIT: KVNamespace;
  /** The admin page password. A Worker secret — if it isn't set, the admin API is switched off. */
  ADMIN_PASSWORD?: string;
}

const FLAGS_KEY = "admin:flags";
const CACHE_MS = 5_000; // every request reads the flags; don't hit KV each time
const MAX_FAILED_LOGINS_PER_MINUTE = 10;

let cache: { flags: AdminFlags; at: number } | null = null;

function sanitize(input: unknown): Partial<AdminFlags> {
  const o = (input ?? {}) as Record<string, unknown>;
  const out: Partial<AdminFlags> = {};
  for (const key of ["enabled", "allowNewRooms", "allowRelay"] as const) {
    if (typeof o[key] === "boolean") out[key] = o[key] as boolean;
  }
  if (typeof o.message === "string") out.message = o.message.slice(0, 200);
  return out;
}

/** Current switches. Fails OPEN (everything allowed) if KV is unreachable, so an outage can't lock everyone out. */
export async function getFlags(kv: KVNamespace | undefined, opts: { fresh?: boolean } = {}): Promise<AdminFlags> {
  if (!kv) return { ...DEFAULT_ADMIN_FLAGS };
  const now = Date.now();
  if (!opts.fresh && cache && now - cache.at < CACHE_MS) return cache.flags;
  let flags: AdminFlags = { ...DEFAULT_ADMIN_FLAGS };
  try {
    const raw = await kv.get(FLAGS_KEY);
    if (raw) flags = { ...DEFAULT_ADMIN_FLAGS, ...sanitize(JSON.parse(raw)) };
  } catch {
    // unreadable or malformed: keep defaults
  }
  cache = { flags, at: now };
  return flags;
}

async function saveFlags(kv: KVNamespace, patch: unknown): Promise<AdminFlags> {
  const next = { ...(await getFlags(kv, { fresh: true })), ...sanitize(patch) };
  await kv.put(FLAGS_KEY, JSON.stringify(next));
  cache = { flags: next, at: Date.now() };
  return next;
}

/** Constant-time comparison: hash both sides to equal length first so neither the content nor the length leaks. */
async function passwordMatches(supplied: string, expected: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(supplied)),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

const PROVIDERS: TurnProviderId[] = ["metered", "xirsys", "openrelay"];

async function buildConfig(env: AdminEnv) {
  const flags = await getFlags(env.RATE_LIMIT, { fresh: true });
  const configured = configuredProviders(env);
  const providers = await Promise.all(
    PROVIDERS.map(async (id) => ({
      id,
      configured: configured.includes(id),
      usedBytes: await getProviderUsageBytes(env.RATE_LIMIT, id),
      capBytes: providerCapBytes(id, env),
    }))
  );
  return { flags, turn: { providers }, serverTime: Date.now() };
}

/**
 * /api/admin/*  — all of it behind the password (sent as "Authorization: Bearer <password>").
 *   GET  /api/admin/config        current switches + relay usage
 *   POST /api/admin/config        change switches (any subset)
 *   POST /api/admin/usage-reset   { provider } — zero this month's relay counter
 */
export async function handleAdminRequest(request: Request, env: AdminEnv, ip: string, path: string): Promise<Response> {
  // Fail closed: with no password configured, the admin API doesn't exist.
  if (!env.ADMIN_PASSWORD) return jsonResponse({ error: "admin_not_configured" }, { status: 503 });

  // Brute-force guard: only failed attempts count.
  const failKey = `adminfail:${ip}:${Math.floor(Date.now() / 60_000)}`;
  const fails = Number((await env.RATE_LIMIT.get(failKey)) ?? "0");
  if (fails >= MAX_FAILED_LOGINS_PER_MINUTE) return jsonResponse({ error: "rate_limited" }, { status: 429 });

  const auth = request.headers.get("Authorization") ?? "";
  const supplied = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!(await passwordMatches(supplied, env.ADMIN_PASSWORD))) {
    await env.RATE_LIMIT.put(failKey, String(fails + 1), { expirationTtl: 120 });
    return jsonResponse({ error: "unauthorized" }, { status: 401 });
  }

  if (path === "/api/admin/config" && request.method === "GET") {
    return jsonResponse(await buildConfig(env));
  }

  if (path === "/api/admin/config" && request.method === "POST") {
    const body = await request.json().catch(() => null);
    await saveFlags(env.RATE_LIMIT, body);
    return jsonResponse(await buildConfig(env));
  }

  if (path === "/api/admin/usage-reset" && request.method === "POST") {
    const body = (await request.json().catch(() => null)) as { provider?: string } | null;
    const provider = PROVIDERS.find((p) => p === body?.provider);
    if (!provider) return jsonResponse({ error: "unknown_provider" }, { status: 400 });
    await resetProviderUsage(env.RATE_LIMIT, provider);
    return jsonResponse(await buildConfig(env));
  }

  return jsonResponse({ error: "not_found" }, { status: 404 });
}
