/** Case record options from the spec. "other" keeps free text in the matching *_other field. */
export const PROCEDURES = ["fusion", "decompression", "discectomy", "laminectomy", "disc_replacement", "other"] as const;
export const REGIONS = ["cervical", "thoracic", "lumbar"] as const;
export const EXTENT = ["total", "partial", "unknown"] as const;
export const TECHNIQUE = ["open", "minimally_invasive", "unknown"] as const;
export const APPROACHES = ["anterior", "posterior", "lateral", "unknown"] as const;
export const CHANNELS = ["app", "phone"] as const;

export type Procedure = (typeof PROCEDURES)[number];
export type Region = (typeof REGIONS)[number];
export type Extent = (typeof EXTENT)[number];
export type Technique = (typeof TECHNIQUE)[number];
export type Approach = (typeof APPROACHES)[number];
export type Channel = (typeof CHANNELS)[number];

export const LABELS: Record<string, string> = {
  fusion: "Fusion",
  decompression: "Decompression",
  discectomy: "Discectomy",
  laminectomy: "Laminectomy",
  disc_replacement: "Disc replacement",
  other: "Other",
  cervical: "Cervical (neck)",
  thoracic: "Thoracic (mid back)",
  lumbar: "Lumbar (low back)",
  total: "Total",
  partial: "Partial",
  open: "Open",
  minimally_invasive: "Minimally invasive",
  anterior: "Anterior (front)",
  posterior: "Posterior (back)",
  lateral: "Lateral (side)",
  unknown: "Not sure",
  app: "App",
  phone: "Phone call",
};

export function label(value: string | null | undefined): string {
  if (!value) return "Not recorded";
  return LABELS[value] ?? value;
}

/** Spine levels for pickers, top to bottom. */
export const SPINE_LEVELS = [
  "C1", "C2", "C3", "C4", "C5", "C6", "C7",
  "T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8", "T9", "T10", "T11", "T12",
  "L1", "L2", "L3", "L4", "L5", "S1",
] as const;

/** Number of motion segments between two levels, such as L4 to S1 = 2. */
export function levelCount(from: string, to: string): number | null {
  const a = SPINE_LEVELS.indexOf(from as (typeof SPINE_LEVELS)[number]);
  const b = SPINE_LEVELS.indexOf(to as (typeof SPINE_LEVELS)[number]);
  if (a < 0 || b < 0) return null;
  return Math.max(1, Math.abs(b - a));
}

export const CONSENT_VERSION = "2026-12-19.test-mvp";
