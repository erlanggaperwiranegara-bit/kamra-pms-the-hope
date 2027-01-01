/* The Hope Heritage — Maintenance & Engineering Workspace (/kamra/maintenance-hope).
   Sunlit, high-contrast Maintenance screen for 78 rooms + 5 Public Areas:
   - FO-Centric Lock & Verify: technicians request room/area lock -> FO/Owner locks
     to MAINTENANCE -> technician reports repair done -> FO/Owner ACC (Dirty or Ready)
   - Optional spareparts, repair cost (IDR), and external vendor logging
   - Recurring Preventive Maintenance schedules across all 5 Public Areas,
     Gedung Timur/Barat AC units, and Genset/Utilities. */

import { useCallback, useEffect, useMemo, useState } from "react"
import { useOutletContext } from "react-router-dom"
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  History,
  Lock,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Wallet,
  Wrench,
  X,
} from "lucide-react"

import type { ShellContext } from "../AppShell"
import { Button } from "../components/ui/button"
import { Card } from "../components/ui/card"
import { getCurrentProperty } from "../lib/api"
import { serverError } from "../lib/resource"
import {
  getMaintCommandCenter,
  maintCompletePreventive,
  maintCompleteTicket,
  maintCreateTicket,
  maintFoApproveLock,
  maintFoVerifyTicket,
  maintRequestLock,
  maintSavePreventiveSchedule,
  maintStartTicket,
  type MaintCommandCenterData,
  type MaintTicket,
  type PreventiveSchedule,
} from "../lib/hopeMaintenance"

type TabId = "tickets" | "preventive" | "locked" | "costs"
type TicketFilter = "ACTIVE" | "LOCK_REQ" | "WAIT_FO" | "CLOSED" | "ALL"

const IDR = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
})
function fmtRp(n: number | undefined | null) {
  return IDR.format(Math.round(n || 0))
}

const PRIORITY_STYLE: Record<string, string> = {
  Urgent: "bg-rose-100 text-rose-800 border-rose-300",
  High: "bg-amber-100 text-amber-800 border-amber-300",
  Medium: "bg-sky-100 text-sky-800 border-sky-300",
  Low: "bg-slate-100 text-slate-700 border-slate-300",
}

const STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  Open: { label: "Baru (Open)", cls: "bg-amber-100 text-amber-900 border-amber-300" },
  "In Progress": { label: "Sedang Dikerjakan", cls: "bg-sky-100 text-sky-900 border-sky-300" },
  Resolved: { label: "Menunggu ACC FO", cls: "bg-indigo-100 text-indigo-900 border-indigo-300" },
  Closed: { label: "Selesai & Terverifikasi", cls: "bg-emerald-100 text-emerald-900 border-emerald-300" },
  Cancelled: { label: "Dibatalkan", cls: "bg-zinc-100 text-zinc-700 border-zinc-300" },
}

const ASSET_CATEGORIES = [
  "AC & HVAC",
  "Kolam Renang & Pompa",
  "Listrik & Genset",
  "Plumbing & Air",
  "Audio Visual & Auditorium",
  "Taman & Irigasi",
  "Rooftop & Waterproofing",
  "Playground & Keselamatan",
  "Lainnya",
]

function freqLabel(days: number): string {
  if (days <= 1) return "Harian"
  if (days === 7) return "Mingguan (7 hr)"
  if (days === 14) return "2 Mingguan (14 hr)"
  if (days === 30) return "Bulanan (30 hr)"
  if (days === 90) return "Triwulan (90 hr)"
  return `Setiap ${days} hari`
}

