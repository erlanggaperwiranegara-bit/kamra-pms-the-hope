/* The Hope Heritage — Finance & Cashier Command Center (/kamra/finance-hope).
   Bright 5-star Finance & Billing hub: Flat 10% PB1 (no separate service charge),
   direct payment collection without mandatory shift till, 1-click Extra Charges,
   Dual-Format Printable Nota (A4 Resmi + 3 Rangkap Dot-Matrix NCR), OTA Channel
   Reconciliation (Traveloka, Tiket.com, Agoda, Booking.com, Expedia), and
   Finance/Owner-only Void, Manual Discount, and Refund controls. */

import { useCallback, useEffect, useMemo, useState } from "react"
import { useNavigate, useOutletContext } from "react-router-dom"
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Landmark,
  Layers,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Tag,
  Wallet,
  X,
} from "lucide-react"
import type { ShellContext } from "../AppShell"
import {
  approveHopeDiscount,
  approveHopeRefund,
  approveHopeVoid,
  ensureHopeFolio,
  getFinanceCommandCenter,
  getHopeNotaData,
  postHopeQuickExtra,
  postHopeQuickPay,
  type HopeBillRow,
  type HopeFinanceCommandCenter,
  type HopeNotaData,
} from "../lib/hopeFinance"
import type { PaymentBadge } from "../lib/hopeFrontOffice"
import { serverError } from "../lib/resource"
import { cn } from "../lib/utils"
import { Button } from "../components/ui/button"
import HopeNotaPrint from "../components/HopeNotaPrint"

type FinTab = "summary" | "folios" | "ota" | "controls"

const PAY_STYLE: Record<PaymentBadge, string> = {
  LUNAS: "border-emerald-200 bg-emerald-50 text-emerald-800",
  "OTA PREPAID": "border-sky-200 bg-sky-50 text-sky-800",
  DP: "border-amber-200 bg-amber-50 text-amber-800",
  "BELUM BAYAR": "border-rose-200 bg-rose-50 text-rose-800",
}

const MODE_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  QRIS: QrCode,
  "Bank Transfer": Landmark,
  Card: CreditCard,
  Cash: Banknote,
}

function rp(n: number): string {
  return `Rp ${Math.round(n || 0).toLocaleString("id-ID")}`
}

