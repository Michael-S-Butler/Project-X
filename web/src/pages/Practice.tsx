import { useState, type FormEvent } from "react";
import { api, type Session } from "../api";
import { ErrorBox, fmt, Loading, Stat, StatusBadge, useAsync } from "../components/ui";

interface Row {
  patientId: string;
  firstName: string;
  phone: string | null;
  channel: string;
  demo: boolean;
  procedure: string;
  surgeon: string | null;
  surgeryDate: string;
  postOpDay: number;
  status: string;
  complianceRatePct: number | null;
  completed: number;
  due: number;
  consecutiveMissed: number;
  lastCheckinAt: string | null;
  lastFollowupAt: string | null;
  lastFollowupNote: string | null;
}

const FILTERS = [
  ["all", "All"],
  ["inactive", "Needs follow up"],
  ["active", "Active"],
  ["new", "New"],
  ["finished", "Finished"],
] as const;

export function PracticePage({ session }: { session: Session }) {
  const list = useAsync(() => api<{ patients: Row[]; counts: Record<string, number> }>("/api/practice/patients", { token: session.token }), []);
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  const [openId, setOpenId] = useState<string | null>(null);

  if (list.loading && !list.data) return <Loading />;
  if (list.error) return <ErrorBox message={list.error} />;
  const { patients, counts } = list.data!;
  const shown = filter === "all" ? patients : patients.filter((p) => p.status === filter);
  const open = patients.find((p) => p.patientId === openId) ?? null;

  return (
    <div className="stack">
      <div>
        <h1>Patients</h1>
        <p className="sub">
          Check in activity for patients who chose to share it with your practice. A patient is inactive after missing 2 check ins in a row. This view shows
          whether check ins happen, not what patients answered.
        </p>
      </div>
      <div className="grid cols-4">
        <Stat label="Sharing with you" value={patients.length} />
        <Stat label="Need follow up" value={counts.inactive ?? 0} note="Missed 2 or more in a row" />
        <Stat label="Active" value={counts.active ?? 0} />
        <Stat label="New this week" value={counts.new ?? 0} note="No check in due yet" />
      </div>
      <div className="card">
        <div className="tabs" role="group" aria-label="Filter">
          {FILTERS.map(([key, text]) => (
            <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {text}
              {key !== "all" ? ` (${counts[key] ?? 0})` : ` (${patients.length})`}
            </button>
          ))}
        </div>
        {shown.length === 0 ? (
          <p className="muted">
            {patients.length === 0
              ? "No patients yet. Give patients your practice code so they can link their app to your practice."
              : "No patients in this group."}
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Status</th>
                  <th>Procedure</th>
                  <th className="num">Post op day</th>
                  <th className="num">Check ins</th>
                  <th>Last check in</th>
                  <th>Last follow up</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.patientId} className="clickable" onClick={() => setOpenId(p.patientId)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setOpenId(p.patientId)}>
                    <td>
                      <strong>{p.firstName}</strong> {p.demo ? <span className="badge demo">Demo</span> : null}
                      <div className="muted small">{p.channel === "phone" ? "Phone calls" : "App"}</div>
                    </td>
                    <td>
                      <StatusBadge status={p.status} />
                      {p.consecutiveMissed >= 2 ? <div className="muted small">{p.consecutiveMissed} missed in a row</div> : null}
                    </td>
                    <td>{p.procedure}</td>
                    <td className="num">{p.postOpDay}</td>
                    <td className="num">
                      {p.completed} of {p.due}
                      <div className="muted small">{fmt.pct(p.complianceRatePct)}</div>
                    </td>
                    <td>{fmt.ago(p.lastCheckinAt)}</td>
                    <td className="small">{p.lastFollowupAt ? `${fmt.ago(String(p.lastFollowupAt))}: ${p.lastFollowupNote}` : <span className="muted">None</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {open ? <PatientDrawer session={session} row={open} onClose={() => setOpenId(null)} onChanged={list.reload} /> : null}
    </div>
  );
}

function PatientDrawer({ session, row, onClose, onChanged }: { session: Session; row: Row; onClose: () => void; onChanged: () => void }) {
  const detail = useAsync(
    () =>
      api<{ timeline: { label: string; date: string; state: string; channel: string | null }[]; followups: { note: string; created_at: string }[] }>(
        `/api/practice/patients/${row.patientId}`,
        { token: session.token },
      ),
    [row.patientId],
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function addNote(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/api/practice/patients/${row.patientId}/followups`, { token: session.token, body: { note } });
      setNote("");
      detail.reload();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer stack" onClick={(e) => e.stopPropagation()} aria-label={`Patient ${row.firstName}`}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>{row.firstName}</h2>
          <button className="btn small" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="row">
          <StatusBadge status={row.status} />
          <span className="muted small">
            {row.procedure} · surgery {fmt.date(row.surgeryDate)} · day {row.postOpDay}
          </span>
        </div>
        {row.phone ? (
          <p style={{ margin: 0 }}>
            Phone: <a href={`tel:${row.phone}`}>{row.phone}</a>
          </p>
        ) : (
          <p className="muted" style={{ margin: 0 }}>No phone number on file.</p>
        )}
        <div>
          <h3>Check ins</h3>
          {detail.loading && !detail.data ? <Loading /> : null}
          {detail.error ? <ErrorBox message={detail.error} /> : null}
          {detail.data ? (
            <>
              <div className="timeline" aria-label="Check in timeline">
                {detail.data.timeline.map((c) => (
                  <span key={c.date + c.label} className={`dot ${c.state}`} title={`${c.label}, ${fmt.date(c.date)}: ${c.state}${c.channel ? ` (${c.channel})` : ""}`}>
                    {c.state === "completed" ? "✓" : c.state === "missed" ? "✕" : ""}
                  </span>
                ))}
              </div>
              <div className="legend" style={{ marginTop: 8 }}>
                <span><i className="dot completed">✓</i> Done</span>
                <span><i className="dot missed">✕</i> Missed</span>
                <span><i className="dot open" /> Open now</span>
                <span><i className="dot upcoming" /> Upcoming</span>
              </div>
            </>
          ) : null}
        </div>
        <div>
          <h3>Follow up notes</h3>
          <form className="stack" onSubmit={addNote} style={{ gap: 8 }}>
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: called, left voicemail" maxLength={500} required />
            {error ? <ErrorBox message={error} /> : null}
            <div>
              <button className="btn primary small" disabled={busy || !note.trim()}>
                Save note
              </button>
            </div>
          </form>
          <ul className="small" style={{ paddingLeft: 18 }}>
            {detail.data?.followups.map((f) => (
              <li key={f.created_at}>
                <span className="muted">{fmt.date(f.created_at)}:</span> {f.note}
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}
