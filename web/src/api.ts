export type Role = "practice" | "employer" | "admin";

const KEY = "px.session";

export interface Session {
  role: Role;
  token: string;
  name: string;
}

export function loadSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

export function saveSession(s: Session | null) {
  if (s) sessionStorage.setItem(KEY, JSON.stringify(s));
  else sessionStorage.removeItem(KEY);
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

/** Preview build: serves a saved snapshot of the synthetic demo cohort, with no server. */
export const DEMO = import.meta.env.VITE_DEMO === "1";
const DEMO_NAMES: Record<string, string> = { practice: "Demo Spine Practice", employer: "Demo Employer", admin: "Admin" };
let demoData: Promise<Record<string, unknown>> | null = null;
const loadDemo = () => (demoData ??= import("./demoData.json").then((m) => m.default as Record<string, unknown>));

async function demoApi(path: string, method: string): Promise<unknown> {
  await new Promise((r) => setTimeout(r, 120));
  const login = path.match(/^\/api\/(practice|employer|admin)\/login$/);
  if (login) return { token: "demo", name: DEMO_NAMES[login[1]!] };
  if (method !== "GET") throw new ApiError(400, "Saving changes is turned off in this preview.");
  const data = await loadDemo();
  if (path in data) return data[path];
  throw new ApiError(404, "Not available in this preview.");
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  if (DEMO) return (await demoApi(path, init.method ?? (init.body ? "POST" : "GET"))) as T;
  const res = await fetch(path, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (res.status === 401 && init.token) onUnauthorized();
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string } | null)?.error ?? `Request failed (${res.status})`);
  return data as T;
}

export async function download(path: string, token: string, filename: string) {
  let blob: Blob;
  if (DEMO) {
    blob = new Blob([String((await loadDemo())["__csv"] ?? "")], { type: "text/csv" });
  } else {
    const res = await fetch(path, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new ApiError(res.status, "Download failed");
    blob = await res.blob();
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
