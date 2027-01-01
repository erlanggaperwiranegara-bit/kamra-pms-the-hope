/* The Hope Heritage — Housekeeping Workspace (/kamra/housekeeping-hope).
   Bright, mobile/tablet-ready Housekeeping screen for 78 rooms + 5 Public Areas:
   - Priority queue without SLA timers (Back-to-Back > FO Rejected > Dirty Reguler)
   - Mandatory 100% checklist gating before "Lapor Selesai ke FO" (never marks Ready directly)
   - Direct Maintenance defect ticket reporting from any Room or Public Area
   - Lost & Found quick logger + staff assignment by floor/wing. */

import { useCallback, useEffect, useMemo, useState } from "react"
import { useOutletContext } from "react-router-dom"
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ClipboardCheck,
  PackageSearch,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trees,
  UserCheck,
  Waves,
  Wrench,
  X,
} from "lucide-react"
import type { ShellContext } from "../AppShell"
import {
  assignHkRoomStaff,
  getHkCommandCenter,
  logHkLostAndFound,
  reportHkDefect,
  submitHkAreaClean,
  submitHkRoomClean,
  type HkPriorityBucket,
  type HopeChecklistItem,
  type HopeHkArea,
  type HopeHkCommandCenter,
  type HopeHkRoom,
} from "../lib/hopeHousekeeping"
import { serverError } from "../lib/resource"
import { cn } from "../lib/utils"
import { Button } from "../components/ui/button"

type HkTab = "rooms" | "areas" | "reports"

const BUCKET_TONE: Record<
  HkPriorityBucket,
  { card: string; badge: string; short: string }
> = {
  URGENT_BACK_TO_BACK: {
    card: "border-rose-300 bg-rose-50/70",
    badge: "bg-rose-600 text-white",
    short: "BACK-TO-BACK",
  },
  FO_REJECTED: {
    card: "border-amber-400 bg-amber-50/80",
    badge: "bg-amber-600 text-white",
    short: "DITOLAK FO",
  },
  DIRTY_REGULER: {
    card: "border-amber-200 bg-white",
    badge: "bg-amber-500 text-white",
    short: "DIRTY",
  },
  PENDING_FO_VERIFY: {
    card: "border-indigo-200 bg-indigo-50/50",
    badge: "bg-indigo-600 text-white",
    short: "MENUNGGU ACC FO",
  },
  READY: {
    card: "border-emerald-200 bg-emerald-50/40",
    badge: "bg-emerald-600 text-white",
    short: "READY",
  },
  OCCUPIED: {
    card: "border-sky-200 bg-sky-50/40",
    badge: "bg-sky-600 text-white",
    short: "OCCUPIED",
  },
  MAINTENANCE: {
    card: "border-zinc-300 bg-zinc-100/80",
    badge: "bg-zinc-700 text-white",
    short: "MAINTENANCE",
  },
}

const AREA_STATUS_BADGE: Record<string, string> = {
  Ready: "border-emerald-200 bg-emerald-50 text-emerald-800",
  "Needs Cleaning": "border-amber-300 bg-amber-100 text-amber-950",
  "Pending Verification": "border-indigo-200 bg-indigo-100 text-indigo-900",
  "In Event": "border-sky-200 bg-sky-100 text-sky-900",
  Maintenance: "border-rose-200 bg-rose-100 text-rose-900",
}

const AREA_STATUS_LABEL: Record<string, string> = {
  Ready: "SIAP PAKAI (ACC FO)",
  "Needs Cleaning": "PERLU DIBERSIHKAN",
  "Pending Verification": "MENUNGGU ACC FO",
  "In Event": "SEDANG ACARA",
  Maintenance: "MAINTENANCE",
}

