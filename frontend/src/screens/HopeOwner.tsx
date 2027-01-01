/* The Hope Heritage — Owner Executive 360° Dashboard (/kamra/owner-hope).
   Sunlit executive control center for Owners & Management with Full Control
   1-click drill-down into Front Office, Finance, Housekeeping & Maintenance,
   plus A4 Print and CSV Executive Report export. */

import { useCallback, useEffect, useMemo, useState } from "react"
import { useNavigate, useOutletContext } from "react-router-dom"
import {
  AlertTriangle,
  ArrowRight,
  BedDouble,
  Building2,
  ClipboardCheck,
  Crown,
  Download,
  History,
  Printer,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trees,
  TrendingUp,
  Wallet,
  Wrench,
} from "lucide-react"

import type { ShellContext } from "../AppShell"
import { Button } from "../components/ui/button"
import { Card } from "../components/ui/card"
import {
  getOwnerExecutiveDashboard,
  type OwnerExecutiveData,
  type OwnerPeriod,
  type RoomGroupBucket,
} from "../lib/hopeOwner"
import { serverError } from "../lib/resource"

const IDR = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
})
function fmtRp(n: number | undefined | null) {
  return IDR.format(Math.round(n || 0))
}

const AREA_STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  Ready: { label: "SIAP PAKAI", cls: "border-emerald-200 bg-emerald-50 text-emerald-800" },
  "Needs Cleaning": { label: "PERLU HK", cls: "border-amber-200 bg-amber-50 text-amber-900" },
  "Pending Verification": { label: "TUNGGU ACC FO", cls: "border-indigo-200 bg-indigo-50 text-indigo-800" },
  "In Event": { label: "ACARA AKTIF", cls: "border-sky-200 bg-sky-50 text-sky-800" },
  Maintenance: { label: "MAINTENANCE", cls: "border-rose-200 bg-rose-50 text-rose-800" },
}

function StackedRoomBar({ b }: { b: RoomGroupBucket }) {
  const tot = Math.max(1, b.total)
  const pct = (v: number) => `${Math.round((v / tot) * 100)}%`
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-zinc-900">{b.label}</span>
        <span className="text-zinc-600 tabular-nums">
          <strong>{b.occupied}</strong>/{b.total} terisi ({b.occupancy_pct}%)
        </span>
      </div>
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-zinc-100">
        {b.occupied > 0 && <div style={{ width: pct(b.occupied) }} className="bg-amber-500" title={`Occupied: ${b.occupied}`} />}
        {b.ready > 0 && <div style={{ width: pct(b.ready) }} className="bg-emerald-500" title={`Ready: ${b.ready}`} />}
        {b.pending_fo > 0 && <div style={{ width: pct(b.pending_fo) }} className="bg-indigo-400" title={`Tunggu ACC FO: ${b.pending_fo}`} />}
        {b.dirty > 0 && <div style={{ width: pct(b.dirty) }} className="bg-sky-400" title={`Dirty: ${b.dirty}`} />}
        {b.maintenance > 0 && <div style={{ width: pct(b.maintenance) }} className="bg-rose-500" title={`Maintenance: ${b.maintenance}`} />}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-zinc-500">
        <span>Terisi: {b.occupied}</span>
        <span className="text-emerald-700">Ready: {b.ready}</span>
        <span className="text-sky-700">Dirty: {b.dirty}</span>
        {b.pending_fo > 0 && <span className="text-indigo-700">Tunggu FO: {b.pending_fo}</span>}
        {b.maintenance > 0 && <span className="text-rose-700">Maint: {b.maintenance}</span>}
      </div>
    </div>
  )
}

