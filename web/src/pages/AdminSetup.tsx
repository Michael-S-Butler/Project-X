import { useState, type FormEvent } from "react";
import { api, type Session } from "../api";
import { ErrorBox, fmt, Loading, Stat, useAsync } from "../components/ui";

interface Org {
  id: string;
  name: string;
  code: string;
  patients: number;
  created_at: string;
}
type Kind = "practices" | "employers";

export function AdminSetup({ session }: { session: Session }) {
  const overview = useAsync(
    () =>
      api<{ counts: Record<string, number>; features: { claudeExtraction: boolean; transcription: boolean; phoneCalls: boolean } }>("/api/admin/overview", {
        token: session.token,
      }),
    [],
  );
  return (
    <div className="stack">
      <div>
        <h1>Practices and employers</h1>
        <p className="sub">Create the codes test users type in the app, and the access codes for the practice console and employer dashboard.</p>
      </div>
      {overview.data ? (
        <>
          <div className="grid cols-4">
            <Stat label="Test users enrolled" value={overview.data.counts.patients ?? 0} />
            <Stat label="Check ins completed" value={overview.data.counts.checkins_completed ?? 0} />
            <Stat label="Synthetic demo patients" value={overview.data.counts.synthetic ?? 0} />
          </div>
          <div className="card small">
            <h3>Server features</h3>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              <li>Voice transcription: {overview.data.features.transcription ? "on" : "off (patients type answers)"}</li>
              <li>Claude answer extraction: {overview.data.features.claudeExtraction ? "on" : "off (rule based parser in use)"}</li>
              <li>Automated phone calls: {overview.data.features.phoneCalls ? "on" : "off"}</li>
            </ul>
          </div>
        </>
      ) : null}
      <div className="grid cols-2">
        <OrgPanel session={session} kind="practices" title="Practices" codeHelp="Patients type this to share check in activity with the practice." />
        <OrgPanel session={session} kind="employers" title="Employers" codeHelp="Patients type this to link their employer plan." />
      </div>
    </div>
  );
}

function OrgPanel({ session, kind, title, codeHelp }: { session: Session; kind: Kind; title: string; codeHelp: string }) {
  const list = useAsync(() => api<Org[]>(`/api/admin/${kind}`, { token: session.token }), [kind]);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; code: string; accessCode: string } | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = await api<{ name: string; code: string; accessCode: string }>(`/api/admin/${kind}`, { token: session.token, body: { name, code } });
      setCreated(r);
      setName("");
      setCode("");
      list.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function reset(org: Org) {
    setError(null);
    try {
      const r = await api<{ accessCode: string }>(`/api/admin/${kind}/${org.id}/reset-access`, { token: session.token, method: "POST" });
      setCreated({ name: org.name, code: org.code, accessCode: r.accessCode });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="card stack">
      <h2 style={{ margin: 0 }}>{title}</h2>
      <form className="stack" onSubmit={create} style={{ gap: 10 }}>
        <label className="field">
          Name
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={120} />
        </label>
        <label className="field">
          Code
          <input type="text" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required pattern="[A-Za-z0-9-]{3,40}" placeholder="LAKESIDE-SPINE" />
          <span className="muted small">{codeHelp}</span>
        </label>
        {error ? <ErrorBox message={error} /> : null}
        <div>
          <button className="btn primary">Create</button>
        </div>
      </form>
      {created ? (
        <div className="info stack" style={{ gap: 6 }}>
          <strong>Access code for {created.name}</strong>
          <span className="small">Copy it now. It is shown only once; you can reset it later.</span>
          <div className="code-box">
            Code: {created.code}
            <br />
            Access code: {created.accessCode}
          </div>
          <div>
            <button className="btn small" onClick={() => setCreated(null)}>
              Done
            </button>
          </div>
        </div>
      ) : null}
      {list.loading && !list.data ? <Loading /> : null}
      {list.error ? <ErrorBox message={list.error} /> : null}
      {list.data && list.data.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Code</th>
              <th className="num">Patients</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.data.map((o) => (
              <tr key={o.id}>
                <td>
                  {o.name}
                  <div className="muted small">Since {fmt.date(o.created_at)}</div>
                </td>
                <td>{o.code}</td>
                <td className="num">{o.patients}</td>
                <td className="num">
                  <button className="btn small" onClick={() => reset(o)}>
                    New access code
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