export default function HopeHousekeeping() {
  const { refreshKey } = useOutletContext<ShellContext>()

  const [tab, setTab] = useState<HkTab>("rooms")
  const [data, setData] = useState<HopeHkCommandCenter | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  // Filters
  const [q, setQ] = useState("")
  const [fBuilding, setFBuilding] = useState<"ALL" | "Timur" | "Barat">("ALL")
  const [fFloor, setFFloor] = useState("ALL")
  const [fQueue, setFQueue] = useState<"QUEUE" | "ALL" | "PENDING_FO" | "READY">("QUEUE")

  // Active Room or Area checklist drawer
  const [activeRoom, setActiveRoom] = useState<HopeHkRoom | null>(null)
  const [activeArea, setActiveArea] = useState<HopeHkArea | null>(null)
  const [checkedKeys, setCheckedKeys] = useState<Record<string, boolean>>({})
  const [cleanNote, setCleanNote] = useState("")

  // Defect report modal (for Room or Public Area)
  const [defectTarget, setDefectTarget] = useState<{
    room?: string
    public_area?: string
    label: string
  } | null>(null)
  const [defectSubject, setDefectSubject] = useState("")
  const [defectDesc, setDefectDesc] = useState("")
  const [defectPriority, setDefectPriority] = useState<"Low" | "Medium" | "High" | "Urgent">("High")

  // Lost & Found quick form
  const [lfDesc, setLfDesc] = useState("")
  const [lfCond, setLfCond] = useState<"Found" | "Missing" | "Damaged">("Found")
  const [lfRoom, setLfRoom] = useState("")
  const [lfNote, setLfNote] = useState("")

  const flash = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 4500)
  }, [])

  const load = useCallback(async () => {
    try {
      const res = await getHkCommandCenter()
      setData(res)
      setError(null)
    } catch (e) {
      setError(serverError(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const openRoomChecklist = (r: HopeHkRoom) => {
    setActiveArea(null)
    setActiveRoom(r)
    setCheckedKeys({})
    setCleanNote("")
  }

  const openAreaChecklist = (a: HopeHkArea) => {
    setActiveRoom(null)
    setActiveArea(a)
    setCheckedKeys({})
    setCleanNote("")
  }

  const toggleCheck = (key: string) => {
    setCheckedKeys((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const checkAll = (items: HopeChecklistItem[]) => {
    const next: Record<string, boolean> = {}
    for (const item of items) next[item.key] = true
    setCheckedKeys(next)
  }

  const runAction = async (key: string, fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(key)
    setError(null)
    try {
      await fn()
      flash(okMsg)
      await load()
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(null)
    }
  }

  const floors = useMemo(() => {
    const set = new Set((data?.rooms ?? []).map((r) => r.floor).filter(Boolean))
    return Array.from(set).sort()
  }, [data?.rooms])

  const filteredRooms = useMemo(() => {
    const list = data?.rooms ?? []
    const needle = q.trim().toLowerCase()
    return list.filter((r) => {
      if (fQueue === "QUEUE") {
        if (
          r.priority_bucket !== "URGENT_BACK_TO_BACK" &&
          r.priority_bucket !== "FO_REJECTED" &&
          r.priority_bucket !== "DIRTY_REGULER" &&
          r.priority_bucket !== "PENDING_FO_VERIFY"
        ) {
          return false
        }
      } else if (fQueue === "PENDING_FO" && r.priority_bucket !== "PENDING_FO_VERIFY") {
        return false
      } else if (fQueue === "READY" && r.priority_bucket !== "READY") {
        return false
      }
      if (fBuilding !== "ALL" && r.building !== fBuilding) return false
      if (fFloor !== "ALL" && r.floor !== fFloor) return false
      if (needle) {
        const hay = [
          r.room_number,
          r.building,
          r.floor,
          r.room_view,
          r.room_type_name,
          r.assignee_name,
          r.arrival_today?.guest_name,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }, [data?.rooms, q, fBuilding, fFloor, fQueue])

  if (loading && !data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center text-sm text-zinc-500">
        Memuat Papan Housekeeping The Hope Heritage…
      </div>
    )
  }

  const counts = data?.counts ?? {
    total: 0,
    urgent_back_to_back: 0,
    fo_rejected: 0,
    dirty_total: 0,
    pending_fo_verify: 0,
    ready: 0,
    occupied: 0,
    maintenance: 0,
    area_total: 0,
    area_needs_clean: 0,
    area_pending_fo: 0,
    open_maintenance_tickets: 0,
    room_checks_open: 0,
  }

  const activeItems: HopeChecklistItem[] = activeRoom
    ? (data?.room_checklist ?? [])
    : activeArea
      ? activeArea.checklist
      : []
  const checkedList = activeItems.filter((i) => checkedKeys[i.key]).map((i) => i.key)
  const allChecked = activeItems.length > 0 && checkedList.length === activeItems.length

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-6">
      {/* Sunlit Housekeeping Header */}
      <div className="rounded-2xl border border-amber-200/90 bg-gradient-to-r from-sky-50/90 via-white to-emerald-50/90 p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-3 py-1 text-xs font-semibold text-white">
                <Sparkles className="size-3.5" /> Housekeeping The Hope Heritage
              </span>
              <span className="rounded-full border border-emerald-300 bg-white px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                Wajib Checklist 100% Lengkap
              </span>
              <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-800">
                Verifikasi Akhir READY oleh FO
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900">
              Papan Kebersihan 78 Kamar &amp; 5 Area Umum
            </h1>
            <p className="text-sm text-zinc-600">
              Urutan antrean otomatis: <strong>Back-to-Back (Tiba Hari Ini)</strong> →{" "}
              <strong>Ditolak FO</strong> → <strong>Dirty Reguler</strong>. Temuan kerusakan
              bisa langsung dikirim sebagai tiket ke <strong>Maintenance</strong>.
            </p>
          </div>
          <Button variant="outline" onClick={() => void load()} className="bg-white">
            <RefreshCw className={cn("size-4", busy && "animate-spin")} />
            Muat Ulang
          </Button>
        </div>
      </div>

      {/* Feedback */}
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

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-2xl border border-rose-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-rose-700">Prioritas Urgent</p>
          <p className="mt-1 text-2xl font-bold text-zinc-900">
            {counts.urgent_back_to_back + counts.fo_rejected}
          </p>
          <p className="text-xs text-zinc-500">
            {counts.urgent_back_to_back} Back-to-Back · {counts.fo_rejected} Ditolak FO
          </p>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-amber-800">Kamar DIRTY</p>
          <p className="mt-1 text-2xl font-bold text-zinc-900">{counts.dirty_total}</p>
          <p className="text-xs text-zinc-500">Perlu dibersihkan HK</p>
        </div>
        <div className="rounded-2xl border border-indigo-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-indigo-700">Menunggu ACC FO</p>
          <p className="mt-1 text-2xl font-bold text-zinc-900">{counts.pending_fo_verify}</p>
          <p className="text-xs text-zinc-500">Sudah selesai dicek HK</p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase text-emerald-700">5 Area Umum</p>
          <p className="mt-1 text-2xl font-bold text-zinc-900">
            {counts.area_needs_clean}
            <span className="ms-1 text-xs font-medium text-zinc-500">perlu bersih</span>
          </p>
          <p className="text-xs text-indigo-700">{counts.area_pending_fo} menunggu ACC FO</p>
        </div>
        <div className="col-span-2 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm lg:col-span-1">
          <p className="text-xs font-semibold uppercase text-zinc-600">Tiket Maintenance</p>
          <p className="mt-1 text-2xl font-bold text-zinc-900">
            {counts.open_maintenance_tickets}
          </p>
          <p className="text-xs text-zinc-500">Laporan kerusakan aktif</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-zinc-200 pb-3">
        {(
          [
            {
              id: "rooms",
              label: `Antrean Kamar (${counts.dirty_total + counts.pending_fo_verify})`,
              icon: ClipboardCheck,
            },
            {
              id: "areas",
              label: `5 Area Umum (${counts.area_total})`,
              icon: Trees,
              badge: counts.area_needs_clean,
            },
            {
              id: "reports",
              label: "Kerusakan & Lost & Found",
              icon: PackageSearch,
              badge: counts.open_maintenance_tickets,
            },
          ] as {
            id: HkTab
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
                    active ? "bg-white/20 text-white" : "bg-amber-100 text-amber-900",
                  )}
                >
                  {item.badge}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>

      {/* TAB 1: ANTREAN 78 KAMAR */}
      {tab === "rooms" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-zinc-200 bg-white p-3.5 shadow-sm">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Cari nomor kamar, lantai, atau nama petugas…"
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pe-3 ps-9 text-sm focus:border-brand-600 focus:bg-white focus:outline-none"
              />
            </div>
            {(
              [
                { id: "QUEUE", label: "Antrean Kerja" },
                { id: "PENDING_FO", label: "Menunggu ACC FO" },
                { id: "READY", label: "READY" },
                { id: "ALL", label: "Semua 78 Kamar" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFQueue(opt.id)}
                className={cn(
                  "rounded-xl px-3 py-2 text-xs font-semibold",
                  fQueue === opt.id
                    ? "bg-brand-600 text-white"
                    : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50",
                )}
              >
                {opt.label}
              </button>
            ))}
            <select
              value={fBuilding}
              onChange={(e) => setFBuilding(e.target.value as "ALL" | "Timur" | "Barat")}
              className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs"
            >
              <option value="ALL">Semua Gedung</option>
              <option value="Timur">Gedung Timur</option>
              <option value="Barat">Gedung Barat</option>
            </select>
            <select
              value={fFloor}
              onChange={(e) => setFFloor(e.target.value)}
              className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs"
            >
              <option value="ALL">Semua Lantai</option>
              {floors.map((fl) => (
                <option key={fl} value={fl}>
                  {fl}
                </option>
              ))}
            </select>
          </div>

          {filteredRooms.length === 0 ? (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 py-12 text-center text-sm font-medium text-emerald-900">
              Tidak ada kamar di antrean filter ini — semua bersih!
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {filteredRooms.map((r) => {
                const tone = BUCKET_TONE[r.priority_bucket]
                const needsWork =
                  r.priority_bucket === "URGENT_BACK_TO_BACK" ||
                  r.priority_bucket === "FO_REJECTED" ||
                  r.priority_bucket === "DIRTY_REGULER"
                return (
                  <div
                    key={r.name}
                    className={cn(
                      "flex flex-col justify-between rounded-2xl border p-4 shadow-sm",
                      tone.card,
                    )}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-lg font-bold text-zinc-900">
                              Kamar {r.room_number}
                            </span>
                            <span
                              className={cn(
                                "rounded-full px-2 py-0.5 text-[10px] font-bold",
                                tone.badge,
                              )}
                            >
                              {tone.short}
                            </span>
                          </div>
                          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-600">
                            <Building2 className="size-3.5" />
                            Gedung {r.building || "-"} · {r.floor || "-"} ·{" "}
                            {r.room_view === "Pool" ? (
                              <span className="inline-flex items-center gap-0.5 text-sky-700 font-semibold">
                                <Waves className="size-3" /> Pool
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 text-emerald-700 font-semibold">
                                <Trees className="size-3" /> {r.room_view || "-"}
                              </span>
                            )}
                            · {r.room_type_name}
                          </p>
                        </div>
                      </div>

                      {r.arrival_today && (
                        <div className="rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs text-rose-900">
                          <strong>Tamu Tiba Hari Ini:</strong> {r.arrival_today.guest_name}
                          {r.arrival_today.eta ? ` (ETA ${r.arrival_today.eta})` : ""}
                        </div>
                      )}

                      {r.rejection_reason && (
                        <div className="rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs text-amber-950">
                          <strong>Alasan Ditolak FO:</strong> {r.rejection_reason}
                        </div>
                      )}

                      {r.open_maintenance_tickets.length > 0 && (
                        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-800">
                          <Wrench className="me-1 inline size-3" />
                          {r.open_maintenance_tickets.length} tiket Maintenance aktif:{" "}
                          {r.open_maintenance_tickets[0].subject}
                        </div>
                      )}

                      {data?.can.assign_staff && needsWork && (
                        <div className="flex items-center gap-2 pt-1 text-xs">
                          <UserCheck className="size-3.5 text-zinc-400" />
                          <select
                            value={r.assignee || ""}
                            onChange={(e) => {
                              if (!e.target.value) return
                              void runAction(
                                `assign-${r.name}`,
                                () => assignHkRoomStaff(r.name, e.target.value),
                                `Petugas HK ditugaskan untuk Kamar ${r.room_number}.`,
                              )
                            }}
                            className="flex-1 rounded-lg border border-zinc-200 bg-white px-2 py-1 text-xs"
                          >
                            <option value="">
                              {r.assignee_name ? `Petugas: ${r.assignee_name}` : "Pilih Petugas HK…"}
                            </option>
                            {(data.hk_staff ?? []).map((u) => (
                              <option key={u.user} value={u.user}>
                                {u.full_name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2 border-t border-zinc-200/70 pt-3">
                      {needsWork && (
                        <Button
                          onClick={() => openRoomChecklist(r)}
                          className="h-8 flex-1 bg-brand-600 text-xs text-white hover:bg-brand-700"
                        >
                          <ClipboardCheck className="size-3.5" />
                          Isi Checklist (6 Poin)
                        </Button>
                      )}
                      {r.priority_bucket === "PENDING_FO_VERIFY" && (
                        <span className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-indigo-100 px-2.5 py-1.5 text-xs font-semibold text-indigo-800">
                          <ShieldCheck className="size-3.5" />
                          Menunggu Verifikasi FO
                        </span>
                      )}
                      {data?.can.report_defect && (
                        <Button
                          variant="outline"
                          onClick={() => {
                            setDefectSubject("")
                            setDefectDesc("")
                            setDefectPriority("High")
                            setDefectTarget({ room: r.name, label: `Kamar ${r.room_number}` })
                          }}
                          className="h-8 border-rose-200 bg-white text-xs text-rose-700 hover:bg-rose-50"
                        >
                          <Wrench className="size-3.5" />
                          Lapor Rusak
                        </Button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: 5 AREA UMUM */}
      {tab === "areas" && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {(data?.public_areas ?? []).map((area) => {
            const canClean =
              area.area_status === "Needs Cleaning" || area.area_status === "Ready"
            return (
              <div
                key={area.name}
                className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold uppercase text-zinc-400">
                        {area.area_code || area.category}
                      </p>
                      <h3 className="text-lg font-bold text-zinc-900">{area.area_name}</h3>
                    </div>
                    <span
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-[11px] font-bold",
                        AREA_STATUS_BADGE[area.area_status] ?? AREA_STATUS_BADGE.Ready,
                      )}
                    >
                      {AREA_STATUS_LABEL[area.area_status] ?? area.area_status}
                    </span>
                  </div>

                  <p className="text-xs text-zinc-600">
                    Standar wajib: <strong>{area.checklist.length} poin checklist</strong>{" "}
                    sebelum laporan dikirim ke FO.
                  </p>

                  {area.event_name && area.area_status === "In Event" && (
                    <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-950">
                      <strong>Sedang Acara:</strong> {area.event_name}
                    </div>
                  )}

                  {area.pending_note && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                      <strong>Catatan:</strong> {area.pending_note}
                    </div>
                  )}

                  {area.maintenance_reason && area.area_status === "Maintenance" && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-950">
                      <strong>Maintenance:</strong> {area.maintenance_reason}
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap gap-2 border-t border-zinc-100 pt-3">
                  {canClean && (
                    <Button
                      onClick={() => openAreaChecklist(area)}
                      className="h-8 flex-1 bg-brand-600 text-xs text-white hover:bg-brand-700"
                    >
                      <ClipboardCheck className="size-3.5" />
                      Checklist ({area.checklist.length} Poin) &amp; Lapor FO
                    </Button>
                  )}
                  {area.area_status === "Pending Verification" && (
                    <span className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-indigo-100 px-3 py-1.5 text-xs font-semibold text-indigo-800">
                      <ShieldCheck className="size-3.5" />
                      Menunggu ACC FO
                    </span>
                  )}
                  {data?.can.report_defect && (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setDefectSubject("")
                        setDefectDesc("")
                        setDefectPriority("High")
                        setDefectTarget({ public_area: area.name, label: `Area ${area.area_name}` })
                      }}
                      className="h-8 border-rose-200 bg-white text-xs text-rose-700 hover:bg-rose-50"
                    >
                      <Wrench className="size-3.5" />
                      Lapor Rusak
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* TAB 3: LAPORAN KERUSAKAN & LOST & FOUND */}
      {tab === "reports" && (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Open Maintenance Tickets */}
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-bold text-zinc-900">
                <Wrench className="size-4 text-rose-600" />
                Tiket Kerusakan Aktif ke Maintenance ({data?.maintenance_tickets.length ?? 0})
              </h2>
              <Button
                variant="outline"
                onClick={() => {
                  setDefectSubject("")
                  setDefectDesc("")
                  setDefectPriority("High")
                  setDefectTarget({ label: "Laporan Kerusakan Umum" })
                }}
                className="h-8 bg-white text-xs"
              >
                <Plus className="size-3.5" />
                Buat Laporan
              </Button>
            </div>
            {!(data?.maintenance_tickets.length) ? (
              <p className="rounded-xl bg-emerald-50/70 py-8 text-center text-sm text-emerald-800">
                Tidak ada tiket kerusakan terbuka saat ini.
              </p>
            ) : (
              <div className="space-y-2.5">
                {data.maintenance_tickets.map((t) => (
                  <div
                    key={t.name}
                    className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-zinc-900">{t.subject}</span>
                      <span className="rounded bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                        {t.priority} · {t.status}
                      </span>
                    </div>
                    {t.description && (
                      <p className="mt-1 whitespace-pre-line text-zinc-600">{t.description}</p>
                    )}
                    <p className="mt-1 text-[10px] text-zinc-400">
                      {t.name} · {t.creation}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Lost & Found Quick Logger */}
          <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-bold text-zinc-900">
              <PackageSearch className="size-4 text-brand-600" />
              Catat Lost &amp; Found (Barang Tertinggal / Rusak)
            </h2>
            <div className="space-y-2.5 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5">
              <input
                value={lfDesc}
                onChange={(e) => setLfDesc(e.target.value)}
                placeholder="Deskripsi barang (mis. Charger iPhone putih / Jam tangan)…"
                className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={lfCond}
                  onChange={(e) =>
                    setLfCond(e.target.value as "Found" | "Missing" | "Damaged")
                  }
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="Found">Barang Ditemukan (Found)</option>
                  <option value="Missing">Aset Hotel Hilang (Missing)</option>
                  <option value="Damaged">Aset Hotel Rusak (Damaged)</option>
                </select>
                <select
                  value={lfRoom}
                  onChange={(e) => setLfRoom(e.target.value)}
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="">Lokasi: Area Umum / Umum</option>
                  {(data?.rooms ?? []).map((r) => (
                    <option key={r.name} value={r.name}>
                      Kamar {r.room_number} ({r.building})
                    </option>
                  ))}
                </select>
              </div>
              <input
                value={lfNote}
                onChange={(e) => setLfNote(e.target.value)}
                placeholder="Catatan lokasi penyimpanan / detail tambahan (opsional)"
                className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs"
              />
              <Button
                disabled={busy !== null || !lfDesc.trim()}
                onClick={() =>
                  void runAction(
                    "lf",
                    async () => {
                      await logHkLostAndFound({
                        item_description: lfDesc.trim(),
                        condition: lfCond,
                        room: lfRoom || undefined,
                        notes: lfNote.trim() || undefined,
                      })
                      setLfDesc("")
                      setLfNote("")
                    },
                    "Laporan Lost & Found berhasil disimpan.",
                  )
                }
                className="w-full bg-brand-600 text-xs text-white hover:bg-brand-700"
              >
                Simpan ke Lost &amp; Found
              </Button>
            </div>

            <div className="max-h-[260px] space-y-2 overflow-y-auto">
              {(data?.lost_and_found ?? []).map((lf) => (
                <div
                  key={lf.name}
                  className="rounded-xl border border-zinc-100 bg-zinc-50 p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-zinc-900">{lf.item_description}</span>
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                      {lf.condition} · {lf.status}
                    </span>
                  </div>
                  <p className="mt-0.5 text-zinc-600">
                    Kamar {lf.room_number} · {lf.found_on} · {lf.found_by}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MANDATORY CHECKLIST DRAWER (ROOM OR PUBLIC AREA) */}
      {(activeRoom || activeArea) && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]"
          onClick={() => {
            setActiveRoom(null)
            setActiveArea(null)
          }}
        >
          <div
            className="animate-sheet-in flex h-full w-full max-w-md flex-col bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-zinc-200 bg-gradient-to-r from-sky-50 to-white px-5 py-4">
              <div>
                <h2 className="text-lg font-bold text-zinc-900">
                  {activeRoom
                    ? `Checklist Kamar ${activeRoom.room_number}`
                    : `Checklist Area ${activeArea?.area_name}`}
                </h2>
                <p className="mt-0.5 text-xs text-zinc-600">
                  Wajib centang semua {activeItems.length} poin standar bintang 5 sebelum
                  mengirim laporan selesai ke FO.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveRoom(null)
                  setActiveArea(null)
                }}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100"
              >
                <X className="size-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {activeRoom?.rejection_reason && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                  <strong>Catatan Penolakan FO Sebelumnya:</strong> {activeRoom.rejection_reason}
                </div>
              )}

              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-zinc-700">
                  Progres: {checkedList.length}/{activeItems.length} poin dicentang
                </span>
                <button
                  type="button"
                  onClick={() => checkAll(activeItems)}
                  className="font-semibold text-brand-700 hover:underline"
                >
                  Centang Semua
                </button>
              </div>

              <div className="space-y-2">
                {activeItems.map((item) => {
                  const checked = !!checkedKeys[item.key]
                  return (
                    <label
                      key={item.key}
                      className={cn(
                        "flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-xs transition-colors",
                        checked
                          ? "border-emerald-300 bg-emerald-50/70 text-emerald-950"
                          : "border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCheck(item.key)}
                        className="mt-0.5 size-4 accent-emerald-600"
                      />
                      <span className="leading-relaxed font-medium">{item.label}</span>
                    </label>
                  )
                })}
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-700">
                  Catatan Petugas HK (opsional):
                </label>
                <input
                  value={cleanNote}
                  onChange={(e) => setCleanNote(e.target.value)}
                  placeholder="Contoh: Semua bersih & wangi, handuk sudah lengkap…"
                  className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs"
                />
              </div>

              <Button
                disabled={busy !== null || !allChecked}
                onClick={() => {
                  if (activeRoom) {
                    const rm = activeRoom
                    void runAction(
                      `sub-room-${rm.name}`,
                      async () => {
                        await submitHkRoomClean(rm.name, checkedList, cleanNote.trim() || undefined)
                        setActiveRoom(null)
                      },
                      `Kamar ${rm.room_number} selesai dicek HK → masuk antrean Verifikasi FO!`,
                    )
                  } else if (activeArea) {
                    const ar = activeArea
                    void runAction(
                      `sub-area-${ar.name}`,
                      async () => {
                        await submitHkAreaClean(ar.name, checkedList, cleanNote.trim() || undefined)
                        setActiveArea(null)
                      },
                      `Area ${ar.area_name} selesai dicek HK → masuk antrean Verifikasi FO!`,
                    )
                  }
                }}
                className="w-full bg-brand-600 text-xs text-white hover:bg-brand-700 disabled:opacity-50"
              >
                <Check className="size-4" />
                {allChecked
                  ? "Lapor Selesai → Kirim ke Antrean ACC FO"
                  : `Lengkapi ${activeItems.length - checkedList.length} Poin Checklist Lagi`}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* DIRECT MAINTENANCE DEFECT MODAL */}
      {defectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setDefectTarget(null)}
        >
          <div
            className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="flex items-center gap-2 text-base font-bold text-zinc-900">
              <Wrench className="size-4 text-rose-600" />
              Lapor Kerusakan ke Maintenance — {defectTarget.label}
            </h3>
            <p className="text-xs text-zinc-500">
              Tiket langsung masuk ke papan <strong>Maintenance</strong> &amp; terlihat oleh{" "}
              <strong>Front Office</strong>.
            </p>
            <input
              value={defectSubject}
              onChange={(e) => setDefectSubject(e.target.value)}
              placeholder="Judul kerusakan (mis. AC menetes / Keran bocor / Lampu redup)"
              className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-xs"
            />
            <textarea
              rows={3}
              value={defectDesc}
              onChange={(e) => setDefectDesc(e.target.value)}
              placeholder="Jelaskan detail kondisi kerusakan yang ditemukan di lapangan…"
              className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-xs"
            />
            <select
              value={defectPriority}
              onChange={(e) =>
                setDefectPriority(e.target.value as "Low" | "Medium" | "High" | "Urgent")
              }
              className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs"
            >
              <option value="Urgent">Prioritas: Urgent (Darurat / Ganggu Tamu)</option>
              <option value="High">Prioritas: High (Perlu Segera)</option>
              <option value="Medium">Prioritas: Medium (Normal)</option>
              <option value="Low">Prioritas: Low (Perbaikan Ringan)</option>
            </select>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDefectTarget(null)}>
                Batal
              </Button>
              <Button
                disabled={busy !== null || !defectSubject.trim() || !defectDesc.trim()}
                onClick={() =>
                  void runAction(
                    "defect",
                    async () => {
                      await reportHkDefect({
                        subject: defectSubject.trim(),
                        description: defectDesc.trim(),
                        priority: defectPriority,
                        room: defectTarget.room,
                        public_area: defectTarget.public_area,
                      })
                      setDefectTarget(null)
                    },
                    `Tiket Maintenance untuk ${defectTarget.label} berhasil dikirim!`,
                  )
                }
                className="bg-rose-600 text-white hover:bg-rose-700"
              >
                Kirim ke Maintenance
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
