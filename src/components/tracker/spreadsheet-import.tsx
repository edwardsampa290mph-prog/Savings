import { useMemo, useRef, useState } from "react";
import { FileSpreadsheet, FileDown, Loader2, UploadCloud, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useTracker } from "@/lib/store";
import type { ImportMode } from "@/lib/store";
import { playFeedback } from "@/lib/feedback";
import { parseSpreadsheetFile, type ParsedSheet } from "@/lib/spreadsheet-import";
import { cn, formatDay, formatK, todayISO } from "@/lib/utils";

const ACCEPT =
  ".xlsx,.xls,.xlsm,.ods,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv";

export function SpreadsheetImport() {
  const days = useTracker((s) => s.days);
  const cycle = useTracker((s) => s.cycle);
  const importSpreadsheet = useTracker((s) => s.importSpreadsheet);
  const theme = useTracker((s) => s.theme);
  const soundOn = useTracker((s) => s.soundOn);
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [parsed, setParsed] = useState<ParsedSheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<ImportMode>("fill");

  const preview = useMemo(() => {
    if (!parsed) return null;
    const map = new Map(days.map((d) => [d.date, d]));
    let blanks = 0;
    let conflicts = 0;
    let outOfRange = 0;
    let total = 0;
    for (const row of parsed.rows) {
      const day = map.get(row.date);
      if (!day) {
        outOfRange += 1;
        continue;
      }
      if (row.deposit != null) total += row.deposit;
      if (day.deposit == null && row.deposit != null) blanks += 1;
      else if (
        (day.deposit != null && row.deposit != null && day.deposit !== row.deposit) ||
        (day.bankBalance != null && row.bankBalance != null && day.bankBalance !== row.bankBalance)
      )
        conflicts += 1;
    }
    const first = parsed.rows[0]?.date;
    const last = parsed.rows[parsed.rows.length - 1]?.date;
    return { blanks, conflicts, outOfRange, total, first, last };
  }, [parsed, days]);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    setParsed(null);
    try {
      const result = await parseSpreadsheetFile(file);
      setParsed(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t read that spreadsheet.");
    } finally {
      setBusy(false);
    }
  }

  function apply() {
    if (!parsed) return;
    const result = importSpreadsheet(parsed.rows, mode);
    if (result.updatedFields === 0) {
      toast("Everything already matched — nothing to fill in.");
    } else {
      if (soundOn) playFeedback("deposit", theme);
      toast.success(
        `Filled ${result.filledDays} blank day${result.filledDays === 1 ? "" : "s"} · ${result.updatedFields} field${
          result.updatedFields === 1 ? "" : "s"
        } updated from ${parsed.fileName}.`,
      );
    }
    setParsed(null);
  }

  async function downloadTemplate() {
    const XLSX = await import("xlsx");
    const today = todayISO();
    const rows = days
      .filter((d) => d.date <= cycle.endDate)
      .map((d) => ({
        Date: d.date,
        Deposit: d.deposit ?? "",
        "Bank Balance": d.bankBalance ?? "",
        Notes: d.notes,
      }));
    const ws = XLSX.utils.json_to_sheet(rows, { header: ["Date", "Deposit", "Bank Balance", "Notes"] });
    ws["!cols"] = [{ wch: 12 }, { wch: 10 }, { wch: 14 }, { wch: 26 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Savings");
    XLSX.writeFile(wb, `k10-daily-sheet-${today}.xlsx`);
  }

  return (
    <section
      id="spreadsheet-upload"
      className="live-card relative overflow-hidden rounded-2xl bg-panel p-5 shadow-[var(--shadow-border)] sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] tracking-[0.18em] text-haze uppercase">Second way to log</p>
          <h2 className="mt-1 font-display text-2xl tracking-tight text-paper">Upload your spreadsheet</h2>
          <p className="mt-1 max-w-xl text-sm text-mist">
            Drop in your Excel sheet and every matching day fills itself in — deposits, bank balance and notes. No
            more typing each day by hand.
          </p>
        </div>
        <Button type="button" variant="ghost" size="sm" className="h-9 text-mist" onClick={() => void downloadTemplate()}>
          <FileDown className="size-4" />
          Get template
        </Button>
      </div>

      {!parsed ? (
        <div
          role="button"
          tabIndex={0}
          aria-label="Choose a spreadsheet to upload"
          onClick={() => fileRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handleFile(e.dataTransfer.files?.[0]);
          }}
          className={cn(
            "upload-zone mt-5 flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong px-4 py-8 text-center transition-[border-color,background-color] duration-200",
            dragging ? "border-sage bg-sage-dim" : "hover:border-sage/70 hover:bg-panel-2",
          )}
        >
          {busy ? (
            <Loader2 className="size-7 animate-spin text-sage" />
          ) : (
            <UploadCloud className={cn("size-8 text-sage transition-transform", dragging && "-translate-y-1")} />
          )}
          <p className="text-sm font-medium text-paper">
            {busy ? "Reading your sheet…" : dragging ? "Let go to upload" : "Drag your Excel file here, or tap to choose"}
          </p>
          <p className="text-[12px] text-haze">.xlsx, .xls, .ods or .csv · needs a Date column plus Deposit and/or Bank Balance</p>
        </div>
      ) : null}

      <input
        ref={fileRef}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          void handleFile(f);
        }}
      />

      {error ? (
        <p role="alert" className="mt-3 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      ) : null}

      {parsed && preview ? (
        <div className="mt-5 grid gap-4">
          <div className="flex items-start gap-3 rounded-xl bg-panel-2 p-4">
            <FileSpreadsheet className="mt-0.5 size-5 shrink-0 text-sage" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-paper">{parsed.fileName}</p>
              <p className="text-[12px] text-mist">
                Sheet “{parsed.sheetName}” · {parsed.rows.length} filled row{parsed.rows.length === 1 ? "" : "s"}
                {preview.first && preview.last
                  ? ` · ${formatDay(preview.first, "short")} → ${formatDay(preview.last, "short")}`
                  : ""}
              </p>
              <p className="mt-1 text-[12px] text-haze">
                Matched columns: {parsed.columns.date}
                {parsed.columns.deposit ? ` · ${parsed.columns.deposit}` : ""}
                {parsed.columns.bank ? ` · ${parsed.columns.bank}` : ""}
                {parsed.columns.notes ? ` · ${parsed.columns.notes}` : ""}
              </p>
            </div>
            <button
              type="button"
              aria-label="Cancel upload"
              className="grid size-8 place-items-center rounded-full text-mist hover:bg-panel hover:text-paper"
              onClick={() => setParsed(null)}
            >
              <X className="size-4" />
            </button>
          </div>

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Blank days to fill" value={String(preview.blanks)} accent />
            <Stat label="Differ from app" value={String(preview.conflicts)} />
            <Stat label="Deposits in sheet" value={formatK(preview.total)} />
            <Stat label="Outside this cycle" value={String(preview.outOfRange + parsed.skipped)} />
          </dl>

          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-2 text-[11px] tracking-[0.16em] text-haze uppercase">When a day already has data</legend>
            <ModeOption
              active={mode === "fill"}
              onClick={() => setMode("fill")}
              title="Only fill blanks"
              body="Keep what’s already logged; just fill the empty days and spaces."
            />
            <ModeOption
              active={mode === "overwrite"}
              onClick={() => setMode("overwrite")}
              title="Spreadsheet wins"
              body="Replace app values with whatever the sheet says."
            />
          </fieldset>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => setParsed(null)}>
              Cancel
            </Button>
            <Button type="button" onClick={apply} className="live-glow">
              Fill in my tracker
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-xl bg-ink-2 px-3 py-2.5 shadow-[var(--shadow-border)]">
      <dt className="text-[11px] text-haze">{label}</dt>
      <dd className={cn("mt-0.5 font-display text-xl tabular-nums", accent ? "text-sage-2" : "text-paper")}>{value}</dd>
    </div>
  );
}

function ModeOption({
  active,
  onClick,
  title,
  body,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  body: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className={cn(
        "rounded-xl px-4 py-3 text-left transition-[background-color,box-shadow] duration-150",
        active ? "bg-sage-dim shadow-[0_0_0_1px_var(--color-sage)]" : "bg-panel-2 hover:shadow-[var(--shadow-border-hover)]",
      )}
    >
      <span className="block text-sm font-medium text-paper">{title}</span>
      <span className="mt-0.5 block text-[12px] text-mist">{body}</span>
    </button>
  );
}
