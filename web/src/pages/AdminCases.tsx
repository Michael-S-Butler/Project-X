import { useState } from "react";
import { api, type Session } from "../api";
import { ErrorBox, fmt, Loading, useAsync } from "../components/ui";

interface CaseRow {
  id: string;
  first_name: string;
  is_synthetic: boolean;
  procedureLabel: string;
  surgeon_name: string | null;
  facility: string | null;
  surgery_date: string;
  verification: string;
  employer: string | null;
  practice: string | null;
  completed: number;
  total: number;
}

export function AdminCases({ session }: { session: Session }) {
  const [includeSynthetic, setIncludeSynthetic] = useState(false);
  const cases = useAsync(() => api<CaseRow[]>(`/api/admin/cases?includeSynthetic=${includeSynthetic}`, { token: session.token }), [includeSynthetic]);
  const [error, setError] = useState<string | null>(null);

  async function setVerification(id: string, verification: string) {
    setError(null);
    try {
      await api(`/api/admin/cases/${id}`, { method: "PATCH", token: session.token, body: { verification } });
      cases.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="stack">
      <div>
        <h1>Cases</h1>
        <p className="sub">
          Every enrollment, newest first. Claims matching through the employer's administrator is not built yet, so confirm surgeries by hand here. Non concordant
          cases are kept out of outcome analysis.
        </p>
      </div>
      <label className="row small">
        <input type="checkbox" checked={includeSynthetic} onChange={(e) => setIncludeSynthetic(e.target.checked)} /> Show synthetic demo cases
      </label>
      {error ? <ErrorBox message={error} /> : null}
      {cases.loading && !cases.data ? <Loading /> : null}
      {cases.error ? <ErrorBox message={cases.error} /> : null}
      {cases.data ? (
        <div className="card table-wrap">
          {cases.data.length === 0 ? (
            <p className="muted">No enrollments yet. Test users enroll from the app.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Procedure</th>
                  <th>Surgeon and facility</th>
                  <th>Surgery</th>
                  <th>Linked</th>
                  <th className="num">Check ins</th>
                  <th>Surgery verified</th>
                </tr>
              </thead>
              <tbody>
                {cases.data.map((c) => (
                  <tr key={c.id}>
                    <td>
                      {c.first_name} {c.is_synthetic ? <span className="badge demo">Demo</span> : null}
                    </td>
                    <td>{c.procedureLabel}</td>
                    <td className="small">
                      {c.surgeon_name ?? <span className="muted">No surgeon</span>}
                      <div className="muted">{c.facility ?? "No facility"}</div>
                    </td>
                    <td>{fmt.date(c.surgery_date)}</td>
                    <td className="small">
                      {c.practice ?? <span className="muted">No practice</span>}
                      <div className="muted">{c.employer ?? "No employer"}</div>
                    </td>
                    <td className="num">
                      {c.completed} / {c.total}
                    </td>
                    <td>
                      <select value={c.verification} onChange={(e) => setVerification(c.id, e.target.value)} aria-label={`Verification for ${c.first_name}`}>
                        <option value="unverified">Unverified</option>
                        <option value="verified">Verified</option>
                        <option value="non_concordant">Non concordant</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : null}
    </div>
  );
}
