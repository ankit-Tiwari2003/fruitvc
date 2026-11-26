import { useCallback, useEffect, useState } from "react";
import {
  AdminError,
  fetchAdminConfig,
  resetRelayUsage,
  updateAdminFlags,
  type AdminConfig,
  type AdminFlags,
  type AdminProvider,
} from "../api/adminApi";
import { formatBytes } from "../utils/format";

const REFRESH_MS = 30_000;

const PROVIDER_LABEL: Record<AdminProvider["id"], string> = {
  metered: "Metered (your account)",
  xirsys: "Xirsys",
  openrelay: "Built-in fallback (Open Relay public login)",
};

function explain(err: unknown): string {
  if (err instanceof AdminError) {
    switch (err.kind) {
      case "unauthorized":
        return "Wrong password.";
      case "rate_limited":
        return "Too many wrong attempts. Wait a minute and try again.";
      case "not_configured":
        return "The admin password isn't set on the server yet (ADMIN_PASSWORD secret).";
      default:
        return "Couldn't reach the server.";
    }
  }
  return "Something went wrong.";
}

function Switch(props: { label: string; hint: string; checked: boolean; disabled: boolean; onChange: (next: boolean) => void }) {
  return (
    <div className="admin-row">
      <div>
        <strong>{props.label}</strong>
        <p className="muted small">{props.hint}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={props.checked}
        aria-label={props.label}
        disabled={props.disabled}
        className={`switch ${props.checked ? "switch--on" : ""}`}
        onClick={() => props.onChange(!props.checked)}
      >
        <span className="switch-knob" />
      </button>
    </div>
  );
}

/**
 * Control page (/admin). Not linked from anywhere; protected by the password
 * set as the Worker's ADMIN_PASSWORD secret. The password is kept only in this
 * component's memory — refreshing the page locks it again.
 */
export function AdminPage() {
  const [password, setPassword] = useState("");
  const [activePassword, setActivePassword] = useState<string | null>(null);
  const [config, setConfig] = useState<AdminConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [messageDraft, setMessageDraft] = useState("");

  // Keep this page out of search engines.
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex";
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const c = await fetchAdminConfig(password);
      setConfig(c);
      setMessageDraft(c.flags.message);
      setActivePassword(password);
      setPassword("");
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }

  const refresh = useCallback(async () => {
    if (!activePassword) return;
    try {
      setConfig(await fetchAdminConfig(activePassword));
    } catch (err) {
      setError(explain(err));
    }
  }, [activePassword]);

  useEffect(() => {
    if (!activePassword) return;
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [activePassword, refresh]);

  async function run(action: () => Promise<AdminConfig>) {
    setBusy(true);
    setError(null);
    try {
      setConfig(await action());
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }

  const change = (patch: Partial<AdminFlags>) => activePassword && run(() => updateAdminFlags(activePassword, patch));

  function lock() {
    setActivePassword(null);
    setConfig(null);
    setError(null);
  }

  if (!config || !activePassword) {
    return (
      <div className="home">
        <form className="card" onSubmit={login}>
          <h1>🍉 Control</h1>
          <p className="muted">Admin password</p>
          <input
            className="input input--plain"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
          />
          <button className="btn btn-primary btn-block" type="submit" disabled={busy || password.length === 0}>
            {busy ? "Checking…" : "Unlock"}
          </button>
          {error && <p className="error">{error}</p>}
        </form>
      </div>
    );
  }

  const { flags } = config;
  return (
    <div className="admin">
      <header className="admin-header">
        <h1>🍉 FruitVC · Control</h1>
        <button className="btn btn-secondary btn-small" onClick={lock}>
          Lock
        </button>
      </header>

      {error && <p className="error">{error}</p>}
      {!flags.enabled && (
        <div className="notice notice--bad" role="status">
          <strong>The app is CLOSED.</strong>
          <span>Nobody can create or join rooms.</span>
        </div>
      )}

      <section className="panel">
        <h3>Switches</h3>
        <Switch
          label="App is open"
          hint="Turn off to close everything: new rooms and joins are refused and calls in progress are ended within seconds."
          checked={flags.enabled}
          disabled={busy}
          onChange={(next) => {
            if (!next && !window.confirm("Close the app? This ends every call in progress and blocks all new rooms and joins.")) return;
            void change({ enabled: next });
          }}
        />
        <Switch
          label="Allow new rooms"
          hint="Off = nobody can create a room, but people can still join rooms that already exist."
          checked={flags.allowNewRooms}
          disabled={busy || !flags.enabled}
          onChange={(next) => void change({ allowNewRooms: next })}
        />
        <Switch
          label="Allow relay (TURN)"
          hint="Off = no relay credentials are handed out, so only direct connections work. Also stops relay data use."
          checked={flags.allowRelay}
          disabled={busy || !flags.enabled}
          onChange={(next) => void change({ allowRelay: next })}
        />
      </section>

      <section className="panel">
        <h3>Message shown when closed</h3>
        <div className="join-form">
          <input
            className="input input--plain"
            value={messageDraft}
            maxLength={200}
            onChange={(e) => setMessageDraft(e.target.value)}
            placeholder="e.g. Back at 9pm"
          />
          <button className="btn btn-secondary" disabled={busy || messageDraft === flags.message} onClick={() => void change({ message: messageDraft })}>
            Save
          </button>
        </div>
      </section>

      <section className="panel">
        <h3>Relay providers · this month</h3>
        {config.turn.providers.map((p) => {
          const pct = p.capBytes > 0 ? Math.min(100, (p.usedBytes / p.capBytes) * 100) : 0;
          return (
            <div className="admin-provider" key={p.id}>
              <div className="admin-row">
                <div>
                  <strong>{PROVIDER_LABEL[p.id]}</strong>
                  <p className="muted small">
                    {p.id === "openrelay" ? "Built in — its public login may no longer work" : p.configured ? "Configured" : "Not configured"} ·{" "}
                    {formatBytes(p.usedBytes)} of {formatBytes(p.capBytes)} cap
                  </p>
                </div>
                <button
                  className="btn btn-secondary btn-small"
                  disabled={busy || p.usedBytes === 0}
                  onClick={() => activePassword && void run(() => resetRelayUsage(activePassword, p.id))}
                >
                  Reset
                </button>
              </div>
              <div className="meter">
                <div className={`meter-fill ${pct >= 90 ? "meter-fill--hot" : ""}`} style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
        <p className="muted small">Credentials themselves never appear here — they stay as Worker secrets.</p>
      </section>
    </div>
  );
}
