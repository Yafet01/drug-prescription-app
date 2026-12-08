export type Role = "admin" | "staff";
export type User = { id: number; username: string; role: Role };
export type Medicine = { name: string; diseases: string[]; packets: number; records: number; disease_packets: Record<string, number> };
export type Point = { month: string; packets: number; forecast: boolean; wet?: boolean; between?: boolean }; // between: estimated month before now
export type Forecast = { medicine: string; history: Point[]; between: Point[]; forecast: Point[]; buffer: number[]; changed: "up" | "down" | "" }; // buffer: safety margin for the first 1 to 6 months, empty when the medicine is too new
export type Rec = {
  id: number;
  patient: string;
  medicine: string;
  disease: string;
  variety: string;
  packets: number;
  date: string;
  season: "Wet" | "Dry";
};
export type ModelInfo = {
  chosen: string;
  uses_season: boolean;
  cutoffs: string;
  n_cutoffs: number;
  horizon: number;
  forecasts_scored: number;
  data_range: string;
  mean_monthly_packets: number;
  mae: Record<string, number>;
  mae_by_horizon: Record<string, number[]>;
  season_factors: { true: number; false: number } | null;
  inputs: number[];
  wet_months: number[];
};

export type WhatIf = { medicine: string; month: number; wet: boolean; recent: Record<number, number> };

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  // a sign-in that ran out while the page was open: App shows the sign-in form again
  if (res.status === 401 && path !== "/me" && path !== "/login") dispatchEvent(new Event("signed-out"));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  medicines: () => call<Medicine[]>("GET", "/medicines"),
  forecast: (medicine: string, months: number) =>
    call<Forecast>("GET", `/forecast?medicine=${encodeURIComponent(medicine)}&months=${months}`),
  model: () => call<ModelInfo>("GET", "/model"),
  predict: (q: WhatIf) => call<{ packets: number }>("POST", "/predict", q),
  me: () => call<User>("GET", "/me"),
  login: (username: string, password: string) => call<User>("POST", "/login", { username, password }),
  logout: () => call<void>("POST", "/logout"),
  records: (medicine: string, limit: number, offset: number) =>
    call<{ records: Rec[]; total: number }>(
      "GET",
      `/records?medicine=${encodeURIComponent(medicine)}&limit=${limit}&offset=${offset}`,
    ),
  addRecord: (r: Omit<Rec, "id">) => call<Rec>("POST", "/records", r),
  updateRecord: (r: Rec) => {
    const { id, ...body } = r;
    return call<Rec>("PUT", `/records/${id}`, body);
  },
  deleteRecord: (id: number) => call<void>("DELETE", `/records/${id}`),
  users: () => call<User[]>("GET", "/users"),
  createUser: (username: string, password: string, role: Role) =>
    call<User>("POST", "/users", { username, password, role }),
  deleteUser: (id: number) => call<void>("DELETE", `/users/${id}`),
};

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The current month as YYYY-MM. */
export const thisMonth = () => new Date().toLocaleDateString("en-CA").slice(0, 7);
export const addMonths = (ym: string, n: number) => {
  const at = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`;
};
/** "2024-05" -> "May 2024" */
export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
export const shortMonth = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1];
/** Short axis ticks: 2,000,000 becomes 2M, so big figures fit beside the chart. */
export const axisLabel = (n: number) => n.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 });
export const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: Math.abs(n) >= 1000 ? 0 : 1 });

/** Text is quoted, and a leading = is defused because spreadsheets run it. */
export function downloadCsv(filename: string, rows: (string | number)[][]) {
  const cell = (v: string | number) => (typeof v === "number" ? v : `"${v.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`);
  const url = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv" }));
  Object.assign(document.createElement("a"), { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000); // revoking at once can cancel the download in some browsers
}

export const changeWarning = (changed: "up" | "down") =>
  `Demand has been much ${changed === "up" ? "higher" : "lower"} than expected lately. The forecast may not have caught up, so check it before ordering.`;

/** Categorical series colours in fixed order (validated for colour-blind separation on adjacent lines). */
export const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac"];
export const MAX_SERIES = SERIES.length;