export default function HopeFinance() {
  const navigate = useNavigate()
  const { refreshKey } = useOutletContext<ShellContext>()

  const [tab, setTab] = useState<FinTab>("summary")
  const [dateFrom, setDateFrom] = useState<string>("")
  const [dateTo, setDateTo] = useState<string>("")
  const [data, setData] = useState<HopeFinanceCommandCenter | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  // Folio filters
  const [q, setQ] = useState("")
  const [payFilter, setPayFilter] = useState<"ALL" | PaymentBadge>("ALL")

  // Active cashier drawer
  const [selectedBill, setSelectedBill] = useState<HopeBillRow | null>(null)
  const [activeNota, setActiveNota] = useState<HopeNotaData | null>(null)
  const [notaLoading, setNotaLoading] = useState(false)

  // Print modal
  const [printOpen, setPrintOpen] = useState(false)
  const [hideOtaRate, setHideOtaRate] = useState(false)

  // Quick pay form
  const [payMode, setPayMode] = useState("QRIS")
  const [payAmount, setPayAmount] = useState("")
  const [payRef, setPayRef] = useState("")
  const [issueInv, setIssueInv] = useState(false)

  // Quick extra form
  const [extraKey, setExtraKey] = useState("extra_bed")
  const [extraAmount, setExtraAmount] = useState("250000")
  const [extraQty, setExtraQty] = useState("1")
  const [extraDesc, setExtraDesc] = useState("")

  // Finance/Owner control forms (Void / Discount / Refund)
  const [ctrlMode, setCtrlMode] = useState<"none" | "discount" | "refund">("none")
  const [ctrlAmount, setCtrlAmount] = useState("")
  const [ctrlReason, setCtrlReason] = useState("")
  const [ctrlRefundMode, setCtrlRefundMode] = useState("Bank Transfer")
  const [voidTarget, setVoidTarget] = useState<{ row: string; label: string } | null>(null)
  const [voidReason, setVoidReason] = useState("")

  const flash = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 4500)
  }, [])

  const load = useCallback(async () => {
    try {
      const res = await getFinanceCommandCenter(dateFrom || undefined, dateTo || undefined)
      setData(res)
      if (!dateFrom) setDateFrom(res.date_from)
      if (!dateTo) setDateTo(res.date_to)
      setError(null)
    } catch (e) {
      setError(serverError(e))
    } finally {
      setLoading(false)
    }
  }, [dateFrom, dateTo])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const loadNota = useCallback(
    async (bill: HopeBillRow, maskOta = hideOtaRate) => {
      setNotaLoading(true)
      try {
        const res = await getHopeNotaData({
          folio: bill.folio,
          reservation: bill.reservation,
          hide_ota_room_rate: maskOta,
        })
        setActiveNota(res)
        setPayAmount(res.totals.remaining > 0 ? String(res.totals.remaining) : "")
      } catch (e) {
        setError(serverError(e))
      } finally {
        setNotaLoading(false)
      }
    },
    [hideOtaRate],
  )

  const openCashierFor = (bill: HopeBillRow, openPrinterImmediately = false) => {
    setSelectedBill(bill)
    setCtrlMode("none")
    setVoidTarget(null)
    setCtrlAmount("")
    setCtrlReason("")
    setVoidReason("")
    setPayRef("")
    setHideOtaRate(false)
    void loadNota(bill, false).then(() => {
      if (openPrinterImmediately) setPrintOpen(true)
    })
  }

  const refreshActive = async () => {
    await load()
    if (selectedBill) {
      const updated = (await getFinanceCommandCenter(dateFrom || undefined, dateTo || undefined))
      setData(updated)
      const match =
        updated.folios.find(
          (f) =>
            (selectedBill.folio && f.folio === selectedBill.folio) ||
            (selectedBill.reservation && f.reservation === selectedBill.reservation),
        ) ?? selectedBill
      setSelectedBill(match)
      await loadNota(match, hideOtaRate)
    }
  }

  const runAction = async (key: string, fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(key)
    setError(null)
    try {
      await fn()
      flash(okMsg)
      await refreshActive()
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(null)
    }
  }

  const filteredFolios = useMemo(() => {
    const list = data?.folios ?? []
    const needle = q.trim().toLowerCase()
    return list.filter((f) => {
      if (payFilter !== "ALL" && f.payment_status !== payFilter) return false
      if (needle) {
        const hay = [
          f.guest_name,
          f.room_number,
          f.reservation,
          f.folio,
          f.invoice_number,
          f.channel,
          f.ota_ref,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }, [data?.folios, q, payFilter])

  if (loading && !data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center text-sm text-zinc-500">
        Memuat Keuangan &amp; Kasir The Hope Heritage…
      </div>
    )
  }

  const kpis = data?.kpis ?? {
    room_revenue: 0,
    extra_revenue: 0,
    total_revenue_before_tax: 0,
    pb1_total: 0,
    total_collected: 0,
    refunds_total: 0,
    net_cash_in: 0,
    guest_receivable: 0,
    ota_net_receivable: 0,
    collections_by_mode: { QRIS: 0, "Bank Transfer": 0, Card: 0, Cash: 0 },
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-6">
      {/* Bright 5-Star Finance Header */}
      <div className="rounded-2xl border border-emerald-200/90 bg-gradient-to-r from-emerald-50/90 via-white to-amber-50/90 p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-3 py-1 text-xs font-semibold text-white">
                <Sparkles className="size-3.5" /> Keuangan &amp; Kasir The Hope Heritage
              </span>
              <span className="rounded-full border border-emerald-300 bg-white px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                Pajak: {data?.policies.tax_scheme || "Flat 10% PB1 (Tanpa Service Charge)"}
              </span>
              <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                Cetak Nota: A4 Resmi + 3 Rangkap (Dot-Matrix NCR)
              </span>
              {!data?.policies.use_cashier_tills && (
                <span className="rounded-full border border-sky-300 bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-sky-800">
                  Kasir Langsung (Tanpa Buka/Tutup Shift)
                </span>
              )}
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900">
              {data?.property.property_name || "The Hope Heritage"} — Keuangan, Folio &amp; Nota
            </h1>
            <p className="text-sm text-zinc-600">
              NPWP: <strong className="text-zinc-900">{data?.property.npwp || "-"}</strong> ·
              Periode Laporan:{" "}
              <strong className="text-zinc-900">
                {data?.date_from} s/d {data?.date_to}
              </strong>{" "}
              · Void, Diskon Manual &amp; Refund khusus <strong>Finance / Owner</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium"
            />
            <span className="text-xs text-zinc-400">s/d</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium"
            />
            <Button variant="outline" onClick={() => void load()} className="bg-white">
              <RefreshCw className={cn("size-4", busy && "animate-spin")} />
              Muat Ulang
            </Button>
          </div>
        </div>
      </div>

      {/* Feedback Banners */}
      {error && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)}>
            <X className="size-4" />
          </button>
        </div>
      )}
      {toast && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
            <span>{toast}</span>
          </div>
          <button type="button" onClick={() => setToast(null)}>
            <X className="size-4" />
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-zinc-200 pb-3">
        {(
          [
            { id: "summary", label: "Ringkasan Kas & PB1 10%", icon: Wallet },
            {
              id: "folios",
              label: `Folio, Kasir & Cetak Nota (${data?.folios.length ?? 0})`,
              icon: Receipt,
            },
            {
              id: "ota",
              label: `Rekonsiliasi OTA (${data?.ota_bookings.length ?? 0})`,
              icon: Building2,
            },
            {
              id: "controls",
              label: "Kontrol Void, Diskon & Refund",
              icon: ShieldCheck,
              badge: data?.pending_allowances.length ?? 0,
            },
          ] as {
            id: FinTab
            label: string
            icon: React.ComponentType<{ className?: string }>
            badge?: number
          }[]
        ).map((item) => {
          const Icon = item.icon
          const active = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                "inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-all",
                active
                  ? "bg-brand-600 text-white shadow-sm"
                  : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50",
              )}
            >
              <Icon className="size-4" />
              <span>{item.label}</span>
              {item.badge ? (
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-xs font-bold",
                    active ? "bg-white/20 text-white" : "bg-rose-100 text-rose-700",
                  )}
                >
                  {item.badge}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>

      {/* TAB 1: RINGKASAN KAS & PB1 10% */}
      {tab === "summary" && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                Uang Masuk Bersih (Periode)
              </p>
              <p className="mt-1 text-2xl font-bold text-zinc-900 tabular-nums">
                {rp(kpis.net_cash_in)}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Bruto {rp(kpis.total_collected)} · Refund {rp(kpis.refunds_total)}
              </p>
            </div>
            <div className="rounded-2xl border border-sky-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-sky-700">
                Pendapatan Kamar + Ekstra (DPP)
              </p>
              <p className="mt-1 text-2xl font-bold text-zinc-900 tabular-nums">
                {rp(kpis.total_revenue_before_tax)}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Kamar {rp(kpis.room_revenue)} · Ekstra {rp(kpis.extra_revenue)}
              </p>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">
                PB1 Pajak Hotel (Flat 10%)
              </p>
              <p className="mt-1 text-2xl font-bold text-zinc-900 tabular-nums">
                {rp(kpis.pb1_total)}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Siap setor ke Kas Daerah (tanpa Service Charge)
              </p>
            </div>
            <div className="rounded-2xl border border-rose-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-rose-700">
                Belum Lunas &amp; Piutang OTA
              </p>
              <p className="mt-1 text-2xl font-bold text-zinc-900 tabular-nums">
                {rp(kpis.guest_receivable)}
              </p>
              <p className="mt-1 text-xs text-sky-700 font-medium">
                Estimasi cair OTA (net): {rp(kpis.ota_net_receivable)}
              </p>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Breakdown Metode Bayar */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
              <h2 className="mb-3 text-base font-bold text-zinc-900">
                Penerimaan per Metode Pembayaran
              </h2>
              <div className="grid grid-cols-2 gap-3">
                {Object.entries(kpis.collections_by_mode).map(([mode, total]) => {
                  const Icon = MODE_ICON[mode] ?? Wallet
                  return (
                    <div
                      key={mode}
                      className="flex items-center gap-3 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5"
                    >
                      <div className="flex size-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                        <Icon className="size-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-zinc-500">{mode}</p>
                        <p className="truncate text-base font-bold text-zinc-900 tabular-nums">
                          {rp(total)}
                        </p>
                      </div>
                    </div>
                  )
                })}
              </div>
              <div className="mt-4 flex flex-wrap gap-2 border-t border-zinc-100 pt-3">
                <Button
                  variant="outline"
                  onClick={() => setTab("folios")}
                  className="bg-white text-xs"
                >
                  <Receipt className="size-3.5" />
                  Buka Kasir &amp; Cetak Nota
                </Button>
                <Button
                  variant="outline"
                  onClick={() => navigate("/end-of-day")}
                  className="bg-white text-xs"
                >
                  <ExternalLink className="size-3.5" />
                  Buka Tutup Buku / Night Audit
                </Button>
              </div>
            </div>

            {/* Antrean Tagihan Belum Lunas */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-bold text-zinc-900">
                  Tagihan Perlu Pelunasan / Cetak Nota
                </h2>
                <button
                  type="button"
                  onClick={() => setTab("folios")}
                  className="text-xs font-semibold text-brand-700 hover:underline"
                >
                  Lihat Semua →
                </button>
              </div>
              <div className="space-y-2.5">
                {(data?.folios ?? []).slice(0, 5).map((b) => (
                  <div
                    key={b.folio || b.reservation}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-brand-600 px-2 py-0.5 text-xs font-bold text-white">
                          {b.room_number || "-"}
                        </span>
                        <span className="text-sm font-bold text-zinc-900">{b.guest_name}</span>
                        <span
                          className={cn(
                            "rounded border px-1.5 py-0.5 text-[10px] font-bold",
                            PAY_STYLE[b.payment_status],
                          )}
                        >
                          {b.payment_status}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-zinc-600">
                        {b.channel} · Total <strong>{rp(b.grand_total)}</strong> · Sisa{" "}
                        <strong
                          className={b.remaining > 0 ? "text-rose-700" : "text-emerald-700"}
                        >
                          {rp(b.remaining)}
                        </strong>
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <Button
                        variant="outline"
                        onClick={() => openCashierFor(b, true)}
                        className="h-8 bg-white text-xs"
                      >
                        <Printer className="size-3.5" />
                        Cetak Nota
                      </Button>
                      <Button
                        onClick={() => openCashierFor(b, false)}
                        className="h-8 bg-brand-600 text-xs text-white hover:bg-brand-700"
                      >
                        Kasir
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: FOLIO, KASIR & CETAK NOTA */}
      {tab === "folios" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-zinc-200 bg-white p-3.5 shadow-sm">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Cari tamu, kamar, nomor faktur, atau kode OTA…"
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pe-3 ps-9 text-sm focus:border-brand-600 focus:bg-white focus:outline-none"
              />
            </div>
            {(["ALL", "BELUM BAYAR", "DP", "LUNAS", "OTA PREPAID"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setPayFilter(st)}
                className={cn(
                  "rounded-xl px-3 py-2 text-xs font-semibold transition-colors",
                  payFilter === st
                    ? "bg-brand-600 text-white"
                    : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50",
                )}
              >
                {st === "ALL" ? "Semua" : st}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-zinc-200 bg-white shadow-sm">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-200 bg-zinc-50 text-zinc-600">
                  <th className="px-3 py-2.5 text-start">Kamar / Tamu</th>
                  <th className="px-3 py-2.5 text-start">Kanal &amp; Menginap</th>
                  <th className="px-3 py-2.5 text-end">Subtotal</th>
                  <th className="px-3 py-2.5 text-end">PB1 10%</th>
                  <th className="px-3 py-2.5 text-end">Total</th>
                  <th className="px-3 py-2.5 text-end">Sisa</th>
                  <th className="px-3 py-2.5 text-center">Status</th>
                  <th className="px-3 py-2.5 text-end">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filteredFolios.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-sm text-zinc-400">
                      Tidak ada folio / reservasi sesuai filter.
                    </td>
                  </tr>
                ) : (
                  filteredFolios.map((b) => (
                    <tr
                      key={b.folio || b.reservation}
                      className="border-b border-zinc-100 hover:bg-zinc-50/70"
                    >
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-zinc-900 px-2 py-0.5 text-[11px] font-bold text-white">
                            {b.room_number || "-"}
                          </span>
                          <div>
                            <p className="font-bold text-zinc-900">{b.guest_name}</p>
                            <p className="text-[11px] text-zinc-500">
                              {b.invoice_number || b.folio || b.reservation}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-zinc-600">
                        <p className="font-semibold text-zinc-800">
                          {b.channel} {b.ota_ref ? `(${b.ota_ref})` : ""}
                        </p>
                        <p className="text-[11px]">
                          {b.check_in_date} → {b.check_out_date} ({b.stay_status})
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-end tabular-nums">{rp(b.subtotal)}</td>
                      <td className="px-3 py-2.5 text-end tabular-nums">{rp(b.pb1_amount)}</td>
                      <td className="px-3 py-2.5 text-end font-bold tabular-nums">
                        {rp(b.grand_total)}
                      </td>
                      <td
                        className={cn(
                          "px-3 py-2.5 text-end font-bold tabular-nums",
                          b.remaining > 0 ? "text-rose-700" : "text-emerald-700",
                        )}
                      >
                        {rp(b.remaining)}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <span
                          className={cn(
                            "inline-block rounded border px-2 py-0.5 text-[10px] font-bold",
                            PAY_STYLE[b.payment_status],
                          )}
                        >
                          {b.payment_status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-end">
                        <div className="inline-flex gap-1.5">
                          <Button
                            variant="outline"
                            onClick={() => openCashierFor(b, true)}
                            className="h-8 bg-white text-xs"
                          >
                            <Printer className="size-3.5" />
                            Nota
                          </Button>
                          <Button
                            onClick={() => openCashierFor(b, false)}
                            className="h-8 bg-brand-600 text-xs text-white hover:bg-brand-700"
                          >
                            Kasir
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: REKONSILIASI OTA */}
      {tab === "ota" && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {(data?.ota_summary ?? []).length === 0 ? (
              <div className="col-span-full rounded-2xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">
                Belum ada booking OTA tercatat.
              </div>
            ) : (
              data!.ota_summary.map((s) => (
                <div
                  key={s.channel}
                  className="rounded-2xl border border-sky-200 bg-white p-4 shadow-sm"
                >
                  <p className="text-xs font-bold uppercase text-sky-700">{s.channel}</p>
                  <p className="mt-1 text-xl font-bold text-zinc-900 tabular-nums">
                    {rp(s.net_payout)}
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">
                    {s.bookings} booking · Bruto {rp(s.gross_total)}
                  </p>
                  <p className="text-xs text-amber-800">
                    Est. komisi ({s.commission_pct}%): {rp(s.commission_total)}
                  </p>
                </div>
              ))
            )}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-zinc-200 bg-white shadow-sm">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-200 bg-zinc-50 text-zinc-600">
                  <th className="px-3 py-2.5 text-start">OTA &amp; Ref</th>
                  <th className="px-3 py-2.5 text-start">Tamu &amp; Kamar</th>
                  <th className="px-3 py-2.5 text-start">Model Bayar</th>
                  <th className="px-3 py-2.5 text-end">Bruto</th>
                  <th className="px-3 py-2.5 text-end">Komisi OTA</th>
                  <th className="px-3 py-2.5 text-end">Estimasi Cair (Net)</th>
                </tr>
              </thead>
              <tbody>
                {(data?.ota_bookings ?? []).map((row) => (
                  <tr key={row.reservation} className="border-b border-zinc-100">
                    <td className="px-3 py-2.5">
                      <p className="font-bold text-zinc-900">{row.channel}</p>
                      <p className="text-[11px] text-zinc-500">{row.ota_ref}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-semibold text-zinc-900">{row.guest_name}</p>
                      <p className="text-[11px] text-zinc-500">
                        Kamar {row.room_number || "-"} · {row.check_in_date} →{" "}
                        {row.check_out_date} ({row.status})
                      </p>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="rounded bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                        {row.payment_model}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-end tabular-nums">
                      {rp(row.gross_total)}
                    </td>
                    <td className="px-3 py-2.5 text-end text-amber-800 tabular-nums">
                      -{rp(row.commission_amount)}
                    </td>
                    <td className="px-3 py-2.5 text-end font-bold text-emerald-700 tabular-nums">
                      {rp(row.net_payout)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: KONTROL VOID, DISKON & REFUND */}
      {tab === "controls" && (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold text-zinc-900">
                  <ShieldAlert className="size-4 text-amber-600" />
                  Permintaan Diskon Menunggu ACC ({data?.pending_allowances.length ?? 0})
                </h2>
                <p className="text-xs text-zinc-500">
                  Sesuai kebijakan: hanya Finance &amp; Owner yang dapat menyetujui Void,
                  Diskon Manual, dan Refund.
                </p>
              </div>
              <Button
                variant="outline"
                onClick={() => navigate("/allowances")}
                className="bg-white text-xs"
              >
                Kelola Semua
              </Button>
            </div>
            {!(data?.pending_allowances.length) ? (
              <p className="rounded-xl bg-emerald-50/70 py-8 text-center text-sm font-medium text-emerald-800">
                Tidak ada permintaan diskon manual yang menunggu persetujuan.
              </p>
            ) : (
              <div className="space-y-2.5">
                {data.pending_allowances.map((pa) => (
                  <div
                    key={pa.name}
                    className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-xs"
                  >
                    <p className="font-bold text-zinc-900">
                      {pa.guest_name} ({pa.folio}) — {rp(pa.amount)}
                    </p>
                    <p className="mt-0.5 text-zinc-700">Alasan: {pa.reason}</p>
                    <p className="mt-0.5 text-[11px] text-zinc-500">
                      Diminta oleh {pa.requested_by} · {pa.requested_on.slice(0, 16)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-base font-bold text-zinc-900">
              Audit Trail Void, Diskon &amp; Refund ({data?.audit_trail.length ?? 0})
            </h2>
            {!(data?.audit_trail.length) ? (
              <p className="rounded-xl bg-zinc-50 py-8 text-center text-sm text-zinc-400">
                Belum ada transaksi void, diskon manual, atau refund.
              </p>
            ) : (
              <div className="max-h-[420px] space-y-2 overflow-y-auto">
                {data.audit_trail.map((a, idx) => (
                  <div
                    key={`${a.folio}-${idx}`}
                    className="rounded-xl border border-zinc-100 bg-zinc-50 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={cn(
                          "rounded px-2 py-0.5 text-[10px] font-bold text-white",
                          a.kind === "VOID"
                            ? "bg-rose-600"
                            : a.kind === "REFUND"
                              ? "bg-amber-600"
                              : "bg-indigo-600",
                        )}
                      >
                        {a.kind}
                      </span>
                      <span className="font-bold text-zinc-900 tabular-nums">
                        {rp(a.amount)}
                      </span>
                    </div>
                    <p className="mt-1 font-semibold text-zinc-800">
                      {a.guest_name} ({a.folio})
                    </p>
                    <p className="text-zinc-600">{a.reason}</p>
                    <p className="mt-0.5 text-[10px] text-zinc-400">
                      {a.date} {a.by ? `· Oleh ${a.by}` : ""}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SLIDE-OVER CASHIER & FOLIO DRAWER */}
      {selectedBill && (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-black/35 backdrop-blur-[1px]"
          onClick={() => setSelectedBill(null)}
        >
          <div
            className="animate-sheet-in flex h-full w-full max-w-lg flex-col bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-zinc-200 bg-gradient-to-r from-emerald-50 to-white px-5 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded-lg bg-brand-600 px-2 py-0.5 text-xs font-bold text-white">
                    Kamar {selectedBill.room_number || "-"}
                  </span>
                  <h2 className="text-lg font-bold text-zinc-900">
                    {selectedBill.guest_name}
                  </h2>
                </div>
                <p className="mt-1 text-xs text-zinc-600">
                  {selectedBill.channel}{" "}
                  {selectedBill.ota_ref ? `(${selectedBill.ota_ref})` : ""} ·{" "}
                  {selectedBill.check_in_date} → {selectedBill.check_out_date}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedBill(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100"
              >
                <X className="size-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {/* Print Actions Bar */}
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={!activeNota || notaLoading}
                  onClick={() => setPrintOpen(true)}
                  className="bg-brand-600 text-xs text-white hover:bg-brand-700"
                >
                  <Printer className="size-3.5" />
                  Cetak Nota A4 / 3 Rangkap
                </Button>
                {selectedBill.folio && (
                  <Button
                    variant="outline"
                    onClick={() => navigate(`/folios/${selectedBill.folio}`)}
                    className="bg-white text-xs"
                  >
                    <ExternalLink className="size-3.5" />
                    Buka Folio Lengkap
                  </Button>
                )}
                {!selectedBill.folio && selectedBill.reservation && (
                  <Button
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() =>
                      void runAction(
                        "open-folio",
                        () => ensureHopeFolio(selectedBill.reservation!),
                        "Folio tamu berhasil dibuka.",
                      )
                    }
                    className="bg-white text-xs"
                  >
                    Buka Folio Sekarang
                  </Button>
                )}
              </div>

              {/* Totals Summary Box */}
              {activeNota && (
                <div className="grid grid-cols-3 gap-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs">
                  <div>
                    <p className="text-zinc-500">Grand Total (incl. PB1 10%)</p>
                    <p className="text-sm font-bold text-zinc-900 tabular-nums">
                      {rp(activeNota.totals.grand_total)}
                    </p>
                  </div>
                  <div>
                    <p className="text-zinc-500">Telah Dibayar</p>
                    <p className="text-sm font-bold text-emerald-700 tabular-nums">
                      {rp(activeNota.totals.paid_total)}
                    </p>
                  </div>
                  <div>
                    <p className="text-zinc-500">Sisa Tagihan</p>
                    <p
                      className={cn(
                        "text-sm font-bold tabular-nums",
                        activeNota.totals.remaining > 0
                          ? "text-rose-700"
                          : "text-emerald-700",
                      )}
                    >
                      {rp(activeNota.totals.remaining)}
                    </p>
                  </div>
                </div>
              )}

              {/* Direct Payment Box (No Mandatory Shift Till!) */}
              {data?.can.bill && activeNota?.document.folio_status !== "Closed" && (
                <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4">
                  <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-emerald-800">
                    <Wallet className="size-3.5" />
                    Terima Pembayaran Langsung (Tanpa Buka Shift)
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={payMode}
                      onChange={(e) => setPayMode(e.target.value)}
                      className="rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-xs"
                    >
                      {(data.payment_modes ?? ["QRIS", "Bank Transfer", "Card", "Cash"]).map(
                        (m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ),
                      )}
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      placeholder="Nominal Rp"
                      className="rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-xs font-semibold tabular-nums"
                    />
                  </div>
                  <input
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="No. referensi QRIS / Transfer / EDC (opsional)"
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-xs"
                  />
                  <label className="flex items-center gap-2 text-xs text-zinc-700">
                    <input
                      type="checkbox"
                      checked={issueInv}
                      onChange={(e) => setIssueInv(e.target.checked)}
                    />
                    Terbitkan Nomor Faktur Resmi (`INV-...`) otomatis jika sudah lunas
                  </label>
                  <Button
                    disabled={busy !== null || !Number(payAmount)}
                    onClick={() =>
                      void runAction(
                        "pay",
                        () =>
                          postHopeQuickPay({
                            folio: selectedBill.folio,
                            reservation: selectedBill.reservation,
                            mode: payMode,
                            amount: Number(payAmount),
                            reference: payRef,
                            issue_invoice: issueInv,
                          }),
                        `Pembayaran ${rp(Number(payAmount))} (${payMode}) berhasil dicatat!`,
                      )
                    }
                    className="w-full bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                  >
                    Catat Pembayaran ({payMode})
                  </Button>
                </div>
              )}

              {/* Quick Extra Charge Box */}
              {data?.can.bill &&
                selectedBill.folio &&
                activeNota?.document.folio_status !== "Closed" && (
                  <div className="space-y-2.5 rounded-xl border border-zinc-200 p-4">
                    <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-zinc-700">
                      <Plus className="size-3.5" />
                      Tambah Biaya Ekstra In-House (PB1 10% Otomatis)
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={extraKey}
                        onChange={(e) => {
                          const key = e.target.value
                          setExtraKey(key)
                          const preset = data.extra_presets.find((p) => p.key === key)
                          if (preset) setExtraAmount(String(preset.default_amount))
                        }}
                        className="rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-xs"
                      >
                        {data.extra_presets.map((p) => (
                          <option key={p.key} value={p.key}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                      <div className="flex gap-1.5">
                        <input
                          type="number"
                          min={1}
                          value={extraQty}
                          onChange={(e) => setExtraQty(e.target.value)}
                          className="w-16 rounded-lg border border-zinc-200 px-2 py-2 text-xs"
                          title="Qty"
                        />
                        <input
                          type="number"
                          min={1}
                          value={extraAmount}
                          onChange={(e) => setExtraAmount(e.target.value)}
                          placeholder="Harga satuan"
                          className="min-w-0 flex-1 rounded-lg border border-zinc-200 px-2.5 py-2 text-xs tabular-nums"
                        />
                      </div>
                    </div>
                    <input
                      value={extraDesc}
                      onChange={(e) => setExtraDesc(e.target.value)}
                      placeholder="Keterangan tambahan (opsional)"
                      className="w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-xs"
                    />
                    <Button
                      variant="outline"
                      disabled={busy !== null || !Number(extraAmount)}
                      onClick={() =>
                        void runAction(
                          "extra",
                          () =>
                            postHopeQuickExtra({
                              folio: selectedBill.folio!,
                              preset_key: extraKey,
                              amount: Number(extraAmount),
                              qty: Number(extraQty) || 1,
                              description: extraDesc,
                            }),
                          "Biaya ekstra berhasil ditambahkan ke Folio!",
                        )
                      }
                      className="w-full bg-white text-xs"
                    >
                      Posting Biaya Ekstra
                    </Button>
                  </div>
                )}

              {/* Itemized Lines with Finance/Owner-only Void */}
              {activeNota && (
                <div className="space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wide text-zinc-500">
                    Rincian Tagihan Aktif
                  </p>
                  {activeNota.lines.length === 0 ? (
                    <p className="rounded-xl bg-zinc-50 p-3 text-xs text-zinc-400">
                      Belum ada baris tagihan.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {activeNota.lines.map((l) => (
                        <div
                          key={l.row}
                          className="flex items-center justify-between gap-2 rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-zinc-900">
                              {l.description}
                            </p>
                            <p className="text-[10px] text-zinc-500">
                              {l.posting_date} · DPP {rp(l.amount)} + PB1 ({l.pb1_rate}%){" "}
                              {rp(l.pb1_amount)}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="font-bold text-zinc-900 tabular-nums">
                              {rp(l.total)}
                            </span>
                            {data?.can.approve_finance &&
                              l.can_void &&
                              selectedBill.folio &&
                              activeNota.document.folio_status !== "Closed" && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setVoidTarget({ row: l.row, label: l.description })
                                    setVoidReason("")
                                  }}
                                  className="rounded border border-rose-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-rose-700 hover:bg-rose-50"
                                >
                                  Void
                                </button>
                              )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {voidTarget && selectedBill.folio && (
                    <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs">
                      <p className="font-bold text-rose-900">
                        Void Baris: {voidTarget.label} (Khusus Finance / Owner)
                      </p>
                      <input
                        value={voidReason}
                        onChange={(e) => setVoidReason(e.target.value)}
                        placeholder="Alasan void wajib diisi…"
                        className="w-full rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <div className="flex gap-2">
                        <Button
                          disabled={busy !== null || !voidReason.trim()}
                          onClick={() =>
                            void runAction(
                              "void",
                              async () => {
                                await approveHopeVoid(
                                  selectedBill.folio!,
                                  voidTarget.row,
                                  voidReason.trim(),
                                )
                                setVoidTarget(null)
                              },
                              "Baris tagihan berhasil di-void (reversal tercatat di audit).",
                            )
                          }
                          className="h-8 bg-rose-600 text-xs text-white hover:bg-rose-700"
                        >
                          Konfirmasi Void
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => setVoidTarget(null)}
                          className="h-8 bg-white text-xs"
                        >
                          Batal
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Finance/Owner-only Discount & Refund */}
              {selectedBill.folio && activeNota?.document.folio_status !== "Closed" && (
                <div className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50/40 p-4">
                  <div className="flex items-center justify-between">
                    <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-amber-900">
                      <Layers className="size-3.5" />
                      Kontrol Khusus Finance &amp; Owner
                    </p>
                    {!data?.can.approve_finance && (
                      <span className="text-[10px] font-semibold text-rose-700">
                        Terkunci (Khusus Finance/Owner)
                      </span>
                    )}
                  </div>
                  {data?.can.approve_finance && (
                    <>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          onClick={() => {
                            setCtrlMode("discount")
                            setCtrlAmount("")
                            setCtrlReason("")
                          }}
                          className="h-8 flex-1 bg-white text-xs"
                        >
                          <Tag className="size-3.5" />
                          Diskon Manual
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => {
                            setCtrlMode("refund")
                            setCtrlAmount("")
                            setCtrlReason("")
                          }}
                          className="h-8 flex-1 bg-white text-xs"
                        >
                          <RotateCcw className="size-3.5" />
                          Refund Tamu
                        </Button>
                      </div>

                      {ctrlMode !== "none" && (
                        <div className="space-y-2 rounded-xl border border-amber-300 bg-white p-3 text-xs">
                          <p className="font-bold text-zinc-900">
                            {ctrlMode === "discount"
                              ? "Diskon Manual / Allowance (Wajib Alasan)"
                              : "Refund Pembayaran (Wajib Alasan)"}
                          </p>
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="number"
                              min={1}
                              value={ctrlAmount}
                              onChange={(e) => setCtrlAmount(e.target.value)}
                              placeholder="Nominal Rp"
                              className="rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs tabular-nums"
                            />
                            {ctrlMode === "refund" && (
                              <select
                                value={ctrlRefundMode}
                                onChange={(e) => setCtrlRefundMode(e.target.value)}
                                className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
                              >
                                {(data.payment_modes ?? ["Bank Transfer", "Cash", "QRIS", "Card"]).map(
                                  (m) => (
                                    <option key={m} value={m}>
                                      {m}
                                    </option>
                                  ),
                                )}
                              </select>
                            )}
                          </div>
                          <input
                            value={ctrlReason}
                            onChange={(e) => setCtrlReason(e.target.value)}
                            placeholder="Alasan wajib diisi untuk log audit…"
                            className="w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs"
                          />
                          <div className="flex gap-2">
                            <Button
                              disabled={busy !== null || !Number(ctrlAmount) || !ctrlReason.trim()}
                              onClick={() => {
                                const amt = Number(ctrlAmount)
                                const rsn = ctrlReason.trim()
                                if (ctrlMode === "discount") {
                                  void runAction(
                                    "disc",
                                    async () => {
                                      await approveHopeDiscount(selectedBill.folio!, amt, rsn)
                                      setCtrlMode("none")
                                    },
                                    `Diskon manual ${rp(amt)} berhasil disetujui.`,
                                  )
                                } else {
                                  void runAction(
                                    "ref",
                                    async () => {
                                      await approveHopeRefund(
                                        selectedBill.folio!,
                                        amt,
                                        ctrlRefundMode,
                                        rsn,
                                      )
                                      setCtrlMode("none")
                                    },
                                    `Refund ${rp(amt)} (${ctrlRefundMode}) berhasil dicatat.`,
                                  )
                                }
                              }}
                              className="h-8 bg-amber-600 text-xs text-white hover:bg-amber-700"
                            >
                              Setujui &amp; Proses
                            </Button>
                            <Button
                              variant="outline"
                              onClick={() => setCtrlMode("none")}
                              className="h-8 bg-white text-xs"
                            >
                              Batal
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* DUAL-FORMAT PRINTABLE NOTA MODAL (A4 + 3 RANGKAP DOT-MATRIX) */}
      {printOpen && activeNota && (
        <HopeNotaPrint
          nota={activeNota}
          hideOtaRate={hideOtaRate}
          onToggleHideOtaRate={(next) => {
            setHideOtaRate(next)
            if (selectedBill) void loadNota(selectedBill, next)
          }}
          onClose={() => setPrintOpen(false)}
        />
      )}
    </div>
  )
}
