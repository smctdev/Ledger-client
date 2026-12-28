"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { formatDate } from "@/lib/formatDate";

// ADJUST: replace apiGet / apiPost with your apiService (base URL, auth header)
const API = process.env.NEXT_PUBLIC_API_URL ?? "";

async function apiGet(path: string, params?: Record<string, string>) {
  const qs = new URLSearchParams(
    Object.entries(params ?? {}).filter(([, v]) => v !== "")
  ).toString();
  const res = await fetch(`${API}/${path}${qs ? `?${qs}` : ""}`, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
}

async function apiPost(path: string, body: Record<string, string>) {
  const res = await fetch(`${API}/${path}`, {
    method: "POST",
    credentials: "include",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message ?? `Request failed (${res.status})`);
  return data;
}

type Opt = { id: number; name: string };
type Row = Record<string, string | number>;

const money = (v: unknown) =>
  v == null || Number(v) === 0
    ? "-"
    : Number(v).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const COLS: { key: string; label: string; num?: boolean }[] = [
  { key: "so_internal_id", label: "SO Internal ID" },
  { key: "so_number", label: "SO#" },
  { key: "customer_name", label: "Customer Name" },
  { key: "purchase_date", label: "Date of Purchase" },
  { key: "item", label: "Item" },
  { key: "item_class", label: "Item Class" },
  { key: "location", label: "Location" },
  { key: "total_accounts_receivable", label: "Total Accounts Receivable", num: true },
  { key: "downpayment", label: "Downpayment", num: true },
  { key: "first_due_date", label: "First Due Date" },
  { key: "term", label: "Term" },
  { key: "beginning_balance", label: "Beginning Balance", num: true },
  { key: "payments", label: "Payments", num: true },
  { key: "advance_payments", label: "Advance Payments", num: true },
  { key: "ending_balance", label: "Ending Balance", num: true },
  { key: "not_yet_due", label: "Not Yet Due", num: true },
  { key: "due_next_month", label: "Due Next Month", num: true },
  { key: "due_this_month", label: "Due This Month", num: true },
  { key: "overdue", label: "Overdue", num: true },
  { key: "past_due", label: "Past Due", num: true },
  { key: "penalty", label: "Penalty", num: true },
  { key: "total_collectibles", label: "Total Collectibles", num: true },
  { key: "total_collectibles_with_penalty", label: "Total Collectibles w/ Penalty", num: true },
];

// columns that have a total in the footer
const TOTAL_KEYS = new Set([
  "beginning_balance", "payments", "advance_payments", "ending_balance", "not_yet_due",
  "due_next_month", "due_this_month", "overdue", "past_due", "penalty", "total_collectibles","total_collectibles_with_penalty"
]);

// the SO# opens the ledger of the account: <LEDGER_BASE_PATH>/<installment id>
const LEDGER_BASE_PATH = "/admin/account-ledger";

const LOCKED_COLS = ["so_number"]; // always visible, so every row can be identified
const HIDDEN_KEY = "aging-hidden-columns";

export default function AgingReportPage() {
  const now = new Date();
  const [month, setMonth] = useState(
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
  );
  const [locationId, setLocationId] = useState("");
  const [itemClassId, setItemClassId] = useState("");
  const [collectorId, setCollectorId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const [opts, setOpts] = useState<{ locations: Opt[]; item_classes: Opt[]; collectors: Opt[] }>({
    locations: [],
    item_classes: [],
    collectors: [],
  });
  const [rows, setRows] = useState<Row[]>([]);
  const [totals, setTotals] = useState<Row | null>(null);
  const [lastPage, setLastPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [lastComputed, setLastComputed] = useState("");
  const [batchId, setBatchId] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  // the table stays hidden until the user clicks Sync (and the sync finishes)
  const [loaded, setLoaded] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const generating = batchId !== null;
  const [confirmOpen, setConfirmOpen] = useState(false);

  // which columns are hidden (remembered in this browser)
  const [hidden, setHidden] = useState<string[]>([]);
  const [colsOpen, setColsOpen] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(HIDDEN_KEY);
      if (saved) setHidden(JSON.parse(saved));
    } catch {}
  }, []);

  const updateHidden = (next: string[]) => {
    setHidden(next);
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
    } catch {}
  };

  const toggleCol = (key: string) =>
    updateHidden(hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key]);

  const visibleCols = COLS.filter((c) => !hidden.includes(c.key));
  // footer: the label spans the visible columns before the first column that has a total
  const firstTotalIdx = visibleCols.findIndex((c) => TOTAL_KEYS.has(c.key));
  const labelSpan = firstTotalIdx === -1 ? visibleCols.length : Math.max(firstTotalIdx, 1);

  useEffect(() => {
    apiGet("aging-report/filters").then(setOpts).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    // nothing is loaded until a location is selected and Sync has been done
    if (!locationId || !loaded) {
      setRows([]);
      setTotals(null);
      setLastComputed("");
      setLastPage(1);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await apiGet("aging-report", {
        month,
        location_id: locationId,
        item_class_id: itemClassId,
        collector_id: collectorId,
        search,
        page: String(page),
      });
      setRows(data.rows.data);
      setLastPage(data.rows.last_page);
      setTotals(data.totals);
      setLastComputed(data.last_computed_at ?? "");
    } catch (e: any) {
      setError(e.message ?? "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [month, locationId, itemClassId, collectorId, search, page, loaded, refreshKey]);

  useEffect(() => {
    load();
  }, [load]);

  // changing month / location / item class / collector hides the table again until the next Sync
  useEffect(() => {
    setLoaded(false);
    setInfo("");
  }, [month, locationId, itemClassId, collectorId]);

  // any filter change goes back to page 1
  const onFilter = (fn: () => void) => {
    fn();
    setPage(1);
  };

  // admin only (the backend returns 403 for everyone else)
  const generate = async () => {
    setConfirmOpen(false);
    setError("");
    setInfo("");
    setProgress(0);
    try {
      // sync exactly what the filters show
      const body: Record<string, string> = { month };
      if (locationId) body.location_id = locationId;
      if (itemClassId) body.item_class_id = itemClassId;
      if (collectorId) body.collector_id = collectorId;
      if (search) body.search = search;
      const res = await apiPost("aging-report/generate", body);
      setBatchId(res.batch_id);
    } catch (e: any) {
      setError(e.message ?? "Failed to start");
    }
  };

  // poll the batch every 2 seconds until it is finished
  useEffect(() => {
    if (!batchId) return;
    let stopped = false;

    const tick = async () => {
      try {
        const s = await apiGet(`aging-report/generate/${batchId}`);
        if (stopped) return;
        setProgress(s.progress);
        if (s.finished) {
          setBatchId(null);
          setInfo(
            s.failed_jobs > 0
              ? `Finished with ${s.failed_jobs} failed job(s). Check the Laravel log, then compute again.`
              : "Done."
          );
          setLoaded(true);
          setRefreshKey((k) => k + 1);
        }
      } catch (e: any) {
        if (!stopped) {
          setBatchId(null);
          setError(e.message ?? "Lost track of the computation");
        }
      }
    };

    const timer = setInterval(tick, 2000);
    tick();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [batchId]);

  return (
    <div className="p-4">
      <h1 className="text-sm font-semibold mb-3">Aging Summary Detailed</h1>

      <div className="flex flex-wrap items-center gap-2 mb-3 text-sm">
        <input
          type="month"
          value={month}
          onChange={(e) => onFilter(() => setMonth(e.target.value))}
          className="border rounded px-2 py-1"
        />
        <select
          value={locationId}
          onChange={(e) => onFilter(() => setLocationId(e.target.value))}
          className="border rounded px-2 py-1 w-56"
        >
          <option value="" disabled>Select a location</option>
          {opts.locations.map((o) => (
            <option key={o.id} value={o.id}>{o.name}</option>
          ))}
        </select>
        <select
          value={itemClassId}
          onChange={(e) => onFilter(() => setItemClassId(e.target.value))}
          className="border rounded px-2 py-1 w-44"
        >
          <option value="">All item classes</option>
          {opts.item_classes.map((o) => (
            <option key={o.id} value={o.id}>{o.name}</option>
          ))}
        </select>
        <select
          value={collectorId}
          onChange={(e) => onFilter(() => setCollectorId(e.target.value))}
          className="border rounded px-2 py-1 w-44"
        >
          <option value="">All collectors</option>
          {opts.collectors.map((o) => (
            <option key={o.id} value={o.id}>{o.name}</option>
          ))}
        </select>
        <input
          placeholder="Search SO# or customer"
          value={search}
          onChange={(e) => onFilter(() => setSearch(e.target.value))}
          className="border rounded px-2 py-1 w-56"
        />

        {/* Sync first, then Columns, right beside the search box */}
        <button
          onClick={() => setConfirmOpen(true)}
          disabled={generating || !locationId}
          title={locationId ? "Sync the accounts that match the current filters" : "Select a location first"}
          className="border border-blue-600 bg-blue-600 text-white rounded px-4 py-1 disabled:opacity-40 cursor-pointer"
        >
          {generating ? `Syncing… ${progress}%` : "Sync"}
        </button>

        <div className="relative">
          <button
            onClick={() => setColsOpen((o) => !o)}
            className="border rounded px-3 py-1"
          >
            Columns ▾
          </button>
          {colsOpen && (
            <div className="absolute right-0 top-full mt-1 z-20 w-64 max-h-96 overflow-y-auto bg-white border rounded shadow p-2">
              <div className="flex justify-between mb-1 text-sm">
                <button className="text-blue-600 cursor-pointer" onClick={() => updateHidden([])}>Show all</button>
                <button className="text-gray-600 cursor-pointer" onClick={() => setColsOpen(false)}>Close</button>
              </div>
              {COLS.map((c) => (
                <label key={c.key} className="flex items-center gap-2 py-0.5 text-sm">
                  <input
                    type="checkbox"
                    checked={!hidden.includes(c.key)}
                    disabled={LOCKED_COLS.includes(c.key)}
                    onChange={() => toggleCol(c.key)}
                  />
                  {c.label}
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      {loaded && (
      <p className="text-sm text-gray-600 mb-2">
        Last computed: {lastComputed ? new Date(lastComputed.replace(" ", "T")).toLocaleString() : "not yet computed"}
      </p>
      )}

      {generating && (
        <div className="h-2 bg-gray-200 rounded mb-2 overflow-hidden">
          <div className="h-2 bg-blue-600" style={{ width: `${progress}%` }} />
        </div>
      )}

      {error && <p className="text-red-600 mb-2">{error}</p>}
      {info && <p className="text-green-700 mb-2">{info}</p>}

      {!loaded ? (
        <div className="border rounded bg-white text-center text-gray-500 py-16">
          {locationId
            ? "Click “Sync” to compute and show the aging report."
            : "Select a location, then click “Sync”."}
        </div>
      ) : (
      <>
      <div className="overflow-x-auto border rounded">
        <table className="min-w-full text-xs bg-white">
          <thead className="bg-gray-100 sticky top-0">
            <tr>
              {visibleCols.map((c) => (
                <th
                  key={c.key}
                  className={`px-2 py-2 whitespace-nowrap ${c.num ? "text-right" : "text-left"}`}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.so_number}-${i}`} className="border-t hover:bg-gray-50">
                {visibleCols.map((c) => (
                  <td
                    key={c.key}
                    className={`px-2 py-1 whitespace-nowrap ${c.num ? "text-right tabular-nums" : ""}`}
                  >
                    {c.key === "so_number" && r.installment_id ? (
                      <Link
                        href={`${LEDGER_BASE_PATH}/${r.installment_id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-black hover:text-blue-600 inline-flex"
                        title="Open the ledger of this account"
                      >
                        {String(r[c.key] ?? "")}
                      </Link>
                    ) : c.num ? (
                      money(r[c.key])
                    ) : ["purchase_date", "first_due_date"].includes(c.key) && r[c.key] ? (
                      formatDate(String(r[c.key]))
                    ) : (
                      String(r[c.key] ?? "")
                    )}
                                      </td>
                ))}
              </tr>
            ))}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={visibleCols.length} className="p-4 text-center text-gray-500">
                  {locationId
                    ? "No snapshot for this month and filters. Use “Sync” if it has not been computed yet."
                    : "Select a location to view the aging report."}
                </td>
              </tr>
            )}
          </tbody>
          {totals && rows.length > 0 && (
            <tfoot className="bg-gray-100 font-semibold">
              <tr className="border-t-2">
                <td className="px-2 py-2" colSpan={labelSpan}>
                  Total ({String(totals.accounts)} accounts, all pages)
                </td>
                {firstTotalIdx !== -1 &&
                  visibleCols.slice(labelSpan).map((c) => (
                    <td key={c.key} className="px-2 py-2 text-right tabular-nums">
                      {TOTAL_KEYS.has(c.key) ? money(totals[c.key]) : ""}
                    </td>
                  ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <div className="flex items-center gap-2 mt-3 text-sm">
        <button
          disabled={page <= 1 || loading}
          onClick={() => setPage((p) => p - 1)}
          className="border rounded px-3 py-1 disabled:opacity-40 cursor-pointer"
        >
          Prev
        </button>
        <span>Page {page} of {lastPage}</span>
        <button
          disabled={page >= lastPage || loading}
          onClick={() => setPage((p) => p + 1)}
          className="border rounded px-3 py-1 disabled:opacity-40 cursor-pointer"
        >
          Next
        </button>
        {loading && <span className="text-gray-500">Loading…</span>}
      </div>
      </>
      )}
      {confirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setConfirmOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white rounded-lg shadow-xl w-full max-w-md p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-semibold mb-2">Sync aging report</h2>
            <p className="text-sm text-gray-600 mb-3">
              This computes the accounts below in the background and may take a while.
            </p>

            <dl className="text-sm border rounded divide-y mb-4">
              <div className="flex justify-between px-3 py-1.5">
                <dt className="text-gray-500">Month</dt>
                <dd className="font-medium">{month}</dd>
              </div>
              <div className="flex justify-between px-3 py-1.5">
                <dt className="text-gray-500">Location</dt>
                <dd className="font-medium">
                  {opts.locations.find((o) => String(o.id) === locationId)?.name ?? "All"}
                </dd>
              </div>
              <div className="flex justify-between px-3 py-1.5">
                <dt className="text-gray-500">Item class</dt>
                <dd className="font-medium">{itemClassId || "All"}</dd>
              </div>
              <div className="flex justify-between px-3 py-1.5">
                <dt className="text-gray-500">Collector</dt>
                <dd className="font-medium">{collectorId || "All"}</dd>
              </div>
              {search && (
                <div className="flex justify-between px-3 py-1.5">
                  <dt className="text-gray-500">Search</dt>
                  <dd className="font-medium">{search}</dd>
                </div>
              )}
            </dl>

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmOpen(false)}
                className="border rounded px-4 py-1"
              >
                Cancel
              </button>
              <button
                onClick={generate}
                className="border border-blue-600 bg-blue-600 text-white rounded px-4 py-1"
              >
                Sync
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}