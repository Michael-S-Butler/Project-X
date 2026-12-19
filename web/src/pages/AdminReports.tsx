import { useState } from "react";
import { MILESTONE_LABELS, MILESTONES, type MilestoneType } from "@projectx/shared";
import { api, download, type Session } from "../api";
import { BarList, ErrorBox, fmt, Loading, Stat, useAsync } from "../components/ui";

interface MStat {
  eligible: number;
  reached: number;
  reachedPct: number | null;
  medianDays: number | null;
  p25Days: number | null;
  p75Days: number | null;
}
interface Metrics {
  n: number;
  complianceRatePct: number | null;
  milestones: Record<MilestoneType, MStat>;
  medianLatestPain: number | null;
  medianPainAt3mo: number | null;
  promisChange: { n: number; median: number | null };
  satisfaction: { surgeon: { n: number; mean: number | null }; facility: { n: number; mean: number | null } };
  medianStepsDays1to14: number | null;
  medianStepsDays15to91: number | null;
}
interface Report {
  generatedAt: string;
  cohort: { cases: number; verified: number; unverified: number; synthetic: number };
  overall: Metrics;
  compliance: {
    status: Record<string, number>;
    window14: { ratePct: number | null; due: number; completed: number };
    window90: { ratePct: number | null; due: number; completed: number };
    window365: { ratePct: number | null; due: number; completed: number };
    meanPatientRatePct: number | null;
  };
  complianceVsOutcome: { bands: (Metrics & { band: string; label: string })[]; spearmanRateVsDaysToStopPainMeds: { n: number; rho: number | null }; caveat: string };
  onTrack: { assessed: number; onTrack: number; onTrackPct: number | null; definition: string };
  dimensions: { key: string; title: string; groups: (Metrics & { value: string })[] }[];
}

const SHORT: Record<MilestoneType, string> = {
  pain_meds_stopped: "Stopped pain meds",
  independent_adl: "Daily activities alone",
  return_to_work: "Back to work",
  return_to_driving: "Driving",
};

export function AdminReports({ session }: { session: Session }) {
  const [includeSynthetic, setIncludeSynthetic] = useState(true);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [dim, setDim] = useState("procedure");
  const [milestone, setMilestone] = useState<MilestoneType>("pain_meds_stopped");
  const qs = `includeSynthetic=${includeSynthetic}&verifiedOnly=${verifiedOnly}`;
  const r = useAsync(() => api<Report>(`/api/admin/reports/endpoints?${qs}`, { token: session.token }), [qs]);

  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <h1>Endpoint reports</h1>
          <p className="sub">Aggregate outcomes across all enrolled cases, with group sizes shown. Internal use: surgeon and facility rows are not shown to employers.</p>
        </div>
        <button className="btn" onClick={() => download(`/api/admin/reports/cases.csv?${qs}`, session.token, "projectx-cases.csv")}>
          Download case data (CSV)
        </button>
      </div>
      <div className="card row">
        <label className="row small">
          <input type="checkbox" checked={includeSynthetic} onChange={(e) => setIncludeSynthetic(e.target.checked)} /> Include synthetic demo cohort
        </label>
        <label className="row small">
          <input type="checkbox" checked={verifiedOnly} onChange={(e) => setVerifiedOnly(e.target.checked)} /> Verified surgeries only
        </label>
        <span className="muted small">Non concordant cases are always excluded.</span>
      </div>

      {r.loading && !r.data ? <Loading /> : null}
      {r.error ? <ErrorBox message={r.error} /> : null}
      {r.data ? <ReportBody data={r.data} dim={dim} setDim={setDim} milestone={milestone} setMilestone={setMilestone} /> : null}
    </div>
  );
}