function downloadOwnerCsv(d: OwnerExecutiveData) {
  const rows: string[][] = [
    ["Laporan Eksekutif Owner — The Hope Heritage"],
    ["Periode", d.period_label, `${d.from_date} s/d ${d.to_date}`],
    [],
    ["RINGKASAN OKUPANSI 78 KAMAR"],
    ["Total Kamar", String(d.occupancy.total)],
    ["Terisi (Occupied)", String(d.occupancy.occupied)],
    ["Okupansi (%)", `${d.occupancy.occupancy_pct}%`],
    ["Siap Jual (Ready)", String(d.occupancy.ready)],
    ["Kotor (Dirty)", String(d.occupancy.dirty)],
    ["Menunggu ACC FO", String(d.occupancy.pending_fo)],
    ["Maintenance (Out of Order)", String(d.occupancy.maintenance)],
    ["ADR (Rp)", String(d.occupancy.adr)],
    ["RevPAR (Rp)", String(d.occupancy.revpar)],
    [],
    ["RINGKASAN KEUANGAN & PB1 10%"],
    ["Omzet Kotor (Rp)", String(d.finance.gross_revenue)],
    ["Pendapatan Kamar (Rp)", String(d.finance.room_revenue)],
    ["Pendapatan F&B (Rp)", String(d.finance.fnb_revenue)],
    ["PB1 10% (Rp)", String(d.finance.pb1_tax)],
    ["Uang Masuk / Koleksi (Rp)", String(d.finance.collections_total)],
    ["Saldo Tamu Belum Lunas (Rp)", String(d.finance.open_guest_balance)],
    ["Piutang OTA Tertunda (Rp)", String(d.finance.ota_receivables)],
    ["Biaya Maintenance Bulan Ini (Rp)", String(d.departments.maintenance.cost_mtd)],
    [],
    ["OKUPANSI PER GEDUNG"],
    ["Gedung", "Total", "Terisi", "Ready", "Dirty", "Maintenance", "Okupansi (%)"],
    ...d.wings.map((w) => [
      w.label,
      String(w.total),
      String(w.occupied),
      String(w.ready),
      String(w.dirty),
      String(w.maintenance),
      `${w.occupancy_pct}%`,
    ]),
    [],
    ["STATUS 5 AREA UMUM"],
    ["Area", "Status", "Catatan / Acara"],
    ...d.public_areas.map((a) => [a.area_name, a.area_status, a.event_name || a.maintenance_reason || a.pending_note || "-"]),
  ]
  const csv = rows
    .map((r) => r.map((cell) => `"${String(cell ?? "").replaceAll('"', '""')}"`).join(","))
    .join("\n")
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = `Laporan-Owner-TheHopeHeritage-${d.period}-${d.date}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

export default function HopeOwner() {
  const { refreshKey } = useOutletContext<ShellContext>()
  const navigate = useNavigate()
  const [period, setPeriod] = useState<OwnerPeriod>("today")
  const [data, setData] = useState<OwnerExecutiveData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [logFilter, setLogFilter] = useState<"ALL" | "Front Office" | "Housekeeping" | "Maintenance">("ALL")

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await getOwnerExecutiveDashboard(period)
      setData(res)
      setError(null)
    } catch (err: unknown) {
      setError(serverError(err))
    } finally {
      setLoading(false)
    }
  }, [period])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const filteredLogs = useMemo(() => {
    const list = data?.audit_logs || []
    if (logFilter === "ALL") return list
    return list.filter((l) => l.department === logFilter)
  }, [data?.audit_logs, logFilter])

  const occ = data?.occupancy
  const fin = data?.finance
  const hk = data?.departments.housekeeping
  const mt = data?.departments.maintenance

  return (
    <div className="min-h-screen bg-gradient-to-br from-amber-50/80 via-white to-orange-50/40 pb-12 print:bg-white">
      <div className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6">
        {/* Executive Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-amber-200/90 bg-white/95 p-5 shadow-sm print:border-zinc-300 print:shadow-none">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-0.5 text-[11px] font-bold text-amber-950">
                <Crown className="h-3.5 w-3.5 text-amber-700" />
                Owner Executive 360° — Full Control
              </span>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800">
                {data?.period_label || "Hari Ini"} ({data?.from_date || "-"}
                {data && data.from_date !== data.to_date ? ` s/d ${data.to_date}` : ""})
              </span>
            </div>
            <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-zinc-900">
              Dashboard Eksekutif — The Hope Heritage
            </h1>
            <p className="mt-0.5 text-sm text-zinc-600">
              Pantauan menyeluruh 78 kamar (Gedung Timur &amp; Barat), 5 area umum, pendapatan &amp; PB1 10%, piutang OTA, kinerja HK &amp; biaya Maintenance.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <div className="inline-flex rounded-lg border border-amber-200 bg-amber-50/70 p-0.5">
              {(
                [
                  { id: "today", label: "Hari Ini" },
                  { id: "7d", label: "7 Hari" },
                  { id: "month", label: "Bulan Ini" },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPeriod(p.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    period === p.id ? "bg-amber-600 text-white shadow-sm" : "text-amber-950 hover:bg-amber-100"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <Button
              variant="outline"
              className="h-8 gap-1.5 border-amber-200 bg-white px-3 text-xs text-zinc-700 hover:bg-amber-50"
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            {data && (
              <>
                <Button
                  variant="outline"
                  className="h-8 gap-1.5 border-emerald-200 bg-emerald-50/60 px-3 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
                  onClick={() => downloadOwnerCsv(data)}
                >
                  <Download className="h-3.5 w-3.5" />
                  Export CSV
                </Button>
                <Button
                  className="h-8 gap-1.5 bg-zinc-900 px-3 text-xs font-semibold text-white hover:bg-zinc-800"
                  onClick={() => window.print()}
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print A4
                </Button>
              </>
            )}
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-900">
            {error}
          </div>
        )}

        {/* 1-Click Department Launchpad */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 print:hidden">
          {[
            {
              title: "Front Office (78 Kamar)",
              sub: `${occ?.arrivals_today || 0} Tiba · ${occ?.holds_active || 0} HOLD`,
              to: "/fo-hope",
              app: "front-desk",
              icon: Building2,
              cls: "border-amber-200 hover:border-amber-400 hover:bg-amber-50/70",
              iconCls: "bg-amber-100 text-amber-800",
            },
            {
              title: "Keuangan & Nota 3-Ply",
              sub: `PB1 10% · ${fmtRp(fin?.collections_total)}`,
              to: "/finance-hope",
              app: "finance",
              icon: Receipt,
              cls: "border-emerald-200 hover:border-emerald-400 hover:bg-emerald-50/70",
              iconCls: "bg-emerald-100 text-emerald-800",
            },
            {
              title: "Housekeeping & 5 Area",
              sub: `${hk?.dirty_rooms || 0} Dirty · ${hk?.pending_fo_rooms || 0} Tunggu FO`,
              to: "/housekeeping-hope",
              app: "housekeeping",
              icon: ClipboardCheck,
              cls: "border-sky-200 hover:border-sky-400 hover:bg-sky-50/70",
              iconCls: "bg-sky-100 text-sky-800",
            },
            {
              title: "Maintenance & Preventive",
              sub: `${mt?.open_tickets || 0} Tiket · ${mt?.preventive_overdue || 0} Telat`,
              to: "/maintenance-hope",
              app: "operations",
              icon: Wrench,
              cls: "border-orange-200 hover:border-orange-400 hover:bg-orange-50/70",
              iconCls: "bg-orange-100 text-orange-800",
            },
          ].map((d) => {
            const Icon = d.icon
            return (
              <button
                key={d.to}
                type="button"
                onClick={() => navigate(d.to, { state: { app: d.app } })}
                className={`flex items-center gap-3 rounded-xl border bg-white p-3 text-left shadow-sm transition-all ${d.cls}`}
              >
                <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${d.iconCls}`}>
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-bold text-zinc-900">{d.title}</div>
                  <div className="truncate text-[11px] text-zinc-500">{d.sub}</div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
              </button>
            )
          })}
        </div>

        {/* Executive Action Alerts */}
        {data && data.alerts.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-600">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              Perhatian Eksekutif ({data.alerts.length})
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              {data.alerts.map((al, i) => {
                const cls =
                  al.severity === "critical"
                    ? "border-rose-300 bg-rose-50/80 text-rose-950"
                    : al.severity === "warning"
                      ? "border-amber-300 bg-amber-50/80 text-amber-950"
                      : "border-sky-200 bg-sky-50/70 text-sky-950"
                return (
                  <div
                    key={`${al.department}-${i}`}
                    className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${cls}`}
                  >
                    <div className="min-w-0">
                      <div className="font-bold">
                        [{al.department}] {al.title}
                      </div>
                      <div className="mt-0.5 text-[11px] opacity-85">{al.detail}</div>
                    </div>
                    <Button
                      variant="outline"
                      className="h-7 shrink-0 border-black/15 bg-white/80 px-2.5 text-[11px] font-semibold print:hidden"
                      onClick={() => navigate(al.route)}
                    >
                      Buka
                    </Button>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Top 5 Executive KPI Cards */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Card className="border-amber-200/80 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
              <span>Okupansi 78 Kamar</span>
              <BedDouble className="h-4 w-4 text-amber-600" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-zinc-900 tabular-nums">
              {occ?.occupancy_pct ?? 0}%
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              {occ?.occupied || 0} Terisi · {occ?.ready || 0} Ready · {occ?.dirty || 0} Dirty
            </div>
          </Card>

          <Card className="border-emerald-200/80 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
              <span>Omzet Kotor</span>
              <TrendingUp className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="mt-1.5 text-xl font-bold text-emerald-800 tabular-nums">
              {fmtRp(fin?.gross_revenue)}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              PB1 10%: <strong>{fmtRp(fin?.pb1_tax)}</strong> (SC 0%)
            </div>
          </Card>

          <Card className="border-sky-200/80 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
              <span>Uang Masuk (Koleksi)</span>
              <Wallet className="h-4 w-4 text-sky-600" />
            </div>
            <div className="mt-1.5 text-xl font-bold text-sky-900 tabular-nums">
              {fmtRp(fin?.collections_total)}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              Piutang OTA: {fmtRp(fin?.ota_receivables)}
            </div>
          </Card>

          <Card className="border-indigo-200/80 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
              <span>ADR &amp; RevPAR</span>
              <Sparkles className="h-4 w-4 text-indigo-600" />
            </div>
            <div className="mt-1.5 text-lg font-bold text-indigo-900 tabular-nums">
              {fmtRp(occ?.adr)}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              RevPAR: {fmtRp(occ?.revpar)}
            </div>
          </Card>

          <Card className="border-orange-200/80 bg-white p-4 shadow-sm col-span-2 lg:col-span-1">
            <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
              <span>Biaya Maint. (MTD)</span>
              <Wrench className="h-4 w-4 text-orange-600" />
            </div>
            <div className="mt-1.5 text-xl font-bold text-orange-800 tabular-nums">
              {fmtRp(mt?.cost_mtd)}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              {mt?.open_tickets || 0} Tiket · {mt?.locked_rooms || 0} Kamar OOO
            </div>
          </Card>
        </div>

        {/* Gedung Timur vs Barat + Lantai 1-3 & Keuangan Breakdown */}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="border-amber-200/80 bg-white p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-zinc-900">
                  Okupansi Gedung Timur (38) vs Gedung Barat (40) &amp; Lantai 1–3
                </h2>
                <p className="text-[11px] text-zinc-500">
                  Distribusi kamar real-time dari total {occ?.total || 78} kamar The Hope Heritage
                </p>
              </div>
              <Building2 className="h-4 w-4 text-amber-600" />
            </div>

            <div className="space-y-3">
              {(data?.wings || []).map((w) => (
                <StackedRoomBar key={w.label} b={w} />
              ))}
            </div>

            <div className="border-t border-zinc-100 pt-3 space-y-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                Per Lantai
              </div>
              {(data?.floors || []).map((fl) => (
                <StackedRoomBar key={fl.label} b={fl} />
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-zinc-100 pt-3 text-xs">
              {(data?.views || []).map((v) => (
                <div key={v.label} className="rounded-lg border border-zinc-100 bg-zinc-50/80 px-3 py-2">
                  <div className="font-semibold text-zinc-800">{v.label} View</div>
                  <div className="text-[11px] text-zinc-500">
                    {v.occupied}/{v.total} terisi ({v.occupancy_pct}%)
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* Financial, PB1 10%, Payment Modes & OTA Channels */}
          <Card className="border-emerald-200/80 bg-white p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-zinc-900">
                  Keuangan, PB1 10% Flat &amp; Kontribusi Channel / OTA
                </h2>
                <p className="text-[11px] text-zinc-500">
                  Tanpa Service Charge terpisah · Void/Diskon/Refund wajib Finance/Owner
                </p>
              </div>
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-xl border border-emerald-100 bg-emerald-50/60 p-3">
                <div className="text-[11px] text-zinc-600">Kamar + F&amp;B + Lainnya</div>
                <div className="mt-0.5 text-base font-bold text-emerald-900 tabular-nums">
                  {fmtRp((fin?.room_revenue || 0) + (fin?.fnb_revenue || 0) + (fin?.other_revenue || 0))}
                </div>
                <div className="mt-0.5 text-[10px] text-zinc-500">
                  Kamar {fmtRp(fin?.room_revenue)} · F&amp;B {fmtRp(fin?.fnb_revenue)}
                </div>
              </div>
              <div className="rounded-xl border border-amber-100 bg-amber-50/60 p-3">
                <div className="text-[11px] text-zinc-600">Saldo Tamu &amp; Kontrol</div>
                <div className="mt-0.5 text-base font-bold text-amber-950 tabular-nums">
                  {fmtRp(fin?.open_guest_balance)}
                </div>
                <div className="mt-0.5 text-[10px] text-zinc-500">
                  Void: {fin?.void_count || 0} · Diskon: {fin?.allowance_count || 0} ({fmtRp(fin?.allowances_total)})
                </div>
              </div>
            </div>

            <div className="space-y-2 border-t border-zinc-100 pt-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                Breakdown Channel / OTA ({data?.period_label})
              </div>
              {(data?.channels || []).length === 0 ? (
                <p className="text-xs text-zinc-500">Belum ada reservasi tercatat pada periode ini.</p>
              ) : (
                <div className="divide-y divide-zinc-100 text-xs">
                  {(data?.channels || []).map((ch) => (
                    <div key={ch.channel} className="flex items-center justify-between py-1.5">
                      <span className="font-medium text-zinc-800">
                        {ch.channel} <span className="text-[11px] text-zinc-400">({ch.bookings} booking)</span>
                      </span>
                      <span className="font-bold text-zinc-900 tabular-nums">{fmtRp(ch.revenue)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-zinc-100 pt-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                Metode Pembayaran Diterima
              </div>
              {(fin?.collections_by_mode || []).length === 0 ? (
                <p className="text-xs text-zinc-500">Belum ada pembayaran masuk pada periode ini.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {(fin?.collections_by_mode || []).map((m) => (
                    <span
                      key={m.mode}
                      className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-xs font-semibold text-emerald-950"
                    >
                      {m.mode}: {fmtRp(m.total)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* 5 Public Areas Live Grid */}
        <Card className="border-teal-200/80 bg-white p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-zinc-900">
                Status 5 Area Umum The Hope Heritage (Real-Time)
              </h2>
              <p className="text-[11px] text-zinc-500">
                Taman · Auditorium · Kolam Renang · Area Bermain Anak · Rooftop — Verifikasi kesiapan tetap lewat FO
              </p>
            </div>
            <Trees className="h-4 w-4 text-teal-600" />
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {(data?.public_areas || []).map((a) => {
              const st = AREA_STATUS_STYLE[a.area_status] || {
                label: a.area_status,
                cls: "border-zinc-200 bg-zinc-50 text-zinc-700",
              }
              return (
                <div key={a.name} className="rounded-xl border border-zinc-200 bg-zinc-50/50 p-3 space-y-1.5">
                  <div className="text-xs font-bold text-zinc-900">{a.area_name}</div>
                  <span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${st.cls}`}>
                    {st.label}
                  </span>
                  <div className="text-[11px] text-zinc-600 line-clamp-2">
                    {a.event_name
                      ? `Acara: ${a.event_name}`
                      : a.maintenance_reason || a.pending_note || "Kondisi normal & terpantau."}
                  </div>
                </div>
              )
            })}
          </div>
        </Card>

        {/* Operational Health (HK + Maintenance) & Immutable Cross-Department Audit Log */}
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="border-zinc-200 bg-white p-5 shadow-sm space-y-4">
            <h2 className="text-sm font-bold text-zinc-900">Ringkasan Operasional Departemen</h2>
            <div className="space-y-3 text-xs">
              <div className="rounded-xl border border-sky-200/80 bg-sky-50/60 p-3 space-y-1">
                <div className="font-bold text-sky-950">Housekeeping (78 Kamar &amp; 5 Area)</div>
                <div className="flex justify-between">
                  <span className="text-zinc-600">Kamar Dirty / Urgent B2B</span>
                  <strong>
                    {hk?.dirty_rooms || 0} / {hk?.urgent_b2b || 0}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-600">Menunggu ACC FO (Kamar / Area)</span>
                  <strong>
                    {hk?.pending_fo_rooms || 0} / {hk?.areas_pending_fo || 0}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-600">Barang Lost &amp; Found Disimpan</span>
                  <strong>{hk?.lost_found_open || 0}</strong>
                </div>
              </div>

              <div className="rounded-xl border border-orange-200/80 bg-orange-50/60 p-3 space-y-1">
                <div className="font-bold text-orange-950">Maintenance &amp; Engineering</div>
                <div className="flex justify-between">
                  <span className="text-zinc-600">Tiket Aktif / Minta Kunci FO</span>
                  <strong>
                    {mt?.open_tickets || 0} / {mt?.lock_requests || 0}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-600">Menunggu ACC FO</span>
                  <strong>{mt?.waiting_fo_verify || 0}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-600">Preventive Telat / Segera</span>
                  <strong>
                    {mt?.preventive_overdue || 0} / {mt?.preventive_due_soon || 0}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-600">Total Biaya Bulan Ini</span>
                  <strong className="text-orange-900">{fmtRp(mt?.cost_mtd)}</strong>
                </div>
              </div>
            </div>
          </Card>

          <Card className="border-zinc-200 bg-white p-5 shadow-sm lg:col-span-2 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <History className="h-4 w-4 text-zinc-500" />
                <h2 className="text-sm font-bold text-zinc-900">
                  Audit Log Permanen Lintas Departemen (Anti-Hapus)
                </h2>
              </div>
              <div className="flex flex-wrap gap-1 print:hidden">
                {(["ALL", "Front Office", "Housekeeping", "Maintenance"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setLogFilter(f)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                      logFilter === f ? "bg-zinc-900 text-white" : "border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50"
                    }`}
                  >
                    {f === "ALL" ? "Semua" : f}
                  </button>
                ))}
              </div>
            </div>

            {filteredLogs.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-500">Belum ada catatan audit log.</p>
            ) : (
              <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1 text-xs">
                {filteredLogs.map((lg) => (
                  <div
                    key={lg.name}
                    className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-zinc-100 bg-zinc-50/70 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
                          {lg.department}
                        </span>
                        <span className="font-semibold text-zinc-900">{lg.target}</span>
                        <span className="text-[11px] text-zinc-600">· {lg.transition.replace("->", "→")}</span>
                      </div>
                      {lg.reason && <div className="mt-0.5 text-[11px] text-zinc-600">{lg.reason}</div>}
                    </div>
                    <div className="text-right text-[10px] text-zinc-400 shrink-0">
                      <div>{lg.logged_on}</div>
                      <div>{lg.actor}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}