export default function HopeMaintenance() {
  const { refreshKey } = useOutletContext<ShellContext>()
  const property = getCurrentProperty()
  const [data, setData] = useState<MaintCommandCenterData | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [banner, setBanner] = useState<{ kind: "ok" | "err"; text: string } | null>(null)

  const [tab, setTab] = useState<TabId>("tickets")
  const [ticketFilter, setTicketFilter] = useState<TicketFilter>("ACTIVE")
  const [search, setSearch] = useState("")

  // Modal: Create Ticket
  const [createOpen, setCreateOpen] = useState(false)
  const [newLocType, setNewLocType] = useState<"room" | "area" | "general">("room")
  const [newRoom, setNewRoom] = useState("")
  const [newArea, setNewArea] = useState("")
  const [newSubject, setNewSubject] = useState("")
  const [newDesc, setNewDesc] = useState("")
  const [newPriority, setNewPriority] = useState<"Low" | "Medium" | "High" | "Urgent">("High")
  const [newReqLock, setNewReqLock] = useState(false)

  // Modal: Complete Ticket (with optional spareparts, cost & vendor)
  const [completeTicket, setCompleteTicket] = useState<MaintTicket | null>(null)
  const [resNote, setResNote] = useState("")
  const [resParts, setResParts] = useState("")
  const [resCost, setResCost] = useState("")
  const [resVendor, setResVendor] = useState("")

  // Modal: FO Reject / Reopen Ticket
  const [reopenTicket, setReopenTicket] = useState<MaintTicket | null>(null)
  const [reopenReason, setReopenReason] = useState("")

  // Modal: Complete Preventive Schedule
  const [doneSched, setDoneSched] = useState<PreventiveSchedule | null>(null)
  const [pmNotes, setPmNotes] = useState("")
  const [pmCost, setPmCost] = useState("")
  const [pmVendor, setPmVendor] = useState("")
  const [pmSpawnTicket, setPmSpawnTicket] = useState(false)
  const [pmDefectSubj, setPmDefectSubj] = useState("")

  // Modal: Add Preventive Schedule
  const [addPmOpen, setAddPmOpen] = useState(false)
  const [schedName, setSchedName] = useState("")
  const [schedCat, setSchedCat] = useState("AC & HVAC")
  const [schedLocType, setSchedLocType] = useState("Public Area")
  const [schedArea, setSchedArea] = useState("")
  const [schedBuilding, setSchedBuilding] = useState("")
  const [schedFreq, setSchedFreq] = useState("30")
  const [schedDue, setSchedDue] = useState("")
  const [schedChecklist, setSchedChecklist] = useState("")

  function notify(kind: "ok" | "err", text: string) {
    setBanner({ kind, text })
  }

  const load = useCallback(async () => {
    const prop = getCurrentProperty()
    if (!prop) return
    setLoading(true)
    try {
      const res = await getMaintCommandCenter(prop)
      setData(res)
    } catch (err: unknown) {
      notify("err", serverError(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const filteredTickets = useMemo(() => {
    const list = data?.tickets || []
    const q = search.trim().toLowerCase()
    return list.filter((t) => {
      if (ticketFilter === "ACTIVE" && !["Open", "In Progress"].includes(t.status)) return false
      if (ticketFilter === "LOCK_REQ" && !t.lock_requested) return false
      if (ticketFilter === "WAIT_FO" && !t.awaiting_fo_verify) return false
      if (ticketFilter === "CLOSED" && t.status !== "Closed") return false
      if (!q) return true
      const hay = [
        t.name,
        t.subject,
        t.description,
        t.room_number || "",
        t.area_name || "",
        t.vendor_name || "",
        t.spareparts_used || "",
      ]
        .join(" ")
        .toLowerCase()
      return hay.includes(q)
    })
  }, [data?.tickets, ticketFilter, search])

  async function handleCreateTicket() {
    if (!property) return
    if (!newSubject.trim() || !newDesc.trim()) {
      notify("err", "Judul dan deskripsi kerusakan wajib diisi.")
      return
    }
    setBusy(true)
    try {
      await maintCreateTicket({
        property,
        subject: newSubject.trim(),
        description: newDesc.trim(),
        priority: newPriority,
        room: newLocType === "room" ? newRoom || null : null,
        public_area: newLocType === "area" ? newArea || null : null,
        request_lock: newLocType !== "general" && newReqLock ? 1 : 0,
      })
      notify(
        "ok",
        newReqLock && newLocType !== "general"
          ? "Tiket dibuat & permintaan kunci kamar/area dikirim ke FO."
          : "Tiket Maintenance berhasil dibuat.",
      )
      setCreateOpen(false)
      setNewSubject("")
      setNewDesc("")
      setNewReqLock(false)
      await load()
    } catch (err: unknown) {
      notify("err", serverError(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleStart(t: MaintTicket) {
    setBusy(true)
    try {
      await maintStartTicket(t.name)
      notify("ok", `Tiket ${t.name} mulai dikerjakan.`)
      await load()
    } catch (err: unknown) {
      notify("err", serverError(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleRequestLock(t: MaintTicket) {
    setBusy(true)
    try {
      await maintRequestLock(t.name, t.subject)
      notify("ok", "Permintaan kunci kamar/area telah dikirim ke Front Office.")
      await load()
    } catch (err: unknown) {
      notify("err", serverError(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleFoApproveLock(t: MaintTicket) {
    setBusy(true)
    try {
      await maintFoApproveLock(t.name)
      notify("ok", "FO mengunci lokasi ke status MAINTENANCE (Out of Order).")
      await load()
    } catch (err: unknown) {
      notify("err", serverError(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleCompleteSubmit() {
    if (!completeTicket) return
    if (!resNote.trim()) {
      notify("err", "Catatan hasil perbaikan wajib diisi.")
      return
    }
    const parsedCost = resCost.trim() ? Number(resCost.replace(/[^0-9.]/g, "")) : 0
    if (Number.isNaN(parsedCost) || parsedCost < 0) {
      notify("err", "Biaya perbaikan harus angka >= 0.")
      return
    }
    setBusy(true)
    try {
      await maintCompleteTicket({
        ticket: completeTicket.name,
        resolution_note: resNote.trim(),
        spareparts_used: resParts.trim(),
        repair_cost: parsedCost,
        vendor_name: resVendor.trim(),
      })
      notify("ok", "Laporan perbaikan selesai terkirim — menunggu verifikasi ACC FO.")
      setCompleteTicket(null)
      setResNote("")
      setResParts("")
      setResCost("")
      setResVendor("")
      await load()
    } catch (err: unknown) {
      notify("err", serverError(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleFoVerify(t: MaintTicket, outcome: "Dirty" | "Ready") {
    setBusy(true)
    try {
      await maintFoVerifyTicket({ ticket: t.name, outcome })
      notify(
        "ok",
        outcome === "Ready"
          ? `FO ACC tiket ${t.name} — lokasi langsung SIAP JUAL (Ready).`
          : `FO ACC tiket ${t.name} — lokasi dikirim ke antrean Housekeeping (Dirty).`,
      )
      await load()
    } catch (err: unknown) {
      notify("err", serverError(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleFoReopenSubmit() {
    if (!reopenTicket) return
    if (!reopenReason.trim()) {
      notify("err", "Alasan penolakan wajib diisi.")
      return
    }
    setBusy(true)
    try {
      await maintFoVerifyTicket({
        ticket: reopenTicket.name,
        outcome: "Reopened",
        note: reopenReason.trim(),
      })
      notify("ok", `Tiket ${reopenTicket.name} dikembalikan ke tim Maintenance.`)
      setReopenTicket(null)
      setReopenReason("")
      await load()
    } catch (err: unknown) {
      notify("err", serverError(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleDonePreventiveSubmit() {
    if (!doneSched) return
    const parsedCost = pmCost.trim() ? Number(pmCost.replace(/[^0-9.]/g, "")) : 0
    if (Number.isNaN(parsedCost) || parsedCost < 0) {
      notify("err", "Biaya harus angka >= 0.")
      return
    }
    setBusy(true)
    try {
      const res = await maintCompletePreventive({
        schedule: doneSched.name,
        notes: pmNotes.trim(),
        repair_cost: parsedCost,
        vendor_name: pmVendor.trim(),
        create_defect_ticket: pmSpawnTicket ? 1 : 0,
        defect_subject: pmDefectSubj.trim(),
      })
      notify(
        "ok",
        res.spawned_ticket
          ? `Perawatan berkala dicatat (jadwal berikut ${res.next_due_date}) + Tiket ${res.spawned_ticket} dibuat.`
          : `Perawatan berkala selesai! Jadwal berikutnya: ${res.next_due_date}.`,
      )
      setDoneSched(null)
      setPmNotes("")
      setPmCost("")
      setPmVendor("")
      setPmSpawnTicket(false)
      setPmDefectSubj("")
      await load()
    } catch (err: unknown) {
      notify("err", serverError(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleAddPreventiveSubmit() {
    if (!property) return
    if (!schedName.trim()) {
      notify("err", "Nama jadwal wajib diisi.")
      return
    }
    setBusy(true)
    try {
      await maintSavePreventiveSchedule({
        property,
        schedule_name: schedName.trim(),
        asset_category: schedCat,
        location_type: schedLocType,
        frequency_days: Number(schedFreq) || 30,
        next_due_date: schedDue || undefined,
        public_area: schedLocType === "Public Area" ? schedArea || null : null,
        building: schedLocType === "Gedung / Lantai" ? schedBuilding : "",
        checklist_notes: schedChecklist.trim(),
      })
      notify("ok", "Jadwal Perawatan Berkala baru berhasil ditambahkan.")
      setAddPmOpen(false)
      setSchedName("")
      setSchedChecklist("")
      await load()
    } catch (err: unknown) {
      notify("err", serverError(err))
    } finally {
      setBusy(false)
    }
  }

  const c = data?.counts

  return (
    <div className="min-h-screen bg-gradient-to-br from-amber-50/70 via-white to-orange-50/40 pb-12">
      <div className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6">
        {/* Feedback banner */}
        {banner && (
          <div
            className={`flex items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-sm ${
              banner.kind === "ok"
                ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                : "border-rose-300 bg-rose-50 text-rose-900"
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="rounded p-0.5 hover:bg-black/5"
              aria-label="Tutup notifikasi"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-amber-200/80 bg-white/95 p-5 shadow-sm">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                <Wrench className="h-3.5 w-3.5" />
                Departemen Maintenance &amp; Engineering
              </span>
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800 border border-emerald-200">
                FO-Centric Lock &amp; Verify
              </span>
            </div>
            <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-zinc-900">
              Pusat Perbaikan &amp; Perawatan — The Hope Heritage
            </h1>
            <p className="mt-0.5 text-sm text-zinc-600">
              Tiket kerusakan 78 kamar &amp; 5 area umum, catatan sparepart/biaya/vendor luar, serta jadwal perawatan berkala (Preventive Maintenance).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              className="h-9 gap-1.5 border-amber-200 bg-white text-xs text-zinc-700 hover:bg-amber-50"
              onClick={() => void load()}
              disabled={loading || busy}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Muat Ulang
            </Button>
            <Button
              className="h-9 gap-1.5 bg-amber-600 text-xs font-semibold text-white hover:bg-amber-700"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              Lapor Kerusakan Baru
            </Button>
          </div>
        </div>

        {/* Policy strip */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200/70 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-950">
          <ShieldCheck className="h-4 w-4 shrink-0 text-amber-700" />
          <span className="font-semibold">Alur Operasional Aktif:</span>
          <span>1) Teknisi klik <strong>Minta Kunci</strong> → FO/Owner yang mengunci kamar ke <strong>MAINTENANCE</strong></span>
          <span className="text-amber-400">·</span>
          <span>2) Catat <strong>Sparepart, Biaya &amp; Vendor</strong> (opsional)</span>
          <span className="text-amber-400">·</span>
          <span>3) Selesai perbaikan → <strong>Menunggu ACC FO</strong> (kirim ke HK atau Ready)</span>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Card className="border-amber-200/80 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
              <span>Tiket Aktif</span>
              <Wrench className="h-4 w-4 text-amber-600" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-zinc-900">
              {(c?.open || 0) + (c?.in_progress || 0)}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              {c?.open || 0} Baru · {c?.in_progress || 0} Dikerjakan
            </div>
          </Card>

          <Card className="border-rose-200/80 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
              <span>Minta Kunci FO</span>
              <Lock className="h-4 w-4 text-rose-600" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-rose-700">
              {c?.lock_requests_pending || 0}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              Menunggu FO kunci kamar/area
            </div>
          </Card>

          <Card className="border-indigo-200/80 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
              <span>Menunggu ACC FO</span>
              <ClipboardCheck className="h-4 w-4 text-indigo-600" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-indigo-700">
              {c?.waiting_fo_verify || 0}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              Selesai diperbaiki, cek FO
            </div>
          </Card>

          <Card className="border-orange-200/80 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
              <span>Terkunci Maintenance</span>
              <AlertTriangle className="h-4 w-4 text-orange-600" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-orange-700">
              {(c?.rooms_in_maintenance || 0) + (c?.areas_in_maintenance || 0)}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              {c?.rooms_in_maintenance || 0} Kamar · {c?.areas_in_maintenance || 0} Area Umum
            </div>
          </Card>

          <Card className="border-emerald-200/80 bg-white p-4 shadow-sm col-span-2 lg:col-span-1">
            <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
              <span>Biaya Bulan Ini</span>
              <Wallet className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="mt-1.5 text-xl font-bold text-emerald-800">
              {fmtRp(c?.total_cost_this_month)}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              Preventive: {c?.preventive_overdue || 0} telat · {c?.preventive_due_soon || 0} segera
            </div>
          </Card>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-amber-200/70 pb-3">
          {[
            { id: "tickets" as TabId, label: "Antrean Perbaikan", icon: Wrench, badge: (c?.open || 0) + (c?.in_progress || 0) + (c?.waiting_fo_verify || 0) },
            { id: "preventive" as TabId, label: "Perawatan Berkala (Preventive)", icon: CalendarClock, badge: (c?.preventive_overdue || 0) + (c?.preventive_due_soon || 0) },
            { id: "locked" as TabId, label: "Kamar & Area Terkunci", icon: Lock, badge: (c?.rooms_in_maintenance || 0) + (c?.areas_in_maintenance || 0) },
            { id: "costs" as TabId, label: "Biaya & Riwayat Log", icon: History, badge: 0 },
          ].map((t) => {
            const Icon = t.icon
            const active = tab === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition-all ${
                  active
                    ? "bg-amber-600 text-white shadow-sm"
                    : "border border-amber-200/80 bg-white text-zinc-700 hover:bg-amber-50"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
                {t.badge > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      active ? "bg-white/20 text-white" : "bg-amber-100 text-amber-900"
                    }`}
                  >
                    {t.badge}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* TAB 1: ANTREAN PERBAIKAN */}
        {tab === "tickets" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: "ACTIVE" as TicketFilter, label: `Aktif (${(c?.open || 0) + (c?.in_progress || 0)})` },
                  { id: "LOCK_REQ" as TicketFilter, label: `Minta Kunci FO (${c?.lock_requests_pending || 0})` },
                  { id: "WAIT_FO" as TicketFilter, label: `Menunggu ACC FO (${c?.waiting_fo_verify || 0})` },
                  { id: "CLOSED" as TicketFilter, label: "Selesai / Terverifikasi" },
                  { id: "ALL" as TicketFilter, label: "Semua" },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setTicketFilter(f.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      ticketFilter === f.id
                        ? "bg-zinc-900 text-white"
                        : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-zinc-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari kamar, area, vendor, tiket..."
                  className="h-8 w-full rounded-md border border-zinc-200 bg-white pl-8 pr-2.5 text-xs focus:border-amber-500 focus:outline-none"
                />
              </div>
            </div>

            {filteredTickets.length === 0 ? (
              <Card className="border-dashed border-amber-200 bg-white/80 p-10 text-center">
                <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
                <p className="mt-2 text-sm font-semibold text-zinc-800">
                  Tidak ada tiket pada filter ini
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  Semua kamar dan 5 area umum berjalan normal. Klik &ldquo;Lapor Kerusakan Baru&rdquo; jika ada temuan di lapangan.
                </p>
              </Card>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {filteredTickets.map((t) => {
                  const st = STATUS_STYLE[t.status] || { label: t.status, cls: "bg-zinc-100 text-zinc-800 border-zinc-200" }
                  const prCls = PRIORITY_STYLE[t.priority] || PRIORITY_STYLE.Medium
                  return (
                    <Card
                      key={t.name}
                      className={`flex flex-col justify-between gap-3 border bg-white p-4 shadow-sm ${
                        t.lock_requested
                          ? "border-rose-300 ring-1 ring-rose-200"
                          : t.awaiting_fo_verify
                            ? "border-indigo-300 ring-1 ring-indigo-100"
                            : "border-zinc-200"
                      }`}
                    >
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] font-semibold text-zinc-500">{t.name}</span>
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${prCls}`}>
                            {t.priority}
                          </span>
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}>
                            {st.label}
                          </span>
                          {t.room_number && (
                            <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                              Kamar {t.room_number} {t.building ? `· ${t.building}` : ""}
                            </span>
                          )}
                          {t.area_name && (
                            <span className="rounded-full bg-teal-50 border border-teal-200 px-2 py-0.5 text-[10px] font-semibold text-teal-900">
                              Area {t.area_name}
                            </span>
                          )}
                          {t.is_locked && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 border border-orange-300 px-2 py-0.5 text-[10px] font-bold text-orange-900">
                              <Lock className="h-2.5 w-2.5" /> TERKUNCI MAINTENANCE
                            </span>
                          )}
                          {t.lock_requested && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 border border-rose-300 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                              <AlertTriangle className="h-2.5 w-2.5" /> MINTA KUNCI FO
                            </span>
                          )}
                        </div>

                        <h3 className="text-sm font-bold text-zinc-900">{t.subject}</h3>
                        {t.description && (
                          <p className="whitespace-pre-line text-xs text-zinc-600">{t.description}</p>
                        )}

                        {(t.resolution_note || t.spareparts_used || t.repair_cost > 0 || t.vendor_name) && (
                          <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/50 p-2.5 text-xs space-y-1">
                            {t.resolution_note && (
                              <div className="text-zinc-800">
                                <span className="font-semibold">Hasil Perbaikan:</span> {t.resolution_note}
                              </div>
                            )}
                            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-zinc-600">
                              {t.spareparts_used && <span><strong>Sparepart:</strong> {t.spareparts_used}</span>}
                              {t.repair_cost > 0 && (
                                <span className="font-semibold text-emerald-800">
                                  Biaya: {fmtRp(t.repair_cost)}
                                </span>
                              )}
                              {t.vendor_name && <span><strong>Vendor:</strong> {t.vendor_name}</span>}
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-zinc-400">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" /> Dibuat {t.creation}
                          </span>
                          {t.resolved_on && (
                            <span>Selesai {t.resolved_on} ({t.resolved_by_name})</span>
                          )}
                          {t.fo_verified_on && (
                            <span className="text-emerald-700 font-medium">
                              ACC FO ({t.fo_verification_outcome}) oleh {t.fo_verified_by_name}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Actions */}
                      <div className="flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-2.5">
                        {t.status === "Open" && (
                          <Button
                            variant="outline"
                            className="h-8 gap-1 px-3 text-xs border-sky-200 text-sky-800 hover:bg-sky-50"
                            disabled={busy}
                            onClick={() => void handleStart(t)}
                          >
                            <Play className="h-3 w-3" /> Mulai Kerjakan
                          </Button>
                        )}

                        {["Open", "In Progress"].includes(t.status) && (t.room || t.public_area) && !t.is_locked && !t.lock_requested && (
                          <Button
                            variant="outline"
                            className="h-8 gap-1 px-3 text-xs border-rose-200 text-rose-700 hover:bg-rose-50"
                            disabled={busy}
                            onClick={() => void handleRequestLock(t)}
                          >
                            <Lock className="h-3 w-3" /> Minta Kunci FO
                          </Button>
                        )}

                        {["Open", "In Progress"].includes(t.status) && (t.room || t.public_area) && !t.is_locked && data?.can.is_fo_approver && (
                          <Button
                            variant="outline"
                            className="h-8 gap-1 px-3 text-xs border-orange-300 bg-orange-50 text-orange-900 hover:bg-orange-100"
                            disabled={busy}
                            onClick={() => void handleFoApproveLock(t)}
                          >
                            <ShieldCheck className="h-3 w-3" /> FO Kunci MAINTENANCE
                          </Button>
                        )}

                        {["Open", "In Progress"].includes(t.status) && (
                          <Button
                            className="h-8 gap-1 px-3 text-xs bg-emerald-600 text-white hover:bg-emerald-700"
                            disabled={busy}
                            onClick={() => {
                              setCompleteTicket(t)
                              setResNote("")
                              setResParts(t.spareparts_used || "")
                              setResCost(t.repair_cost ? String(t.repair_cost) : "")
                              setResVendor(t.vendor_name || "")
                            }}
                          >
                            <CheckCircle2 className="h-3 w-3" /> Lapor Selesai ke FO
                          </Button>
                        )}

                        {t.awaiting_fo_verify && data?.can.is_fo_approver && (
                          <>
                            <Button
                              className="h-8 gap-1 px-3 text-xs bg-amber-600 text-white hover:bg-amber-700"
                              disabled={busy}
                              onClick={() => void handleFoVerify(t, "Dirty")}
                            >
                              <Sparkles className="h-3 w-3" /> ACC FO → HK (Dirty)
                            </Button>
                            <Button
                              className="h-8 gap-1 px-3 text-xs bg-emerald-600 text-white hover:bg-emerald-700"
                              disabled={busy}
                              onClick={() => void handleFoVerify(t, "Ready")}
                            >
                              <CheckCircle2 className="h-3 w-3" /> ACC FO → Ready
                            </Button>
                            <Button
                              variant="outline"
                              className="h-8 gap-1 px-3 text-xs border-rose-200 text-rose-700 hover:bg-rose-50"
                              disabled={busy}
                              onClick={() => {
                                setReopenTicket(t)
                                setReopenReason("")
                              }}
                            >
                              <RotateCcw className="h-3 w-3" /> Tolak
                            </Button>
                          </>
                        )}

                        {t.awaiting_fo_verify && !data?.can.is_fo_approver && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2.5 py-1 text-[11px] font-medium text-indigo-800">
                            <ShieldCheck className="h-3.5 w-3.5" /> Menunggu verifikasi &amp; pembukaan kamar oleh FO
                          </span>
                        )}
                      </div>
                    </Card>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: PREVENTIVE MAINTENANCE */}
        {tab === "preventive" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-zinc-900">
                  Jadwal Perawatan Berkala (Preventive Maintenance)
                </h2>
                <p className="text-xs text-zinc-600">
                  Mencakup 5 Area Umum (Kolam Renang, Taman, Area Bermain Anak, Auditorium, Rooftop), AC Gedung Timur &amp; Barat, serta Genset &amp; Pompa.
                </p>
              </div>
              {data?.can.manage_schedules && (
                <Button
                  className="h-8 gap-1.5 bg-amber-600 px-3 text-xs text-white hover:bg-amber-700"
                  onClick={() => setAddPmOpen(true)}
                >
                  <Plus className="h-3.5 w-3.5" /> Tambah Jadwal Berkala
                </Button>
              )}
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              {(data?.preventive_schedules || []).map((sc) => {
                const badgeCls =
                  sc.due_status === "OVERDUE"
                    ? "bg-rose-100 text-rose-800 border-rose-300"
                    : sc.due_status === "DUE_SOON"
                      ? "bg-amber-100 text-amber-900 border-amber-300"
                      : "bg-emerald-50 text-emerald-800 border-emerald-200"
                const dueText =
                  sc.due_status === "OVERDUE"
                    ? `Terlambat ${Math.abs(sc.days_delta)} hari (${sc.next_due_date})`
                    : sc.days_delta === 0
                      ? `Jatuh Tempo HARI INI (${sc.next_due_date})`
                      : sc.due_status === "DUE_SOON"
                        ? `${sc.days_delta} hari lagi (${sc.next_due_date})`
                        : `Jadwal: ${sc.next_due_date}`
                return (
                  <Card key={sc.name} className="flex flex-col justify-between gap-3 border-zinc-200 bg-white p-4 shadow-sm">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-[10px] font-semibold text-amber-900">
                          {sc.asset_category} · {freqLabel(sc.frequency_days)}
                        </span>
                        <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${badgeCls}`}>
                          {dueText}
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-zinc-900">{sc.schedule_name}</h3>
                      {sc.checklist_notes && (
                        <p className="rounded-lg bg-zinc-50 p-2.5 text-xs text-zinc-600 border border-zinc-100">
                          <strong>Checklist:</strong> {sc.checklist_notes}
                        </p>
                      )}
                      {sc.last_done_date && (
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-zinc-500">
                          <span>Terakhir dikerjakan: <strong>{sc.last_done_date}</strong> ({sc.last_done_by_name})</span>
                          {sc.last_cost > 0 && <span className="text-emerald-700 font-semibold">{fmtRp(sc.last_cost)}</span>}
                          {sc.last_vendor && <span>Vendor: {sc.last_vendor}</span>}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center justify-end border-t border-zinc-100 pt-2.5">
                      <Button
                        className="h-8 gap-1.5 bg-emerald-600 px-3 text-xs text-white hover:bg-emerald-700"
                        disabled={busy}
                        onClick={() => {
                          setDoneSched(sc)
                          setPmNotes("")
                          setPmCost("")
                          setPmVendor(sc.last_vendor || "")
                          setPmSpawnTicket(false)
                          setPmDefectSubj("")
                        }}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Catat Selesai
                      </Button>
                    </div>
                  </Card>
                )
              })}
            </div>
          </div>
        )}

        {/* TAB 3: KAMAR & AREA TERKUNCI */}
        {tab === "locked" && (
          <div className="grid gap-4 md:grid-cols-2">
            <Card className="border-orange-200 bg-white p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-zinc-900">
                  Kamar Terkunci MAINTENANCE ({data?.locked_rooms.length || 0})
                </h2>
                <Lock className="h-4 w-4 text-orange-600" />
              </div>
              {(data?.locked_rooms || []).length === 0 ? (
                <p className="text-xs text-zinc-500 py-4 text-center">
                  Tidak ada kamar yang sedang terkunci Out of Order. Seluruh 78 kamar aktif beroperasi.
                </p>
              ) : (
                <div className="space-y-2">
                  {(data?.locked_rooms || []).map((r) => (
                    <div key={r.name} className="rounded-lg border border-orange-200 bg-orange-50/50 p-3 text-xs">
                      <div className="font-bold text-orange-950">
                        Kamar {r.room_number} {r.building ? `· ${r.building}` : ""} {r.floor ? `· Lt ${r.floor}` : ""}
                      </div>
                      <div className="mt-0.5 text-zinc-700">{r.notes || "Sedang dalam perbaikan."}</div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="border-teal-200 bg-white p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-zinc-900">
                  Area Umum Terkunci MAINTENANCE ({data?.locked_areas.length || 0})
                </h2>
                <Lock className="h-4 w-4 text-teal-600" />
              </div>
              {(data?.locked_areas || []).length === 0 ? (
                <p className="text-xs text-zinc-500 py-4 text-center">
                  Kelima area umum (Taman, Auditorium, Kolam Renang, Area Bermain Anak, Rooftop) tidak sedang terkunci Maintenance.
                </p>
              ) : (
                <div className="space-y-2">
                  {(data?.locked_areas || []).map((a) => (
                    <div key={a.name} className="rounded-lg border border-teal-200 bg-teal-50/50 p-3 text-xs">
                      <div className="font-bold text-teal-950">{a.area_name}</div>
                      <div className="mt-0.5 text-zinc-700">{a.maintenance_reason || "Sedang perbaikan."}</div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        )}

        {/* TAB 4: BIAYA & RIWAYAT LOG */}
        {tab === "costs" && (
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="border-emerald-200/80 bg-white p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-zinc-900">
                  Rekap Biaya Perbaikan per Lokasi (Top 10)
                </h2>
                <Wallet className="h-4 w-4 text-emerald-600" />
              </div>
              {(data?.cost_summary || []).length === 0 ? (
                <p className="py-6 text-center text-xs text-zinc-500">
                  Belum ada biaya sparepart/vendor yang tercatat pada tiket perbaikan.
                </p>
              ) : (
                <div className="divide-y divide-zinc-100 text-xs">
                  {(data?.cost_summary || []).map((row) => (
                    <div key={row.location} className="flex items-center justify-between py-2.5">
                      <div>
                        <div className="font-semibold text-zinc-900">{row.location}</div>
                        <div className="text-[11px] text-zinc-500">{row.tickets} tiket tercatat</div>
                      </div>
                      <div className="font-bold text-emerald-800">{fmtRp(row.total_cost)}</div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="border-zinc-200 bg-white p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-zinc-900">
                  Log Audit Maintenance Permanen (Terbaru)
                </h2>
                <History className="h-4 w-4 text-zinc-500" />
              </div>
              {(data?.recent_logs || []).length === 0 ? (
                <p className="py-6 text-center text-xs text-zinc-500">Belum ada riwayat log maintenance.</p>
              ) : (
                <div className="max-h-96 space-y-2 overflow-y-auto pr-1 text-xs">
                  {(data?.recent_logs || []).map((lg) => (
                    <div key={lg.name} className="rounded-lg border border-zinc-100 bg-zinc-50/80 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-zinc-900">
                          {lg.room_number ? `Kamar ${lg.room_number}` : lg.area_name || lg.target_type}
                        </span>
                        <span className="text-[10px] text-zinc-400">{lg.logged_on}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-amber-900 font-medium">
                        {lg.from_status} → {lg.to_status}
                      </div>
                      {lg.reason && <div className="mt-0.5 text-[11px] text-zinc-600">{lg.reason}</div>}
                      <div className="mt-0.5 text-[10px] text-zinc-400">Oleh: {lg.actor_name}</div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        )}
      </div>

      {/* MODAL: CREATE TICKET */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-amber-200 bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-zinc-900">Lapor Kerusakan / Tiket Maintenance Baru</h3>
                <p className="mt-0.5 text-xs text-zinc-500">
                  Pilih kamar, 5 area umum, atau fasilitas gedung. Jika perlu kamar dikunci, centang permintaan kunci ke FO.
                </p>
              </div>
              <button type="button" onClick={() => setCreateOpen(false)} className="rounded p-1 hover:bg-zinc-100">
                <X className="h-4 w-4 text-zinc-500" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-zinc-700">Jenis Lokasi</label>
                <div className="mt-1 grid grid-cols-3 gap-2">
                  {[
                    { id: "room" as const, label: "Kamar (78)" },
                    { id: "area" as const, label: "5 Area Umum" },
                    { id: "general" as const, label: "Utilitas Gedung" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setNewLocType(opt.id)}
                      className={`rounded-lg border px-2 py-1.5 font-semibold ${
                        newLocType === opt.id
                          ? "border-amber-500 bg-amber-50 text-amber-900"
                          : "border-zinc-200 bg-white text-zinc-600"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {newLocType === "room" && (
                <div>
                  <label className="font-semibold text-zinc-700">Pilih Kamar</label>
                  <select
                    className="mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-2 text-xs"
                    value={newRoom}
                    onChange={(e) => setNewRoom(e.target.value)}
                  >
                    <option value="">-- Pilih Nomor Kamar --</option>
                    {(data?.rooms_lookup || []).map((r) => (
                      <option key={r.name} value={r.name}>
                        Kamar {r.room_number} ({r.building || "Gedung"} · Lt {r.floor || "-"} · {r.housekeeping_status})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {newLocType === "area" && (
                <div>
                  <label className="font-semibold text-zinc-700">Pilih Area Umum</label>
                  <select
                    className="mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-2 text-xs"
                    value={newArea}
                    onChange={(e) => setNewArea(e.target.value)}
                  >
                    <option value="">-- Pilih 5 Area Umum --</option>
                    {(data?.areas_lookup || []).map((a) => (
                      <option key={a.name} value={a.name}>
                        {a.area_name} ({a.area_status})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="font-semibold text-zinc-700">Judul Kerusakan *</label>
                  <input
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 px-2.5 text-xs"
                    placeholder="Contoh: AC bocor air / Keran macet"
                    value={newSubject}
                    onChange={(e) => setNewSubject(e.target.value)}
                  />
                </div>
                <div>
                  <label className="font-semibold text-zinc-700">Prioritas</label>
                  <select
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2 text-xs"
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as "Low" | "Medium" | "High" | "Urgent")}
                  >
                    <option value="Urgent">Urgent</option>
                    <option value="High">High</option>
                    <option value="Medium">Medium</option>
                    <option value="Low">Low</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-semibold text-zinc-700">Detail Kerusakan *</label>
                <textarea
                  rows={3}
                  className="mt-1 w-full rounded-md border border-zinc-200 p-2 text-xs"
                  placeholder="Jelaskan kondisi kerusakan dan gejala yang ditemukan..."
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                />
              </div>

              {newLocType !== "general" && (
                <label className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50/60 p-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newReqLock}
                    onChange={(e) => setNewReqLock(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span className="text-[11px] text-rose-900">
                    <strong>Minta FO Kunci ke MAINTENANCE (Out of Order)</strong> — kerusakan berat &amp; lokasi tidak layak dipakai sementara. FO akan menerima alert untuk mengunci aman.
                  </span>
                </label>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-100">
              <Button variant="outline" className="h-8 text-xs" onClick={() => setCreateOpen(false)}>
                Batal
              </Button>
              <Button
                className="h-8 bg-amber-600 text-xs text-white hover:bg-amber-700"
                disabled={busy}
                onClick={() => void handleCreateTicket()}
              >
                Simpan Tiket
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: COMPLETE TICKET (SPAREPARTS, COST, VENDOR) */}
      {completeTicket && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-emerald-200 bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-zinc-900">Lapor Perbaikan Selesai ke FO</h3>
                <p className="mt-0.5 text-xs text-zinc-500">
                  {completeTicket.name} — {completeTicket.subject}. Setelah dikirim, FO akan memeriksa hasil perbaikan sebelum kamar/area dibuka kembali.
                </p>
              </div>
              <button type="button" onClick={() => setCompleteTicket(null)} className="rounded p-1 hover:bg-zinc-100">
                <X className="h-4 w-4 text-zinc-500" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-zinc-700">Catatan Tindakan Perbaikan *</label>
                <textarea
                  rows={3}
                  className="mt-1 w-full rounded-md border border-zinc-200 p-2 text-xs"
                  placeholder="Contoh: Ganti kapasitor fan outdoor, tambah freon, uji dingin 18°C normal."
                  value={resNote}
                  onChange={(e) => setResNote(e.target.value)}
                />
              </div>
              <div>
                <label className="font-semibold text-zinc-700">Sparepart / Material Digunakan (Opsional)</label>
                <input
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 px-2.5 text-xs"
                  placeholder="Contoh: Kapasitor 35uF, Seal karet 1/2 inch"
                  value={resParts}
                  onChange={(e) => setResParts(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold text-zinc-700">Biaya Perbaikan Rp (Opsional)</label>
                  <input
                    type="number"
                    min={0}
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 px-2.5 text-xs"
                    placeholder="0"
                    value={resCost}
                    onChange={(e) => setResCost(e.target.value)}
                  />
                </div>
                <div>
                  <label className="font-semibold text-zinc-700">Vendor Luar (Opsional)</label>
                  <input
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 px-2.5 text-xs"
                    placeholder="Contoh: CV Sejuk Jaya"
                    value={resVendor}
                    onChange={(e) => setResVendor(e.target.value)}
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-100">
              <Button variant="outline" className="h-8 text-xs" onClick={() => setCompleteTicket(null)}>
                Batal
              </Button>
              <Button
                className="h-8 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                disabled={busy}
                onClick={() => void handleCompleteSubmit()}
              >
                Kirim ke Antrean ACC FO
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: FO REJECT / REOPEN */}
      {reopenTicket && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-zinc-900">Tolak &amp; Kembalikan ke Tim Maintenance</h3>
                <p className="mt-0.5 text-xs text-zinc-500">
                  Tuliskan alasan penolakan agar teknisi tahu apa yang perlu diperbaiki ulang pada {reopenTicket.name}.
                </p>
              </div>
              <button type="button" onClick={() => setReopenTicket(null)} className="rounded p-1 hover:bg-zinc-100">
                <X className="h-4 w-4 text-zinc-500" />
              </button>
            </div>
            <textarea
              rows={3}
              className="w-full rounded-md border border-zinc-200 p-2 text-xs"
              placeholder="Contoh: Air masih menetes dari sambungan pipa bawah wastafel."
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-100">
              <Button variant="outline" className="h-8 text-xs" onClick={() => setReopenTicket(null)}>
                Batal
              </Button>
              <Button
                className="h-8 bg-rose-600 text-xs text-white hover:bg-rose-700"
                disabled={busy}
                onClick={() => void handleFoReopenSubmit()}
              >
                Kembalikan ke Maintenance
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: COMPLETE PREVENTIVE SCHEDULE */}
      {doneSched && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-emerald-200 bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-zinc-900">Catat Perawatan Berkala Selesai</h3>
                <p className="mt-0.5 text-xs text-zinc-500">{doneSched.schedule_name}</p>
              </div>
              <button type="button" onClick={() => setDoneSched(null)} className="rounded p-1 hover:bg-zinc-100">
                <X className="h-4 w-4 text-zinc-500" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              {doneSched.checklist_notes && (
                <div className="rounded-lg bg-amber-50 p-2.5 text-[11px] text-amber-950 border border-amber-200">
                  <strong>Standar Checklist:</strong> {doneSched.checklist_notes}
                </div>
              )}
              <div>
                <label className="font-semibold text-zinc-700">Catatan Hasil Pengecekan</label>
                <textarea
                  rows={2}
                  className="mt-1 w-full rounded-md border border-zinc-200 p-2 text-xs"
                  placeholder="Contoh: pH 7.4 stabil, filter sudah di-backwash, kondisi normal."
                  value={pmNotes}
                  onChange={(e) => setPmNotes(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold text-zinc-700">Biaya Rp (Opsional)</label>
                  <input
                    type="number"
                    min={0}
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 px-2.5 text-xs"
                    placeholder="0"
                    value={pmCost}
                    onChange={(e) => setPmCost(e.target.value)}
                  />
                </div>
                <div>
                  <label className="font-semibold text-zinc-700">Vendor (Opsional)</label>
                  <input
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 px-2.5 text-xs"
                    placeholder="Internal / Nama Vendor"
                    value={pmVendor}
                    onChange={(e) => setPmVendor(e.target.value)}
                  />
                </div>
              </div>
              <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/50 p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pmSpawnTicket}
                  onChange={(e) => setPmSpawnTicket(e.target.checked)}
                  className="mt-0.5"
                />
                <span className="text-[11px] text-zinc-800">
                  Ada temuan kerusakan saat inspeksi → <strong>buat Tiket Maintenance otomatis</strong>
                </span>
              </label>
              {pmSpawnTicket && (
                <input
                  className="h-8 w-full rounded-md border border-zinc-200 px-2.5 text-xs"
                  placeholder="Judul temuan kerusakan..."
                  value={pmDefectSubj}
                  onChange={(e) => setPmDefectSubj(e.target.value)}
                />
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-100">
              <Button variant="outline" className="h-8 text-xs" onClick={() => setDoneSched(null)}>
                Batal
              </Button>
              <Button
                className="h-8 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                disabled={busy}
                onClick={() => void handleDonePreventiveSubmit()}
              >
                Simpan &amp; Jadwalkan Berikutnya
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ADD PREVENTIVE SCHEDULE */}
      {addPmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-amber-200 bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-zinc-900">Tambah Jadwal Perawatan Berkala</h3>
                <p className="mt-0.5 text-xs text-zinc-500">
                  Atur rutinitas pengecekan untuk fasilitas kamar, gedung, atau 5 area umum.
                </p>
              </div>
              <button type="button" onClick={() => setAddPmOpen(false)} className="rounded p-1 hover:bg-zinc-100">
                <X className="h-4 w-4 text-zinc-500" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-zinc-700">Nama Jadwal *</label>
                <input
                  className="mt-1 h-8 w-full rounded-md border border-zinc-200 px-2.5 text-xs"
                  placeholder="Contoh: Cek Water Heater Lantai 2 Gedung Barat"
                  value={schedName}
                  onChange={(e) => setSchedName(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold text-zinc-700">Kategori Aset</label>
                  <select
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2 text-xs"
                    value={schedCat}
                    onChange={(e) => setSchedCat(e.target.value)}
                  >
                    {ASSET_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-zinc-700">Frekuensi (Hari)</label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 px-2.5 text-xs"
                    value={schedFreq}
                    onChange={(e) => setSchedFreq(e.target.value)}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold text-zinc-700">Lokasi</label>
                  <select
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2 text-xs"
                    value={schedLocType}
                    onChange={(e) => setSchedLocType(e.target.value)}
                  >
                    <option value="Public Area">Public Area</option>
                    <option value="Gedung / Lantai">Gedung / Lantai</option>
                    <option value="Utilitas Umum">Utilitas Umum</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-zinc-700">Jatuh Tempo Awal</label>
                  <input
                    type="date"
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 px-2.5 text-xs"
                    value={schedDue}
                    onChange={(e) => setSchedDue(e.target.value)}
                  />
                </div>
              </div>
              {schedLocType === "Public Area" && (
                <div>
                  <label className="font-semibold text-zinc-700">Area Umum</label>
                  <select
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2 text-xs"
                    value={schedArea}
                    onChange={(e) => setSchedArea(e.target.value)}
                  >
                    <option value="">-- Pilih Area --</option>
                    {(data?.areas_lookup || []).map((a) => (
                      <option key={a.name} value={a.name}>
                        {a.area_name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {schedLocType === "Gedung / Lantai" && (
                <div>
                  <label className="font-semibold text-zinc-700">Gedung</label>
                  <select
                    className="mt-1 h-8 w-full rounded-md border border-zinc-200 bg-white px-2 text-xs"
                    value={schedBuilding}
                    onChange={(e) => setSchedBuilding(e.target.value)}
                  >
                    <option value="Semua Gedung">Semua Gedung</option>
                    <option value="Gedung Timur">Gedung Timur</option>
                    <option value="Gedung Barat">Gedung Barat</option>
                  </select>
                </div>
              )}
              <div>
                <label className="font-semibold text-zinc-700">Checklist Pengecekan</label>
                <textarea
                  rows={2}
                  className="mt-1 w-full rounded-md border border-zinc-200 p-2 text-xs"
                  placeholder="Poin-poin yang wajib dicek teknisi..."
                  value={schedChecklist}
                  onChange={(e) => setSchedChecklist(e.target.value)}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-100">
              <Button variant="outline" className="h-8 text-xs" onClick={() => setAddPmOpen(false)}>
                Batal
              </Button>
              <Button
                className="h-8 bg-amber-600 text-xs text-white hover:bg-amber-700"
                disabled={busy}
                onClick={() => void handleAddPreventiveSubmit()}
              >
                Simpan Jadwal
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
