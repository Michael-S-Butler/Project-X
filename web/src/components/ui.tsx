import { useEffect, useState, type ReactNode } from "react";

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn().then(
      (data) => live && setState({ data, error: null, loading: false }),
      (err: Error) => live && setState({ data: null, error: err.message, loading: false }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  return { ...state, reload: () => setNonce((n) => n + 1) };
}

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="card stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {note ? <div className="note">{note}</div> : null}
    </div>
  );
}

export function Loading() {
  return <p className="muted">Loading…</p>;
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <div className="error" role="alert">
      {message}
    </div>
  );
}

export const fmt = {
  pct: (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Math.round(v)}%`),
  num: (v: number | null | undefined, unit = "") => (v === null || v === undefined ? "—" : `${v}${unit}`),
  days: (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v} d`),
  date: (v: string | null | undefined) =>
    v ? new Date(v.length === 10 ? `${v}T12:00:00` : v).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—",
  ago: (v: string | null | undefined) => {
    if (!v) return "Never";
    const days = Math.floor((Date.now() - new Date(v).getTime()) / 86_400_000);
    if (days <= 0) return "Today";
    if (days === 1) return "Yesterday";
    return `${days} days ago`;
  },
};

export function StatusBadge({ status }: { status: string }) {
  const text: Record<string, string> = { active: "● Active", inactive: "▲ Inactive", new: "New", finished: "Finished" };
  return <span className={`badge ${status}`}>{text[status] ?? status}</span>;
}

/**
 * Single series horizontal bar chart with a hover tooltip and the values printed
 * at the row end, so the numbers never depend on color. Rows with no value show
 * a dash. Used for medians by group.
 */
export function BarList({
  rows,
  unit,
  max,
  tooltip,
}: {
  rows: { name: string; value: number | null; detail?: string }[];
  unit: string;
  max?: number;
  tooltip?: (r: { name: string; value: number | null; detail?: string }) => string;
}) {
  const [hover, setHover] = useState<{ i: number; x: number } | null>(null);
  const top = max ?? Math.max(1, ...rows.map((r) => r.value ?? 0));
  if (rows.length === 0) return <p className="muted small">No data yet.</p>;
  return (
    <div className="bars" role="list">
      {rows.map((r, i) => (
        <div
          key={r.name}
          className="bar-row"
          role="listitem"
          onMouseMove={(e) => setHover({ i, x: e.clientX - e.currentTarget.getBoundingClientRect().left })}
          onMouseLeave={() => setHover(null)}
        >
          <span className="name" title={r.name}>{r.name}</span>
          <span className="track">
            {r.value !== null ? <span className="fill" style={{ width: `${(100 * r.value) / top}%`, display: "block" }} /> : null}
          </span>
          <span className="val">{r.value === null ? "—" : `${r.value}${unit}`}</span>
          {hover?.i === i ? (
            <span className="tip" style={{ left: hover.x, top: 0 }}>
              {tooltip ? tooltip(r) : `${r.name}: ${r.value === null ? "no data" : `${r.value}${unit}`}${r.detail ? ` · ${r.detail}` : ""}`}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}
