import Constants from "expo-constants";
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import type { CheckinAnswers, Question } from "@projectx/shared";
import { DemoError, demoRequest } from "./demoBackend";

/** Preview build: answers come from an in-browser stand in, not a server. */
export const DEMO = process.env.EXPO_PUBLIC_DEMO === "1";

/** Server address: EXPO_PUBLIC_API_URL wins, then app.json extra.apiUrl. */
export const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ?? (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? "http://localhost:8080";

const TOKEN_KEY = "px_token";

export const tokenStore = {
  async get(): Promise<string | null> {
    if (Platform.OS === "web") return globalThis.localStorage?.getItem(TOKEN_KEY) ?? null;
    return SecureStore.getItemAsync(TOKEN_KEY);
  },
  async set(token: string | null): Promise<void> {
    if (Platform.OS === "web") {
      if (token) globalThis.localStorage?.setItem(TOKEN_KEY, token);
      else globalThis.localStorage?.removeItem(TOKEN_KEY);
      return;
    }
    if (token) await SecureStore.setItemAsync(TOKEN_KEY, token);
    else await SecureStore.deleteItemAsync(TOKEN_KEY);
  },
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public issues?: { path: string; message: string }[],
  ) {
    super(message);
  }
}

let currentToken: string | null = null;
export function setToken(token: string | null) {
  currentToken = token;
}

export async function request<T>(path: string, init: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  if (DEMO) {
    try {
      return (await demoRequest(init.method ?? (init.body || init.form ? "POST" : "GET"), path, init.body)) as T;
    } catch (e) {
      if (e instanceof DemoError) throw new ApiError(e.status, e.message);
      throw e;
    }
  }
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: init.method ?? (init.body || init.form ? "POST" : "GET"),
      headers: {
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(currentToken ? { Authorization: `Bearer ${currentToken}` } : {}),
      },
      body: init.form ?? (init.body ? JSON.stringify(init.body) : undefined),
    });
  } catch {
    throw new ApiError(0, "Can't reach Project X. Check your internet connection and try again.");
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const d = data as { error?: string; issues?: { path: string; message: string }[] } | null;
    throw new ApiError(res.status, d?.error ?? "Something went wrong. Please try again.", d?.issues);
  }
  return data as T;
}

// --- Types returned by the server -------------------------------------------

export interface Me {
  patient: {
    firstName: string;
    phone: string | null;
    timezone: string;
    reminderTime: string;
    channel: "app" | "phone";
    consentVoice: boolean;
    employer: string | null;
    practice: string | null;
  };
  case: { procedure: string; region: string; surgery_date: string; surgeon_name: string | null; facility: string | null };
  today: string;
}

export interface CurrentCheckin {
  checkin: { id: string; label: string; kind: string; date: string; postOpDay: number } | null;
  questions?: Question[];
  next?: { date: string; label: string } | null;
}

export interface ScheduleItem {
  id: string;
  label: string;
  kind: string;
  date: string;
  postOpDay: number;
  state: "upcoming" | "open" | "completed" | "missed";
}

export interface Scorecard {
  today: string;
  surgeryDate: string | null;
  compliance: { completed: number; due: number; rate: number | null; openNow: number; streak: number; totalScheduled: number };
  milestones: { type: string; label: string; achieved: boolean; notApplicable: boolean; achievedOn: string | null; postOpDay: number | null }[];
  pain: { date: string; postOpDay: number; value: number }[];
  promis: { date: string; label: string; raw: number }[];
  steps: { day: string; steps: number }[];
  next: { date: string; label: string } | null;
}

export interface ResponseItem {
  questionId: string;
  text: string;
  inputMode: "voice" | "text";
}

export interface Interpretation {
  answers: CheckinAnswers;
  missing: string[];
  method: "claude" | "rules";
}

export const api = {
  meta: () => request<{ features: { transcription: boolean; claudeExtraction: boolean; phoneCalls: boolean } }>("/api/meta"),
  enroll: (body: unknown) => request<{ token: string }>("/api/patient/enroll", { body }),
  me: () => request<Me>("/api/patient/me"),
  schedule: () => request<{ today: string; checkins: ScheduleItem[] }>("/api/patient/schedule"),
  current: () => request<CurrentCheckin>("/api/patient/checkins/current"),
  scorecard: () => request<Scorecard>("/api/patient/scorecard"),
  transcribe: (checkinId: string, questionId: string, uri: string, mimeType: string, webBlob?: Blob) => {
    const form = new FormData();
    form.append("questionId", questionId);
    if (webBlob) form.append("audio", webBlob, "answer.webm");
    else form.append("audio", { uri, name: "answer.m4a", type: mimeType } as unknown as Blob);
    return request<{ text: string }>(`/api/patient/checkins/${checkinId}/transcribe`, { form });
  },
  interpret: (checkinId: string, responses: ResponseItem[]) => request<Interpretation>(`/api/patient/checkins/${checkinId}/interpret`, { body: { responses } }),
  complete: (checkinId: string, responses: ResponseItem[], answers: CheckinAnswers, extractionMethod: string) =>
    request<{ milestonesRecorded: string[]; scorecard: Scorecard }>(`/api/patient/checkins/${checkinId}/complete`, {
      body: { responses, answers, extractionMethod },
    }),
  activity: (days: { date: string; steps: number; source: string }[]) => request<{ saved: number }>("/api/patient/activity", { body: { days } }),
  settings: (body: Record<string, unknown>) => request<{ ok: true }>("/api/patient/settings", { method: "PATCH", body }),
  consent: (body: Record<string, boolean>) => request<{ ok: true }>("/api/patient/consent", { method: "PATCH", body }),
  deleteAccount: () => request<{ deleted: true }>("/api/patient/me", { method: "DELETE" }),
};
