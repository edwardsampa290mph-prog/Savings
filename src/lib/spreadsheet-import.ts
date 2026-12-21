import { round2, toISODate } from "./utils";

export type ImportedRow = {
  date: string;
  deposit: number | null;
  bankBalance: number | null;
  notes: string;
};

export type ParsedSheet = {
  fileName: string;
  sheetName: string;
  rows: ImportedRow[];
  skipped: number;
  columns: { date: string; deposit: string | null; bank: string | null; notes: string | null };
};

type Cell = string | number | boolean | Date | null | undefined;

const DATE_KEYS = ["date", "day", "dated", "transaction date", "deposit date"];
const DEPOSIT_KEYS = ["deposit", "deposits", "amount", "saved", "savings", "daily deposit", "amount deposited", "contribution"];
const BANK_KEYS = ["bank balance", "balance", "bank", "account balance", "closing balance", "total balance"];
const NOTES_KEYS = ["notes", "note", "status", "remarks", "remark", "comment", "comments", "description"];

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function norm(v: Cell): string {
  return String(v ?? "")
    .toLowerCase()
    .replace(/[^a-z ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchScore(header: string, keys: string[]): number {
  if (!header) return 0;
  if (keys.includes(header)) return 3;
  if (keys.some((k) => header.startsWith(k) || header.endsWith(k))) return 2;
  if (keys.some((k) => header.includes(k))) return 1;
  return 0;
}

function pickColumn(headers: string[], keys: string[], taken: Set<number>): number {
  let best = -1;
  let bestScore = 0;
  headers.forEach((h, i) => {
    if (taken.has(i)) return;
    const s = matchScore(h, keys);
    if (s > bestScore) {
      best = i;
      bestScore = s;
    }
  });
  return best;
}

function validISO(y: number, m: number, d: number): string | null {
  if (!(y > 1900 && y < 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const date = new Date(y, m - 1, d);
  if (date.getMonth() !== m - 1) return null;
  return toISODate(date);
}

/** Excel serial date (days since 1899-12-30). */
function fromSerial(n: number): string | null {
  if (!(n > 20000 && n < 120000)) return null;
  const ms = Math.round((n - 25569) * 86400 * 1000);
  const d = new Date(ms);
  return validISO(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function parseDateCell(v: Cell): string | null {
  if (v == null || v === "") return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    // SheetJS returns dates at local midnight-ish; add 12h guard against DST/timezone drift.
    const d = new Date(v.getTime() + 12 * 3600 * 1000);
    return validISO(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }
  if (typeof v === "number") return fromSerial(v);
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return validISO(+m[1], +m[2], +m[3]);
  // Day-first (Zambia / UK style): 29/07/2026
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    let d = +m[1];
    let mo = +m[2];
    if (mo > 12 && d <= 12) [d, mo] = [mo, d];
    return validISO(y, mo, d);
  }
  // 29 Jul 2026 / 29-July-2026 / Wednesday, 29 July 2026
  m = s.match(/(\d{1,2})(?:st|nd|rd|th)?[\s\-/,]+([A-Za-z]{3,})[\s\-/,]+(\d{4})/);
  if (m) {
    const mo = MONTHS[m[2].slice(0, 4).toLowerCase()] ?? MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (mo) return validISO(+m[3], mo, +m[1]);
  }
  // July 29, 2026
  m = s.match(/([A-Za-z]{3,})[\s\-/.]+(\d{1,2})(?:st|nd|rd|th)?,?[\s\-/]+(\d{4})/);
  if (m) {
    const mo = MONTHS[m[1].slice(0, 4).toLowerCase()] ?? MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (mo) return validISO(+m[3], mo, +m[2]);
  }
  if (/^\d+(\.\d+)?$/.test(s)) return fromSerial(Number(s));
  return null;
}

export function parseMoneyCell(v: Cell): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? round2(v) : null;
  if (typeof v === "boolean" || v instanceof Date) return null;
  const s = String(v).trim();
  if (!s || s === "-" || s === "—") return null;
  const negative = /^\(.*\)$/.test(s) || /^[-−]/.test(s);
  const cleaned = s.replace(/[^0-9.]/g, "");
  if (!cleaned || cleaned === ".") return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  return round2(negative ? -n : n);
}

function findHeaderRow(grid: Cell[][]): number {
  const limit = Math.min(grid.length, 25);
  for (let r = 0; r < limit; r++) {
    const headers = (grid[r] ?? []).map(norm);
    if (pickColumn(headers, DATE_KEYS, new Set()) >= 0) {
      const hasValue =
        pickColumn(headers, DEPOSIT_KEYS, new Set()) >= 0 || pickColumn(headers, BANK_KEYS, new Set()) >= 0;
      if (hasValue) return r;
    }
  }
  return -1;
}

function parseGrid(grid: Cell[][]): Omit<ParsedSheet, "fileName" | "sheetName"> | null {
  const headerRow = findHeaderRow(grid);
  if (headerRow < 0) return null;
  const raw = grid[headerRow] ?? [];
  const headers = raw.map(norm);
  const taken = new Set<number>();
  const dateCol = pickColumn(headers, DATE_KEYS, taken);
  taken.add(dateCol);
  // Bank balance first so "balance" never gets grabbed as the deposit.
  const bankCol = pickColumn(headers, BANK_KEYS, taken);
  if (bankCol >= 0) taken.add(bankCol);
  const depositCol = pickColumn(headers, DEPOSIT_KEYS, taken);
  if (depositCol >= 0) taken.add(depositCol);
  const notesCol = pickColumn(headers, NOTES_KEYS, taken);

  const byDate = new Map<string, ImportedRow>();
  let skipped = 0;
  for (let r = headerRow + 1; r < grid.length; r++) {
    const row = grid[r] ?? [];
    if (row.every((c) => c == null || c === "")) continue;
    const date = parseDateCell(row[dateCol]);
    if (!date) {
      skipped += 1;
      continue;
    }
    const deposit = depositCol >= 0 ? parseMoneyCell(row[depositCol]) : null;
    const bankBalance = bankCol >= 0 ? parseMoneyCell(row[bankCol]) : null;
    const notesRaw = notesCol >= 0 ? String(row[notesCol] ?? "").trim() : "";
    if (deposit == null && bankBalance == null && !notesRaw) {
      // A date with nothing filled in yet — leave the day blank.
      continue;
    }
    const finalDeposit = deposit ?? (/no deposit/i.test(notesRaw) ? 0 : null);
    byDate.set(date, {
      date,
      deposit: finalDeposit,
      bankBalance,
      notes:
        notesRaw ||
        (finalDeposit == null ? "" : finalDeposit > 0 ? "Deposited Successfully" : "No Deposit Made"),
    });
  }
  const rows = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  return {
    rows,
    skipped,
    columns: {
      date: String(raw[dateCol] ?? "Date"),
      deposit: depositCol >= 0 ? String(raw[depositCol]) : null,
      bank: bankCol >= 0 ? String(raw[bankCol]) : null,
      notes: notesCol >= 0 ? String(raw[notesCol]) : null,
    },
  };
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedSheet> {
  const XLSX = await import("xlsx");
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: "array", cellDates: true });
  let best: ParsedSheet | null = null;
  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const grid = XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: null, blankrows: false });
    const parsed = parseGrid(grid);
    if (parsed && (!best || parsed.rows.length > best.rows.length)) {
      best = { fileName: file.name, sheetName, ...parsed };
    }
  }
  if (!best) {
    throw new Error(
      "Couldn’t find a Date column next to a Deposit or Bank Balance column. Check the sheet has a header row.",
    );
  }
  if (best.rows.length === 0) {
    throw new Error("The sheet has dates but no filled-in deposits or balances yet.");
  }
  return best;
}
