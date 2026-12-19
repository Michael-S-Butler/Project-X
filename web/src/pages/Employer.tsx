import { api, type Session } from "../api";
import { BarList, ErrorBox, fmt, Loading, Stat, useAsync } from "../components/ui";

interface Window {
  due: number;
  completed: number;
  ratePct: number | null;
}
interface Group {
  value: string;
  n: number | null;
  suppressed: boolean;
  medianDaysToStopPainMeds?: number | null;
  medianDaysToIndependentActivity?: number | null;
  medianDaysToReturnToWork?: number | null;
}
type Dashboard =
  | { employer: string; demo: boolean; suppressed: true; minGroup: number; message: string }
  | {
      employer: string;
      demo: boolean;
      suppressed: false;
      minGroup: number;
      enrollment: { total: number; byMonth: { month: string; enrolled: number | null }[]; byProcedure: { procedure: string; enrolled: number | null }[] };
      compliance: { window14: Window; window90: Window; window365: Window };
      recovery: {
        overall: { medianDaysToStopPainMeds: number | null; medianDaysToIndependentActivity: number | null; medianDaysToReturnToWork: number | null };
        byProcedure: Group[];
        byRegion: Group[];
        byInvasiveness: Group[];
      };
    };

function monthLabel(m: string) {
  return new Date(`${m}-15T12:00:00`).toLocaleDateString(undefined, { month: "short", year: "numeric" });
}

function GroupTable({ title, groups, min }: { title: string; groups: Group[]; min: number }) {
  return (
    <div className="card">
      <h2>{title}</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Group</th>
              <th className="num">Members</th>
              <th className="num">Stopped pain meds</th>
              <th className="num">Daily activities alone</th>
              <th className="num">Back to work</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.value}>
                <td>{g.value}</td>
                {g.suppressed ? (
                  <td colSpan={4} className="muted small">
                    Fewer than {min} members, hidden for privacy
                  </td>
                ) : (
                  <>
                    <td className="num">{g.n}</td>
                    <td className="num">{fmt.days(g.medianDaysToStopPainMeds)}</td>
                    <td className="num">{fmt.days(g.medianDaysToIndependentActivity)}</td>
                    <td className="num">{fmt.days(g.medianDaysToReturnToWork)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small" style={{ marginBottom: 0 }}>Median days after surgery, among members who reached each milestone.</p>
    </div>
  );
}

export function EmployerPage({ session }: { session: Session }) {
  const d = useAsync(() => api<Dashboard>("/api/employer/dashboard", { token: session.token }), []);
  if (d.loading && !d.data) return <Loading />;
  if (d.error) return <ErrorBox message={d.error} />;
  const data = d.data!;
  return (
    <div className="stack">
      <div>
        <h1>{data.employer}</h1>
        <p className="sub">
          Spine surgery recovery across enrolled plan members. Aggregate and de-identified: no individual is ever shown, and any group under {data.minGroup} members
          is hidden.
        </p>
        {data.demo ? <div className="notice">Demo data: these members are synthetic, generated to show how the dashboard works.</div> : null}
      </div>
      {data.suppressed ? (
        <div className="card">
          <p style={{ margin: 0 }}>{data.message}</p>
        </div>
      ) : (
        <>
          <div className="grid cols-4">
            <Stat label="Members enrolled" value={data.enrollment.total} />
            <Stat label="Check ins completed, first 2 weeks" value={fmt.pct(data.compliance.window14.ratePct)} note={`${data.compliance.window14.completed} of ${data.compliance.window14.due}`} />
            <Stat label="Check ins completed, first 90 days" value={fmt.pct(data.compliance.window90.ratePct)} note={`${data.compliance.window90.completed} of ${data.compliance.window90.due}`} />
            <Stat label="Check ins completed, 12 months" value={fmt.pct(data.compliance.window365.ratePct)} note={`${data.compliance.window365.completed} of ${data.compliance.window365.due}`} />
          </div>
          <div className="grid cols-4">
            <Stat label="Median days to stop pain medication" value={fmt.num(data.recovery.overall.medianDaysToStopPainMeds)} />
            <Stat label="Median days to daily activities alone" value={fmt.num(data.recovery.overall.medianDaysToIndependentActivity)} />
            <Stat label="Median days to return to work" value={fmt.num(data.recovery.overall.medianDaysToReturnToWork)} />
          </div>
          <div className="grid cols-2">
            <div className="card">
              <h2>Enrollment by month</h2>
              <BarList unit="" rows={data.enrollment.byMonth.map((m) => ({ name: monthLabel(m.month), value: m.enrolled, detail: m.enrolled === null ? `fewer than ${data.minGroup}` : undefined }))} />
              <p className="muted small">A dash means fewer than {data.minGroup}, hidden for privacy.</p>
            </div>
            <div className="card">
              <h2>Enrollment by procedure</h2>
              <BarList unit="" rows={data.enrollment.byProcedure.map((m) => ({ name: m.procedure, value: m.enrolled, detail: m.enrolled === null ? `fewer than ${data.minGroup}` : undefined }))} />
              <p className="muted small">A dash means fewer than {data.minGroup}, hidden for privacy.</p>
            </div>
          </div>
          <GroupTable title="Recovery by procedure" groups={data.recovery.byProcedure} min={data.minGroup} />
          <div className="grid cols-2">
            <GroupTable title="Recovery by region" groups={data.recovery.byRegion} min={data.minGroup} />
            <GroupTable title="Recovery by invasiveness" groups={data.recovery.byInvasiveness} min={data.minGroup} />
          </div>
          <p className="muted small">Estimated savings and surgeon or facility comparisons come in a later version.</p>
        </>
      )}
    </div>
  );
}
