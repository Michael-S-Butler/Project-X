import { useState, type FormEvent } from "react";
import { api, DEMO, type Role, type Session } from "../api";
import { ErrorBox } from "../components/ui";

const ROLES: { role: Role; label: string; hint: string }[] = [
  { role: "practice", label: "Practice", hint: "See which of your patients are keeping up with check ins." },
  { role: "employer", label: "Employer", hint: "Aggregate, de-identified outcomes for your plan members." },
  { role: "admin", label: "Admin", hint: "Set up practices and employers and read endpoint reports." },
];

export function Login({ onSignedIn }: { onSignedIn: (s: Session) => void }) {
  const [role, setRole] = useState<Role>("practice");
  const [code, setCode] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (role === "admin") {
        const r = await api<{ token: string }>("/api/admin/login", { body: { password: secret } });
        onSignedIn({ role, token: r.token, name: "Admin" });
      } else {
        const r = await api<{ token: string; name: string }>(`/api/${role}/login`, { body: { code, accessCode: secret } });
        onSignedIn({ role, token: r.token, name: r.name });
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const hint = ROLES.find((r) => r.role === role)!.hint;
  return (
    <div className="center-page">
      <form className="card login stack" onSubmit={submit}>
        <div>
          <h1>Project X</h1>
          <p className="sub" style={{ marginBottom: 0 }}>
            Spine recovery tracking. Test version: friendly test users only.
          </p>
        </div>
        <div className="role-pick" role="group" aria-label="Sign in as">
          {ROLES.map((r) => (
            <button type="button" key={r.role} aria-pressed={role === r.role} onClick={() => setRole(r.role)}>
              {r.label}
            </button>
          ))}
        </div>
        <p className="muted small" style={{ margin: 0 }}>{hint}</p>
        {DEMO ? (
          <>
            <p className="small" style={{ margin: 0 }}>
              Preview with synthetic demo patients. No codes needed.
            </p>
            <button type="button" className="btn primary" onClick={() => onSignedIn({ role, token: "demo", name: role === "practice" ? "Demo Spine Practice" : role === "employer" ? "Demo Employer" : "Admin" })}>
              Open the {ROLES.find((r) => r.role === role)!.label.toLowerCase()} view
            </button>
          </>
        ) : null}
        {DEMO ? null : role !== "admin" ? (
          <label className="field">
            {role === "practice" ? "Practice code" : "Employer code"}
            <input type="text" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="username" required />
          </label>
        ) : null}
        {DEMO ? null : <label className="field">
          {role === "admin" ? "Admin password" : "Access code"}
          <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="current-password" required />
        </label>}
        {error ? <ErrorBox message={error} /> : null}
        {DEMO ? null : (
          <button className="btn primary" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        )}
      </form>
    </div>
  );
}