function ReportBody({
  data,
  dim,
  setDim,
  milestone,
  setMilestone,
}: {
  data: Report;
  dim: string;
  setDim: (d: string) => void;
  milestone: MilestoneType;
  setMilestone: (m: MilestoneType) => void;
}) {
  const { cohort, overall, compliance, complianceVsOutcome: cvo, onTrack } = data;
  const dimension = data.dimensions.find((d) => d.key === dim) ?? data.dimensions[0]!;
  if (cohort.cases === 0) return <div className="card">No cases match these filters yet.</div>;
  return (
    <>
      {cohort.synthetic > 0 ? (
        <div className="notice">
          {cohort.synthetic} of {cohort.cases} cases are synthetic demo data. Turn off the demo cohort to see test users only.
        </div>
      ) : null}
      <div className="grid cols-4">
        <Stat label="Cases" value={cohort.cases} note={`${cohort.verified} verified, ${cohort.unverified} unverified`} />
        <Stat label="Check ins completed (all)" value={fmt.pct(overall.complianceRatePct)} note={`Mean per patient ${fmt.pct(compliance.meanPatientRatePct)}`} />
        <Stat label="Active now" value={compliance.status.active ?? 0} note={`${compliance.status.inactive ?? 0} inactive, ${compliance.status.new ?? 0} new, ${compliance.status.finished ?? 0} finished`} />
        <Stat label="On track (pain meds)" value={fmt.pct(onTrack.onTrackPct)} note={`${onTrack.onTrack} of ${onTrack.assessed} assessed`} />
      </div>

      <div className="card">
        <h2>1. Are patients on track, measured against their procedure?</h2>
        <p className="muted small" style={{ marginTop: -6 }}>{onTrack.definition} Cases that have not stopped yet count once they pass that median day.</p>
        <div className="grid cols-4">
          {MILESTONES.map((m) => (
            <Stat
              key={m}
              label={MILESTONE_LABELS[m]}
              value={fmt.num(overall.milestones[m].medianDays, " d")}
              note={`Median day · ${overall.milestones[m].reached} of ${overall.milestones[m].eligible} reached (${fmt.pct(overall.milestones[m].reachedPct)}) · middle half ${fmt.num(overall.milestones[m].p25Days)} to ${fmt.num(overall.milestones[m].p75Days)}`}
            />
          ))}
        </div>
      </div>

      <div className="card">
        <h2>2, 3, 4 and 6. Outcomes by procedure, approach, facility, surgeon and hardware</h2>
        <div className="row" style={{ marginBottom: 12 }}>
          <label className="field">
            Group by
            <select value={dim} onChange={(e) => setDim(e.target.value)}>
              {data.dimensions.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.title}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Chart milestone
            <select value={milestone} onChange={(e) => setMilestone(e.target.value as MilestoneType)}>
              {MILESTONES.map((m) => (
                <option key={m} value={m}>
                  {MILESTONE_LABELS[m]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <h3>Median days to {MILESTONE_LABELS[milestone].toLowerCase()}, by {dimension.title.toLowerCase()}</h3>
        <BarList
          unit=" d"
          rows={dimension.groups.map((g) => ({ name: `${g.value} (n=${g.n})`, value: g.milestones[milestone].medianDays, detail: `${g.milestones[milestone].reached} of ${g.milestones[milestone].eligible} reached` }))}
        />
        <div className="table-wrap" style={{ marginTop: 16 }}>
          <table>
            <thead>
              <tr>
                <th>{dimension.title}</th>
                <th className="num">n</th>
                <th className="num">Check ins done</th>
                {MILESTONES.map((m) => (
                  <th key={m} className="num">
                    {SHORT[m]}
                  </th>
                ))}
                <th className="num">Pain now</th>
                <th className="num">PROMIS change</th>
                <th className="num">Surgeon sat.</th>
                <th className="num">Facility sat.</th>
              </tr>
            </thead>
            <tbody>
              {dimension.groups.map((g) => (
                <tr key={g.value}>
                  <td>
                    {g.value}
                    {g.n < 10 ? <div className="muted small">small group</div> : null}
                  </td>
                  <td className="num">{g.n}</td>
                  <td className="num">{fmt.pct(g.complianceRatePct)}</td>
                  {MILESTONES.map((m) => (
                    <td key={m} className="num" title={`${g.milestones[m].reached} of ${g.milestones[m].eligible} reached`}>
                      {fmt.days(g.milestones[m].medianDays)}
                      <div className="muted small">{fmt.pct(g.milestones[m].reachedPct)} reached</div>
                    </td>
                  ))}
                  <td className="num">{fmt.num(g.medianLatestPain)}</td>
                  <td className="num">
                    {g.promisChange.median === null ? "—" : `${g.promisChange.median > 0 ? "+" : ""}${g.promisChange.median}`}
                    <div className="muted small">n={g.promisChange.n}</div>
                  </td>
                  <td className="num">
                    {fmt.num(g.satisfaction.surgeon.mean)}
                    <div className="muted small">n={g.satisfaction.surgeon.n}</div>
                  </td>
                  <td className="num">
                    {fmt.num(g.satisfaction.facility.mean)}
                    <div className="muted small">n={g.satisfaction.facility.n}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          Days are medians among patients who reached the milestone. Pain is the median of each patient's latest 0 to 10 score. PROMIS change is raw score points
          (4 to 20) from enrollment to latest; T score conversion waits on the licensed scoring table. Satisfaction is the mean 0 to 10 rating at 3 and 12 months.
        </p>
      </div>

      <div className="card">
        <h2>5. How many patients are compliant, and does compliance go with better outcomes?</h2>
        <div className="grid cols-4" style={{ marginBottom: 16 }}>
          <Stat label="First 2 weeks" value={fmt.pct(compliance.window14.ratePct)} note={`${compliance.window14.completed} of ${compliance.window14.due} check ins`} />
          <Stat label="First 90 days" value={fmt.pct(compliance.window90.ratePct)} note={`${compliance.window90.completed} of ${compliance.window90.due} check ins`} />
          <Stat label="12 months" value={fmt.pct(compliance.window365.ratePct)} note={`${compliance.window365.completed} of ${compliance.window365.due} check ins`} />
          <Stat
            label="Rank correlation"
            value={cvo.spearmanRateVsDaysToStopPainMeds.rho ?? "—"}
            note={`Compliance vs days to stop pain meds, n=${cvo.spearmanRateVsDaysToStopPainMeds.n}. Negative means more compliant patients stopped sooner.`}
          />
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Compliance band</th>
                <th className="num">Patients</th>
                {MILESTONES.map((m) => (
                  <th key={m} className="num">
                    {SHORT[m]}
                  </th>
                ))}
                <th className="num">Pain now</th>
                <th className="num">PROMIS change</th>
              </tr>
            </thead>
            <tbody>
              {cvo.bands.map((b) => (
                <tr key={b.band}>
                  <td>{b.label}</td>
                  <td className="num">{b.n}</td>
                  {MILESTONES.map((m) => (
                    <td key={m} className="num">
                      {fmt.days(b.milestones[m].medianDays)}
                      <div className="muted small">{fmt.pct(b.milestones[m].reachedPct)} reached</div>
                    </td>
                  ))}
                  <td className="num">{fmt.num(b.medianLatestPain)}</td>
                  <td className="num">{b.promisChange.median ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">{cvo.caveat}</p>
      </div>

      <div className="card">
        <h2>Passive activity</h2>
        <div className="grid cols-4">
          <Stat label="Median daily steps, days 1 to 14" value={fmt.num(overall.medianStepsDays1to14)} />
          <Stat label="Median daily steps, days 15 to 91" value={fmt.num(overall.medianStepsDays15to91)} />
        </div>
      </div>
      <p className="muted small">Generated {fmt.date(data.generatedAt)}.</p>
    </>
  );
}
