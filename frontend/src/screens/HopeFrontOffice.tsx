/* The Hope Heritage — Front Office Command Center (/kamra/fo-hope).
   Bright sunlit 5-star Front Office workspace wired 100% to Kamra's single
   write path: Floor-by-floor 78-room visual (Timur 38 / Barat 40, Lantai 3→1),
   Monthly Calendar, 5 Public Areas, FO Verification Queue, Manual 24h HOLD
   decisions, Guided Check-In/Out, Immutable Status Log, and Official Room Import. */

import { useCallback, useEffect, useMemo, useState } from "react"
import { useNavigate, useOutletContext } from "react-router-dom"
import {
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  DoorOpen,
  History,
  KeyRound,
  LogIn,
  LogOut,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trees,
  Upload,
  Waves,
  Wrench,
  X,
} from "lucide-react"
import type { ShellContext } from "../AppShell"
import {
  decideHopeHold,
  getFoCommandCenter,
  getRoomStatusHistory,
  importOfficialRooms,
  markHopeRoomMaintenance,
  setupHopeHeritage,
  updateHopeAreaStatus,
  verifyHopeRoom,
  type AreaStatus,
  type HopeFoCommandCenter,
  type HopePublicArea,
  type HopeReservationSummary,
  type HopeRoomCard,
  type HopeStatusLog,
  type PaymentBadge,
  type PhysicalStatus,
} from "../lib/hopeFrontOffice"
import { getHopeNotaData, type HopeNotaData } from "../lib/hopeFinance"
import {
  buildWaReceiptUrl,
  getHopeShiftStatus,
  runSupervisorAction,
  type ShiftStatusPayload,
} from "../lib/hopeOps"
import HopeNotaPrint from "../components/HopeNotaPrint"
import HopePayModal from "../components/HopePayModal"
import HopeShiftModal from "../components/HopeShiftModal"
import SupervisorPinModal from "../components/SupervisorPinModal"
import HopeCheckInGateDrawer from "../components/HopeCheckInGateDrawer"
import type { GateLightColor, GatePanelKey } from "../lib/hopeCheckInGate"
import { serverError } from "../lib/resource"
import { fmtAmount } from "../lib/money"
import { cn } from "../lib/utils"
import { Button } from "../components/ui/button"
import CheckInDialog from "../components/CheckInDialog"
import CheckOutDialog from "../components/CheckOutDialog"
import RoomChangeDialog from "../components/RoomChangeDialog"

type FoTab = "overview" | "floorplan" | "calendar" | "areas" | "history"

const PHYS_STYLE: Record<
  PhysicalStatus,
  { bg: string; border: string; badge: string; label: string; dot: string }
> = {
  READY: {
    bg: "bg-emerald-50/90 hover:bg-emerald-100/80",
    border: "border-emerald-300",
    badge: "bg-emerald-600 text-white",
    label: "READY",
    dot: "bg-emerald-500",
  },
  OCCUPIED: {
    bg: "bg-sky-50/90 hover:bg-sky-100/80",
    border: "border-sky-300",
    badge: "bg-sky-600 text-white",
    label: "OCCUPIED",
    dot: "bg-sky-500",
  },
  DIRTY: {
    bg: "bg-amber-50/90 hover:bg-amber-100/80",
    border: "border-amber-300",
    badge: "bg-amber-500 text-white",
    label: "DIRTY",
    dot: "bg-amber-500",
  },
  MAINTENANCE: {
    bg: "bg-rose-50/90 hover:bg-rose-100/80",
    border: "border-rose-300",
    badge: "bg-rose-600 text-white",
    label: "MAINTENANCE",
    dot: "bg-rose-500",
  },
}

const PAY_STYLE: Record<PaymentBadge, string> = {
  LUNAS: "border-emerald-200 bg-emerald-50 text-emerald-800",
  "OTA PREPAID": "border-sky-200 bg-sky-50 text-sky-800",
  DP: "border-amber-200 bg-amber-50 text-amber-800",
  "BELUM BAYAR": "border-rose-200 bg-rose-50 text-rose-800",
}

const AREA_STYLE: Record<
  AreaStatus,
  { badge: string; label: string; cardBorder: string }
> = {
  Ready: {
    badge: "bg-emerald-100 text-emerald-800 border-emerald-200",
    label: "SIAP PAKAI",
    cardBorder: "border-emerald-200/90",
  },
  "Needs Cleaning": {
    badge: "bg-amber-100 text-amber-900 border-amber-300",
    label: "PERLU DIBERSIHKAN",
    cardBorder: "border-amber-300",
  },
  "Pending Verification": {
    badge: "bg-indigo-100 text-indigo-800 border-indigo-200",
    label: "MENUNGGU ACC FO",
    cardBorder: "border-indigo-300",
  },
  "In Event": {
    badge: "bg-sky-100 text-sky-800 border-sky-200",
    label: "SEDANG ACARA",
    cardBorder: "border-sky-300",
  },
  Maintenance: {
    badge: "bg-rose-100 text-rose-800 border-rose-200",
    label: "MAINTENANCE",
    cardBorder: "border-rose-300",
  },
}

const TYPE_SHORT: Record<string, string> = {
  "Standar Reguler": "STD-R",
  "Standar Exclusive": "STD-E",
  "Luxury Reguler": "LUX-R",
  "Luxury Exclusive": "LUX-E",
  "Standar Non-AC": "STD",
  "Superior Non-AC": "SUP",
  "Deluxe AC": "DLX",
  "Family Suite AC": "FAM",
}

function shortType(name: string): string {
  return TYPE_SHORT[name] || name.slice(0, 6).toUpperCase()
}

function formatCountdown(secondsLeft: number | null | undefined): string {
  if (secondsLeft === null || secondsLeft === undefined) return "Tanpa batas"
  if (secondsLeft <= 0) {
    const overdueH = Math.max(1, Math.floor(Math.abs(secondsLeft) / 3600))
    return `Lewat ${overdueH} jam — butuh keputusan FO`
  }
  const h = Math.floor(secondsLeft / 3600)
  const m = Math.floor((secondsLeft % 3600) / 60)
  return `Sisa ${h}j ${m}m`
}

function shiftMonth(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split("-").map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
}

function monthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString("id-ID", {
    month: "long",
    year: "numeric",
  })
}

function pad2(n: number): string {
  return String(n).padStart(2, "0")
}

function formatIdr(n: number): string {
  return `Rp ${Math.round(n || 0).toLocaleString("id-ID")}`
}

function floorRank(floor: string): number {
  const m = floor.match(/\d+/)
  return m ? Number(m[0]) : 0
}

export default function HopeFrontOffice() {
  const navigate = useNavigate()
  const { refreshKey, canBook, openBooking } = useOutletContext<ShellContext>()

  const [tab, setTab] = useState<FoTab>("overview")
  const [month, setMonth] = useState<string | undefined>(undefined)
  const [data, setData] = useState<HopeFoCommandCenter | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  // Filters shared by Floorplan & Calendar
  const [q, setQ] = useState("")
  const [fBuilding, setFBuilding] = useState<"ALL" | "Timur" | "Barat">("ALL")
  const [fFloor, setFFloor] = useState<string>("ALL")
  const [fView, setFView] = useState<"ALL" | "Pool" | "Garden">("ALL")
  const [fType, setFType] = useState<string>("ALL")
  const [fStatus, setFStatus] = useState<string>("ALL")

  // Active room slide-over drawer & room history
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null)
  const [roomLogs, setRoomLogs] = useState<HopeStatusLog[]>([])
  const [roomLogsLoading, setRoomLogsLoading] = useState(false)
  const [actionNote, setActionNote] = useState("")
  const [drawerMode, setDrawerMode] = useState<"none" | "reject_hk" | "maintenance">("none")

  // Area action modal state
  const [areaModal, setAreaModal] = useState<{
    area: HopePublicArea
    mode: "reject" | "event" | "maintenance"
  } | null>(null)
  const [areaInput, setAreaInput] = useState("")

  // Calendar cell inspection popup
  const [calCell, setCalCell] = useState<{
    room: HopeRoomCard
    date: string
    booking: HopeReservationSummary | null
  } | null>(null)

  // Official 78-room import editor
  const [csvText, setCsvText] = useState("")
  const [renameDrafts, setRenameDrafts] = useState<Record<string, string>>({})

  // Native Kamra operational dialogs (single write path!)
  const [checkingIn, setCheckingIn] = useState<string | null>(null)
  const [gateTarget, setGateTarget] = useState<{ res: string; panel?: GatePanelKey } | null>(null)
  const [checkingOut, setCheckingOut] = useState<string | null>(null)
  const [moving, setMoving] = useState<{ res: string; number: string } | null>(null)

  // P0-P3: Shift FO, Split Payment, Supervisor PIN, Nota & Search/Filter
  const [shiftInfo, setShiftInfo] = useState<ShiftStatusPayload | null>(null)
  const [shiftOpen, setShiftOpen] = useState(false)
  const [payTarget, setPayTarget] = useState<HopeReservationSummary | null>(null)
  const [notaState, setNotaState] = useState<{ data: HopeNotaData; hideOta: boolean; folio?: string; reservation?: string } | null>(null)
  const [pinTask, setPinTask] = useState<{
    title: string
    description: string
    actionType: string
    targetDoctype: string
    targetName: string
    onAfter?: () => void
  } | null>(null)
  const [pinErr, setPinErr] = useState<string | null>(null)
  const [pinBusy, setPinBusy] = useState(false)
  const [globalSearch, setGlobalSearch] = useState("")
  const [quickFilter, setQuickFilter] = useState<"ALL" | "UNPAID" | "OTA" | "WALKIN" | "HOLD" | "CO">("ALL")

  const flash = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 4500)
  }, [])

  const openNota = useCallback(async (folio?: string | null, reservation?: string | null, hideOta = false) => {
    try {
      const nd = await getHopeNotaData({
        folio: folio || undefined,
        reservation: reservation || undefined,
        hide_ota_room_rate: hideOta,
      })
      setNotaState({ data: nd, hideOta, folio: folio || undefined, reservation: reservation || undefined })
    } catch (e) {
      setError(serverError(e))
    }
  }, [])

  const load = useCallback(
    async (targetMonth?: string) => {
      try {
        const [res, sInfo] = await Promise.all([
          getFoCommandCenter(targetMonth ?? month),
          getHopeShiftStatus().catch(() => null),
        ])
        setData(res)
        if (sInfo) setShiftInfo(sInfo)
        setError(null)
      } catch (e) {
        setError(serverError(e))
      } finally {
        setLoading(false)
      }
    },
    [month],
  )

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const selectedRoom = useMemo(
    () => data?.rooms.find((r) => r.name === selectedRoomId) ?? null,
    [data?.rooms, selectedRoomId],
  )

  const loadRoomHistory = useCallback(async (roomName: string) => {
    setRoomLogsLoading(true)
    try {
      const res = await getRoomStatusHistory({ room: roomName, limit: 30 })
      setRoomLogs(res.logs)
    } catch {
      setRoomLogs([])
    } finally {
      setRoomLogsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (selectedRoomId) {
      setDrawerMode("none")
      setActionNote("")
      void loadRoomHistory(selectedRoomId)
    }
  }, [selectedRoomId, loadRoomHistory])

  const runAction = async (
    key: string,
    fn: () => Promise<unknown>,
    successMsg: string,
  ) => {
    setBusy(key)
    setError(null)
    try {
      await fn()
      flash(successMsg)
      await load()
      if (selectedRoomId) void loadRoomHistory(selectedRoomId)
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(null)
    }
  }

  const allFloors = useMemo(() => {
    const set = new Set((data?.rooms ?? []).map((r) => r.floor).filter(Boolean))
    return Array.from(set).sort((a, b) => floorRank(b) - floorRank(a))
  }, [data?.rooms])

  const filteredRooms = useMemo(() => {
    const rooms = data?.rooms ?? []
    const needle = q.trim().toLowerCase()
    return rooms.filter((r) => {
      if (fBuilding !== "ALL" && r.building !== fBuilding) return false
      if (fFloor !== "ALL" && r.floor !== fFloor) return false
      if (fView !== "ALL" && r.room_view !== fView) return false
      if (fType !== "ALL" && r.room_type !== fType) return false
      if (fStatus === "PENDING_VERIFY") {
        if (!r.pending_verification) return false
      } else if (fStatus !== "ALL" && r.physical_status !== fStatus) {
        return false
      }
      if (needle) {
        const hay = [
          r.room_number,
          r.room_type_name,
          r.building,
          r.floor,
          r.room_view,
          r.stay?.guest_name,
          r.arrival?.guest_name,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }, [data?.rooms, q, fBuilding, fFloor, fView, fType, fStatus])

  const wings = useMemo(() => {
    const timur = filteredRooms.filter((r) => r.building === "Timur")
    const barat = filteredRooms.filter((r) => r.building === "Barat")
    const other = filteredRooms.filter((r) => r.building !== "Timur" && r.building !== "Barat")
    return { timur, barat, other }
  }, [filteredRooms])

  const calendarDays = useMemo(() => {
    const n = data?.month_days ?? 30
    const mKey = data?.month ?? "2027-01"
    return Array.from({ length: n }, (_, i) => ({
      day: i + 1,
      date: `${mKey}-${pad2(i + 1)}`,
    }))
  }, [data?.month, data?.month_days])

  const bookingsByRoom = useMemo(() => {
    const map = new Map<string, HopeReservationSummary[]>()
    for (const b of data?.month_bookings ?? []) {
      if (!b.room) continue
      const list = map.get(b.room) ?? []
      list.push(b)
      map.set(b.room, list)
    }
    return map
  }, [data?.month_bookings])

  const handleBootstrap = () =>
    runAction(
      "bootstrap",
      () => setupHopeHeritage(),
      "Profil The Hope Heritage, 78 kamar contoh, 5 Area Umum, dan aturan FO berhasil diaktifkan!",
    )

  const handleImportTable = () => {
    const rows = Object.entries(renameDrafts)
      .filter(([, val]) => val.trim())
      .map(([roomId, newNum]) => ({ room: roomId, new_room_number: newNum.trim() }))
    if (!rows.length) {
      setError("Isi minimal satu nomor kamar baru sebelum menyimpan.")
      return
    }
    void runAction(
      "import_table",
      async () => {
        await importOfficialRooms(rows)
        setRenameDrafts({})
      },
      `${rows.length} nomor kamar resmi berhasil diperbarui.`,
    )
  }

  const handleImportCsv = () => {
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    const rows: {
      old_room_number: string
      new_room_number: string
      building?: string
      floor?: string
      room_view?: string
      room_type?: string
    }[] = []
    for (const line of lines) {
      const cols = line.split(",").map((c) => c.trim())
      if (cols.length < 2) continue
      if (cols[0].toLowerCase().includes("lama") || cols[0].toLowerCase().includes("old")) continue
      rows.push({
        old_room_number: cols[0],
        new_room_number: cols[1],
        building: cols[2] || undefined,
        floor: cols[3] || undefined,
        room_view: cols[4] || undefined,
        room_type: cols[5] || undefined,
      })
    }
    if (!rows.length) {
      setError("Format CSV: NomorLama,NomorBaru[,Gedung,Lantai,View,Tipe]")
      return
    }
    void runAction(
      "import_csv",
      async () => {
        await importOfficialRooms(rows)
        setCsvText("")
      },
      `${rows.length} kamar resmi berhasil diimpor dari CSV.`,
    )
  }

  if (loading && !data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center text-sm text-zinc-500">
        Memuat Command Center Front Office The Hope Heritage…
      </div>
    )
  }

  const counts = data?.counts ?? {
    total: 0,
    READY: 0,
    OCCUPIED: 0,
    DIRTY: 0,
    MAINTENANCE: 0,
    pending_verification: 0,
    occupancy_pct: 0,
  }
  const verifyTotal = data?.verification_queue.total ?? 0
  const holdCount = data?.holds.length ?? 0

  const renderWingColumn = (title: string, badge: string, list: HopeRoomCard[]) => {
    const floorGroups = allFloors
      .map((fl) => ({
        floor: fl,
        rooms: list.filter((r) => r.floor === fl),
      }))
      .filter((g) => g.rooms.length > 0)
    const noFloor = list.filter((r) => !r.floor)
    if (noFloor.length) floorGroups.push({ floor: "Lainnya", rooms: noFloor })

    return (
      <div className="rounded-2xl border border-amber-200/80 bg-white p-4 shadow-sm">
        <div className="mb-4 flex items-center justify-between border-b border-zinc-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
              <Building2 className="size-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-zinc-900">{title}</h3>
              <p className="text-xs text-zinc-500">{badge}</p>
            </div>
          </div>
          <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-semibold text-zinc-700">
            {list.length} Kamar
          </span>
        </div>

        {floorGroups.length === 0 ? (
          <p className="py-8 text-center text-sm text-zinc-400">
            Tidak ada kamar sesuai filter.
          </p>
        ) : (
          <div className="space-y-4">
            {floorGroups.map((group) => (
              <div
                key={group.floor}
                className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3"
              >
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-zinc-600">
                    {group.floor}
                  </span>
                  <span className="text-xs text-zinc-500">
                    {group.rooms.filter((r) => r.physical_status === "READY").length} Ready ·{" "}
                    {group.rooms.length} Total
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                  {group.rooms.map((r) => {
                    const st = PHYS_STYLE[r.physical_status]
                    const isSelected = selectedRoomId === r.name
                    return (
                      <button
                        key={r.name}
                        type="button"
                        onClick={() => setSelectedRoomId(r.name)}
                        className={cn(
                          "group relative flex flex-col rounded-xl border p-2.5 text-start transition-all",
                          st.bg,
                          st.border,
                          isSelected && "ring-2 ring-brand-600 ring-offset-1",
                        )}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-sm font-bold text-zinc-900">
                            {r.room_number}
                          </span>
                          <span
                            className={cn(
                              "inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold",
                              r.room_view === "Pool"
                                ? "bg-sky-100 text-sky-800"
                                : "bg-emerald-100 text-emerald-800",
                            )}
                          >
                            {r.room_view === "Pool" ? (
                              <Waves className="size-2.5" />
                            ) : (
                              <Trees className="size-2.5" />
                            )}
                            {r.room_view || "-"}
                          </span>
                        </div>

                        <div className="mt-1 flex items-center justify-between gap-1">
                          <span className="text-[11px] font-medium text-zinc-600">
                            {shortType(r.room_type_name)}
                          </span>
                          <span
                            className={cn(
                              "rounded px-1.5 py-0.5 text-[10px] font-bold tracking-tight",
                              r.pending_verification
                                ? "bg-indigo-600 text-white"
                                : st.badge,
                            )}
                          >
                            {r.pending_verification ? "ACC FO" : st.label}
                          </span>
                        </div>

                        {r.stay ? (
                          <p className="mt-1.5 truncate text-[11px] font-medium text-sky-900">
                            {r.stay.guest_name}
                          </p>
                        ) : r.arrival ? (
                          <p className="mt-1.5 truncate text-[11px] font-medium text-indigo-800">
                            Tiba: {r.arrival.guest_name}
                          </p>
                        ) : (
                          <p className="mt-1.5 truncate text-[11px] text-zinc-500">
                            {r.is_sample_room_number ? "No. Contoh" : "Kosong"}
                          </p>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-6">
      {/* Sunlit 5-Star Header */}
      <div className="rounded-2xl border border-amber-200/90 bg-gradient-to-r from-amber-50/90 via-white to-emerald-50/90 p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-3 py-1 text-xs font-semibold text-white">
                <Sparkles className="size-3.5" /> Front Office Command Center
              </span>
              <span className="rounded-full border border-amber-300 bg-white px-2.5 py-0.5 text-xs font-medium text-amber-900">
                Check-In {data?.property.checkin_time ?? "14:00"} · Check-Out{" "}
                {data?.property.checkout_time ?? "12:00"}
              </span>
              {data?.policies.require_full_payment_at_checkin && (
                <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                  Wajib Lunas / OTA Prepaid saat Check-In
                </span>
              )}
              {data?.policies.manual_hold_decision_only && (
                <span className="rounded-full border border-sky-300 bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-sky-800">
                  HOLD {data.policies.desk_hold_hours}j Manual (Tanpa Auto-Cancel)
                </span>
              )}
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900">
              {data?.property.property_name || "The Hope Heritage"} — Operasional FO
            </h1>
            <p className="text-sm text-zinc-600">
              Tanggal Operasional:{" "}
              <strong className="text-zinc-900">{data?.date}</strong> · Kontrol penuh 78
              Kamar (Gedung Timur &amp; Barat), 5 Area Umum, Verifikasi HK/Maintenance,
              dan Reservasi Multi-Kanal (Traveloka, Agoda, Booking.com, Tiket.com, Website,
              WhatsApp, Walk-In).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              onClick={() => void load()}
              disabled={busy !== null}
              className="bg-white"
            >
              <RefreshCw className={cn("size-4", busy && "animate-spin")} />
              Muat Ulang
            </Button>
            {canBook && (
              <>
                <Button
                  variant="outline"
                  onClick={() => openBooking({ walkIn: true })}
                  className="border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100"
                >
                  <KeyRound className="size-4" />
                  Walk-In
                </Button>
                <Button
                  onClick={() => openBooking({})}
                  className="bg-brand-600 text-white hover:bg-brand-700"
                >
                  <Plus className="size-4" />
                  Reservasi Baru
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Setup / Sample Room Banner */}
        {data && !data.is_hope_bootstrapped ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
            <div className="text-sm text-amber-950">
              <strong>Siap diaktifkan untuk The Hope Heritage!</strong> Klik tombol di
              samping untuk mengisi <strong>78 kamar contoh</strong> (Timur 38 &amp; Barat
              40, Lantai 1–3, Pool/Garden), <strong>5 Area Umum</strong>, tarif contoh IDR
              + PB1 10%, dan aturan FO yang sudah disepakati.
            </div>
            <Button
              onClick={handleBootstrap}
              disabled={busy === "bootstrap"}
              className="bg-amber-600 text-white hover:bg-amber-700"
            >
              <Sparkles className="size-4" />
              {busy === "bootstrap"
                ? "Menyiapkan 78 Kamar…"
                : "Aktifkan 78 Kamar Contoh & 5 Area"}
            </Button>
          </div>
        ) : data && data.sample_room_count > 0 ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200 bg-sky-50/80 px-4 py-2.5 text-xs text-sky-950">
            <span>
              Saat ini <strong>{data.sample_room_count} kamar</strong> masih memakai nomor
              contoh uji coba (T101–B313). Anda bisa menggantinya ke nomor kamar resmi
              kapan saja.
            </span>
            <Button
              variant="outline"
              onClick={() => setTab("history")}
              className="h-7 bg-white text-xs"
            >
              <Upload className="size-3.5" />
              Ganti / Impor Nomor Resmi
            </Button>
          </div>
        ) : null}
      </div>

      {/* Feedback Alerts */}
      {error && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)} aria-label="Tutup error">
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
          <button type="button" onClick={() => setToast(null)} aria-label="Tutup info">
            <X className="size-4" />
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-zinc-200 pb-3">
        {(
          [
            { id: "overview", label: "Beranda Shift", icon: ShieldCheck, badge: verifyTotal + holdCount },
            { id: "floorplan", label: `Denah Gedung (${counts.total})`, icon: Building2 },
            { id: "calendar", label: "Kalender Bulanan", icon: CalendarDays },
            {
              id: "areas",
              label: `5 Area Umum (${data?.public_areas.length ?? 0})`,
              icon: Trees,
              badge: data?.verification_queue.areas.length ?? 0,
            },
            { id: "history", label: "Riwayat & Impor Kamar", icon: History },
          ] as {
            id: FoTab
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

      {/* TAB 1: BERANDA SHIFT */}
      {tab === "overview" && (
        <div className="space-y-5">
          {/* P2: Active FO Shift Bar (Setoran Harian ke Finance) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 via-white to-teal-50 p-3.5 shadow-sm">
            {shiftInfo?.active_shift ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-2.5 py-1 font-bold text-white">
                  <ShieldCheck className="size-3.5" />
                  Shift {shiftInfo.active_shift.shift_name} Aktif
                </span>
                <span className="text-zinc-700">
                  Petugas: <strong>{shiftInfo.active_shift.user_name}</strong> · Buka {shiftInfo.active_shift.opened_at.slice(11, 16)}
                </span>
                <span className="text-zinc-700">
                  Cash: <strong>{formatIdr(shiftInfo.active_shift.cash)}</strong> · QRIS: <strong>{formatIdr(shiftInfo.active_shift.qris)}</strong> · Transfer: <strong>{formatIdr(shiftInfo.active_shift.bank_transfer)}</strong> · EDC: <strong>{formatIdr(shiftInfo.active_shift.card)}</strong>
                </span>
                <span className="rounded bg-amber-100 px-2 py-0.5 font-bold text-amber-950">
                  Setor Finance: {formatIdr(shiftInfo.active_shift.expected_cash)}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-amber-900">
                <AlertTriangle className="size-4 text-amber-600" />
                <span>
                  <strong>Shift FO belum dibuka.</strong> Buka shift terlebih dahulu agar setoran uang harian ke tim Finance tercatat rapi per shift.
                </span>
              </div>
            )}
            <Button
              type="button"
              onClick={() => setShiftOpen(true)}
              className={cn(
                "h-8 text-xs font-bold",
                shiftInfo?.active_shift
                  ? "bg-zinc-900 text-white hover:bg-zinc-800"
                  : "bg-emerald-600 text-white hover:bg-emerald-700",
              )}
            >
              {shiftInfo?.active_shift ? "Kelola / Tutup & Setor Finance" : "Buka Shift FO"}
            </Button>
          </div>

          {/* P3: Tariff Sanity Warnings */}
          {data?.rate_warnings && data.rate_warnings.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
              <div className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="size-3.5 text-amber-700" />
                Peringatan Cek Tarif:
              </div>
              <ul className="mt-1 list-disc pl-5">
                {data.rate_warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* P3: Global Search & Quick Filters */}
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-zinc-200 bg-white p-3 shadow-sm">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-zinc-400" />
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Cari Nama Tamu, No. HP, Kode RES, Kode OTA, atau No. Kamar…"
                className="w-full rounded-lg border border-zinc-300 py-1.5 pl-9 pr-3 text-xs focus:border-brand-600 focus:outline-none"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ["ALL", "Semua"],
                  ["UNPAID", "Belum Bayar"],
                  ["OTA", "OTA"],
                  ["WALKIN", "Walk-In"],
                  ["HOLD", "HOLD"],
                  ["CO", "Check-Out Hari Ini"],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setQuickFilter(k)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors",
                    quickFilter === k
                      ? "border-zinc-900 bg-zinc-900 text-white"
                      : "border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50",
                  )}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {/* KPI Cards (P3: split READY + 5 Area Umum visible) */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <div className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                Kamar READY
              </p>
              <p className="mt-1 text-3xl font-bold text-zinc-900">{counts.READY}</p>
              <p className="mt-1 text-[11px] text-zinc-600">
                <strong className="text-emerald-700">{counts.ready_unassigned ?? counts.READY}</strong> Siap Jual Bebas ·{" "}
                <strong className="text-sky-700">{counts.ready_assigned ?? 0}</strong> Diplot Datang
              </p>
            </div>
            <div className="rounded-2xl border border-sky-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-sky-700">
                OCCUPIED
              </p>
              <p className="mt-1 text-3xl font-bold text-zinc-900">
                {counts.OCCUPIED}
                <span className="ms-1.5 text-sm font-semibold text-sky-700">
                  ({counts.occupancy_pct}%)
                </span>
              </p>
              <p className="mt-1 text-xs text-zinc-500">Dari {counts.total} kamar</p>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">
                DIRTY / Verifikasi
              </p>
              <p className="mt-1 text-3xl font-bold text-zinc-900">{counts.DIRTY}</p>
              <p className="mt-1 text-xs font-medium text-indigo-700">
                {counts.pending_verification} menunggu ACC FO
              </p>
            </div>
            <div className="rounded-2xl border border-rose-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-rose-700">
                MAINTENANCE
              </p>
              <p className="mt-1 text-3xl font-bold text-zinc-900">{counts.MAINTENANCE}</p>
              <p className="mt-1 text-xs text-zinc-500">Terkunci dari penjualan</p>
            </div>
            <div className="col-span-2 rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50/80 to-white p-4 shadow-sm lg:col-span-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">
                Antrean FO
              </p>
              <p className="mt-1 text-3xl font-bold text-zinc-900">{verifyTotal}</p>
              <p className="mt-1 text-xs text-zinc-600">
                {holdCount} HOLD aktif · {data?.public_areas.filter((a) => a.area_status === "Ready").length ?? 0}/
                {data?.public_areas.length ?? 0} Area siap
              </p>
            </div>
          </div>

          {/* P3: Breakdown READY per Room Type + Status Lengkap 5 Area Umum */}
          <div className="grid gap-3 lg:grid-cols-2">
            {data?.ready_by_type && data.ready_by_type.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/40 px-3 py-2 text-xs">
                <span className="mr-1 font-bold text-emerald-900">Siap Jual Bebas:</span>
                {data.ready_by_type.map((rt) => (
                  <span
                    key={rt.room_type_name}
                    className="rounded-full border border-emerald-300 bg-white px-2.5 py-0.5 font-semibold text-emerald-900"
                  >
                    {rt.room_type_name}: {rt.count}
                  </span>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs">
              <span className="mr-1 font-bold text-zinc-700">Status 5 Area:</span>
              {data?.public_areas.map((a) => (
                <span
                  key={a.name}
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                    a.area_status === "Ready"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : a.area_status === "Maintenance"
                        ? "border-rose-200 bg-rose-50 text-rose-800"
                        : "border-indigo-200 bg-indigo-50 text-indigo-800",
                  )}
                >
                  {a.area_name}: {a.area_status === "Pending Verification" ? "ACC FO" : a.area_status}
                </span>
              ))}
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Kedatangan Hari Ini */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-bold text-zinc-900">
                  <LogIn className="size-4 text-emerald-600" />
                  Kedatangan Hari Ini ({data?.arrivals_today.length ?? 0})
                </h2>
                <button
                  type="button"
                  onClick={() => setTab("floorplan")}
                  className="text-xs font-semibold text-brand-700 hover:underline"
                >
                  Lihat Denah →
                </button>
              </div>
              {(() => {
                const q = globalSearch.trim().toLowerCase()
                const rows = (data?.arrivals_today || []).filter((a) => {
                  if (q) {
                    const hay = `${a.guest_name} ${a.guest_phone || ""} ${a.name} ${a.ota_ref || ""} ${a.room_number}`.toLowerCase()
                    if (!hay.includes(q)) return false
                  }
                  if (quickFilter === "UNPAID") return !a.ota_prepaid && a.remaining > 0
                  if (quickFilter === "OTA") return a.source === "OTA" || Boolean(a.ota_ref)
                  if (quickFilter === "WALKIN") return a.source === "Walk-in" || a.channel === "Walk-in"
                  if (quickFilter === "HOLD" || quickFilter === "CO") return false
                  return true
                })
                if (!rows.length) {
                  return (
                    <p className="rounded-xl bg-zinc-50 py-8 text-center text-sm text-zinc-500">
                      {q || quickFilter !== "ALL"
                        ? "Tidak ada kedatangan yang cocok dengan pencarian/filter."
                        : "Belum ada kedatangan terjadwal hari ini."}
                    </p>
                  )
                }
                return (
                  <div className="space-y-2.5">
                    {rows.map((a) => {
                      const roomReady = a.room_physical_status === "READY"
                      const paidReady =
                        a.ota_prepaid || a.payment_status === "LUNAS" || Boolean(a.company)
                      const lights = a.gate_lights
                      const moneyColor: GateLightColor =
                        lights?.money ??
                        (paidReady ? "green" : a.payment_status === "DP" ? "yellow" : "red")
                      const roomColor: GateLightColor = lights?.room ?? (roomReady ? "green" : "red")
                      const guestColor: GateLightColor = lights?.guest ?? "red"
                      const allGreen = lights
                        ? lights.all_green
                        : moneyColor === "green" && roomColor === "green" && guestColor === "green"
                      const lampCls = (c: GateLightColor) =>
                        c === "green"
                          ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                          : c === "yellow"
                            ? "border-amber-300 bg-amber-50 text-amber-900"
                            : "border-rose-300 bg-rose-50 text-rose-900"
                      const dotCls = (c: GateLightColor) =>
                        c === "green"
                          ? "bg-emerald-500"
                          : c === "yellow"
                            ? "bg-amber-400"
                            : "bg-rose-500"
                      return (
                        <div
                          key={a.name}
                          className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-3"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-zinc-900">{a.guest_name}</span>
                                <span className="rounded bg-zinc-200/80 px-1.5 py-0.5 text-[11px] font-semibold text-zinc-700">
                                  {a.channel}
                                </span>
                                <span
                                  className={cn(
                                    "rounded border px-1.5 py-0.5 text-[11px] font-bold",
                                    PAY_STYLE[a.payment_status],
                                  )}
                                >
                                  {a.payment_status}
                                </span>
                              </div>
                              <p className="mt-1 text-xs text-zinc-600">
                                Kamar <strong>{a.room_number || "Belum dipilih"}</strong> (
                                {a.room_type_name}) · {a.nights} malam · Total{" "}
                                <strong>{formatIdr(a.total)}</strong>
                                {a.remaining > 0 && !a.ota_prepaid && (
                                  <span className="ms-1 font-semibold text-rose-700">
                                    (Sisa {formatIdr(a.remaining)})
                                  </span>
                                )}
                              </p>
                              {/* Gerbang 3 Lampu Hijau (klik langsung ke panel terkait) */}
                              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                {(
                                  [
                                    ["money", "Uang", moneyColor],
                                    ["room", "Kamar", roomColor],
                                    ["guest", "Tamu", guestColor],
                                  ] as [GatePanelKey, string, GateLightColor][]
                                ).map(([panel, label, color]) => (
                                  <button
                                    key={panel}
                                    type="button"
                                    onClick={() => setGateTarget({ res: a.name, panel })}
                                    className={cn(
                                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition hover:brightness-95",
                                      lampCls(color),
                                    )}
                                  >
                                    <span className={cn("size-2 rounded-full", dotCls(color))} />
                                    {label}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {!paidReady && (
                                <Button
                                  variant="outline"
                                  onClick={() => setPayTarget(a)}
                                  className="h-8 border-emerald-300 bg-emerald-50 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
                                >
                                  <Receipt className="size-3.5" />
                                  Terima Bayar
                                </Button>
                              )}
                              <Button
                                variant="outline"
                                onClick={() => void openNota(a.folio, a.name, a.ota_prepaid)}
                                className="h-8 bg-white text-xs"
                              >
                                Nota / WA
                              </Button>
                              <Button
                                onClick={() => setGateTarget({ res: a.name })}
                                className={cn(
                                  "h-8 text-xs text-white",
                                  allGreen
                                    ? "bg-emerald-600 hover:bg-emerald-700"
                                    : "bg-brand-600 hover:bg-brand-700",
                                )}
                              >
                                <LogIn className="size-3.5" />
                                {allGreen
                                  ? "Check-In"
                                  : !paidReady
                                    ? "Bayar & Check-In"
                                    : "Proses Check-In"}
                              </Button>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )
              })()}
            </div>

            {/* Keberangkatan & In-House */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-bold text-zinc-900">
                  <LogOut className="size-4 text-sky-600" />
                  Tamu In-House &amp; Keberangkatan ({data?.in_house.length ?? 0})
                </h2>
                <span className="text-xs font-medium text-zinc-500">
                  {data?.departures_today.length ?? 0} Check-Out Hari Ini
                </span>
              </div>
              {!(data?.in_house.length) ? (
                <p className="rounded-xl bg-zinc-50 py-8 text-center text-sm text-zinc-500">
                  Belum ada tamu yang sedang menginap (In-House).
                </p>
              ) : (
                <div className="space-y-2.5">
                  {data.in_house.map((s) => (
                    <div
                      key={s.name}
                      className={cn(
                        "rounded-xl border p-3",
                        s.departing_today
                          ? "border-amber-300 bg-amber-50/50"
                          : "border-zinc-200 bg-zinc-50/60",
                      )}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-sky-600 px-2 py-0.5 text-xs font-bold text-white">
                              {s.room_number}
                            </span>
                            <span className="font-bold text-zinc-900">{s.guest_name}</span>
                            {s.departing_today && (
                              <span className="rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                                CHECK-OUT HARI INI
                              </span>
                            )}
                            <span
                              className={cn(
                                "rounded border px-1.5 py-0.5 text-[11px] font-bold",
                                PAY_STYLE[s.payment_status],
                              )}
                            >
                              {s.payment_status}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-zinc-600">
                            {s.check_in_date} → {s.check_out_date} ({s.room_type_name}) ·
                            Sisa tagihan:{" "}
                            <strong
                              className={s.remaining > 0 ? "text-rose-700" : "text-emerald-700"}
                            >
                              {formatIdr(s.remaining)}
                            </strong>
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                                          variant="outline"
                            onClick={() =>
                              setMoving({ res: s.name, number: s.room_number })
                            }
                            className="h-8 bg-white text-xs"
                          >
                            <ArrowLeftRight className="size-3.5" />
                            Pindah
                          </Button>
                          {s.folio && (
                            <Button
                                              variant="outline"
                              onClick={() => navigate(`/folios/${s.folio}`)}
                              className="h-8 bg-white text-xs"
                            >
                              <Receipt className="size-3.5" />
                              Folio
                            </Button>
                          )}
                          <Button
                                          onClick={() => setCheckingOut(s.name)}
                            className="h-8 bg-sky-600 text-xs text-white hover:bg-sky-700"
                          >
                            <LogOut className="size-3.5" />
                            Check-Out &amp; Nota
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Pengingat HOLD Manual FO */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-bold text-zinc-900">
                  <Clock className="size-4 text-amber-600" />
                  Pengingat HOLD Aktif ({holdCount})
                </h2>
                <span className="text-xs font-medium text-amber-700">
                  Keputusan manual FO (tanpa auto-cancel)
                </span>
              </div>
              {!(data?.holds.length) ? (
                <p className="rounded-xl bg-zinc-50 py-8 text-center text-sm text-zinc-500">
                  Tidak ada reservasi berstatus HOLD saat ini.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {data.holds.map((h) => (
                    <div
                      key={h.name}
                      className={cn(
                        "rounded-xl border p-3",
                        h.is_overdue
                          ? "border-rose-300 bg-rose-50/70"
                          : "border-amber-200 bg-amber-50/40",
                      )}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-zinc-900">{h.guest_name}</span>
                            <span className="rounded bg-zinc-200 px-1.5 py-0.5 text-[11px] font-semibold">
                              {h.channel}
                            </span>
                            <span
                              className={cn(
                                "rounded px-1.5 py-0.5 text-[11px] font-bold",
                                h.is_overdue
                                  ? "bg-rose-600 text-white"
                                  : "bg-amber-200 text-amber-950",
                              )}
                            >
                              {formatCountdown(h.seconds_left)}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-zinc-600">
                            Kamar <strong>{h.room_number || "Belum dipilih"}</strong> (
                            {h.room_type_name}) · {h.check_in_date} → {h.check_out_date} ·{" "}
                            {formatIdr(h.total)}
                          </p>
                          <p className="mt-0.5 text-[11px] text-zinc-500">
                            Dibuat oleh: <strong>{h.created_by_name || "-"}</strong>
                            {h.guest_phone ? ` · HP: ${h.guest_phone}` : " · HP belum diisi"}
                            {(() => {
                              const wa = buildWaReceiptUrl({
                                phone: h.guest_phone,
                                reservation: h.name,
                                guestName: h.guest_name,
                                roomNumber: h.room_number,
                                roomTypeName: h.room_type_name,
                                checkIn: h.check_in_date,
                                checkOut: h.check_out_date,
                                total: h.total,
                                paid: h.paid,
                                remaining: h.remaining,
                                statusLabel: h.is_overdue ? "HOLD OVERDUE — Mohon konfirmasi DP" : "HOLD 24 JAM",
                              })
                              return wa ? (
                                <a
                                  href={wa}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="ms-2 inline-flex items-center rounded bg-emerald-600 px-1.5 py-0.5 font-semibold text-white hover:bg-emerald-700"
                                >
                                  Follow-up WA
                                </a>
                              ) : null
                            })()}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                                          variant="outline"
                            disabled={busy !== null}
                            onClick={() =>
                              void runAction(
                                `ext-${h.name}`,
                                () =>
                                  decideHopeHold(h.name, "EXTEND", {
                                    extend_hours: 24,
                                    reason: "Perpanjangan manual +24 jam oleh FO",
                                  }),
                                `HOLD ${h.guest_name} diperpanjang +24 jam.`,
                              )
                            }
                            className="h-8 bg-white text-xs"
                          >
                            +24 Jam
                          </Button>
                          <Button
                                          disabled={busy !== null}
                            onClick={() =>
                              void runAction(
                                `cfm-${h.name}`,
                                () =>
                                  decideHopeHold(h.name, "CONFIRM", {
                                    reason: "Dikonfirmasi manual oleh FO",
                                  }),
                                `Reservasi ${h.guest_name} berhasil dikonfirmasi (CONFIRMED).`,
                              )
                            }
                            className="h-8 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                          >
                            Konfirmasi
                          </Button>
                          <Button
                                          variant="outline"
                            disabled={busy !== null}
                            onClick={() =>
                              void runAction(
                                `rel-${h.name}`,
                                () =>
                                  decideHopeHold(h.name, "RELEASE", {
                                    reason: "HOLD dilepas manual oleh FO",
                                  }),
                                `HOLD ${h.guest_name} dilepas dan kamar kembali tersedia.`,
                              )
                            }
                            className="h-8 border-rose-200 bg-white text-xs text-rose-700 hover:bg-rose-50"
                          >
                            Lepas
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Antrean Verifikasi FO (HK Kamar + 5 Area + Maintenance) */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-bold text-zinc-900">
                  <ShieldCheck className="size-4 text-indigo-600" />
                  Antrean Verifikasi FO ({verifyTotal})
                </h2>
                <span className="text-xs text-zinc-500">
                  Hanya FO yang bisa ACC → READY / SIAP PAKAI
                </span>
              </div>
              {verifyTotal === 0 ? (
                <p className="rounded-xl bg-emerald-50/70 py-8 text-center text-sm font-medium text-emerald-800">
                  Semua laporan Housekeeping &amp; Maintenance sudah diverifikasi FO!
                </p>
              ) : (
                <div className="space-y-2.5">
                  {data?.verification_queue.rooms.map((item) => (
                    <div
                      key={item.room}
                      className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                "rounded px-2 py-0.5 text-xs font-bold text-white",
                                item.kind === "room_maintenance"
                                  ? "bg-rose-600"
                                  : "bg-indigo-600",
                              )}
                            >
                              Kamar {item.room_number}
                            </span>
                            <span className="text-xs font-semibold text-zinc-700">
                              {item.building} · {item.floor} · {item.room_view}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-zinc-600">{item.note}</p>
                          {(item.reported_by_name || item.minutes_waiting !== undefined) && (
                            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
                              <span>Dilaporkan: <strong>{item.reported_by_name || "-"}</strong></span>
                              {item.minutes_waiting !== undefined && (
                                <span
                                  className={cn(
                                    "rounded px-1.5 py-0.5 font-semibold",
                                    item.sla_breached
                                      ? "bg-rose-600 text-white"
                                      : "bg-zinc-200 text-zinc-700",
                                  )}
                                >
                                  {item.minutes_waiting} mnt lalu{item.sla_breached ? " · SLA > 30m!" : ""}
                                </span>
                              )}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {item.kind === "room_hk" ? (
                            <>
                              <Button
                                disabled={busy !== null}
                                onClick={() =>
                                  void runAction(
                                    `acc-${item.room}`,
                                    () =>
                                      verifyHopeRoom(item.room, "approve", {
                                        reason: "Disetujui FO dari antrean verifikasi.",
                                      }),
                                    `Kamar ${item.room_number} resmi READY!`,
                                  )
                                }
                                className="h-8 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                              >
                                <Check className="size-3.5" />
                                ACC → READY
                              </Button>
                              <Button
                                variant="outline"
                                onClick={() => {
                                  setSelectedRoomId(item.room)
                                  setActionNote("")
                                  setDrawerMode("reject_hk")
                                }}
                                className="h-8 border-rose-200 bg-white text-xs text-rose-700"
                              >
                                Tolak
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                disabled={busy !== null}
                                onClick={() =>
                                  void runAction(
                                    `mt-dirty-${item.room}`,
                                    () =>
                                      verifyHopeRoom(item.room, "approve", {
                                        target_after_maintenance: "Dirty",
                                        reason: "Maintenance selesai — kirim ke HK (DIRTY).",
                                      }),
                                    `Kamar ${item.room_number} keluar Maintenance → DIRTY (Antrean HK).`,
                                  )
                                }
                                className="h-8 bg-amber-600 text-xs text-white hover:bg-amber-700"
                              >
                                Selesai → DIRTY
                              </Button>
                              <Button
                                variant="outline"
                                disabled={busy !== null}
                                onClick={() => {
                                  setPinErr(null)
                                  setPinTask({
                                    title: `Override Darurat — Kamar ${item.room_number}`,
                                    description:
                                      "Akses darurat langsung READY dari Maintenance tanpa lewat HK. Wajib PIN Supervisor & alasan audit.",
                                    actionType: "override_maintenance_ready",
                                    targetDoctype: "Room",
                                    targetName: item.room,
                                  })
                                }}
                                className="h-8 border-amber-300 bg-white text-xs text-amber-900"
                              >
                                Override PIN
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}

                  {data?.verification_queue.areas.map((a) => (
                    <div
                      key={a.public_area}
                      className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="rounded bg-emerald-700 px-2 py-0.5 text-xs font-bold text-white">
                              Area: {a.area_name}
                            </span>
                            <span className="text-xs font-semibold text-zinc-600">
                              {a.area_status === "Maintenance"
                                ? "Perbaikan Maintenance"
                                : "Laporan HK Selesai"}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-zinc-600">{a.note}</p>
                        </div>
                        <div className="flex gap-1.5">
                          <Button
                                          disabled={busy !== null}
                            onClick={() =>
                              void runAction(
                                `acc-area-${a.public_area}`,
                                () =>
                                  updateHopeAreaStatus(
                                    a.public_area,
                                    a.area_status === "Maintenance"
                                      ? "verify_maintenance"
                                      : "approve",
                                    {
                                      reason:
                                        a.area_status === "Maintenance"
                                          ? "Maintenance selesai — kirim pembersihan HK"
                                          : "Disetujui FO — Area SIAP PAKAI",
                                    },
                                  ),
                                `Status area ${a.area_name} diperbarui.`,
                              )
                            }
                            className="h-8 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                          >
                            <Check className="size-3.5" />
                            {a.area_status === "Maintenance" ? "Selesai → HK" : "ACC Siap Pakai"}
                          </Button>
                          {a.area_status === "Pending Verification" && (
                            <Button
                                              variant="outline"
                              onClick={() => {
                                const areaObj = data.public_areas.find(
                                  (p) => p.name === a.public_area,
                                )
                                if (areaObj) {
                                  setAreaInput("")
                                  setAreaModal({ area: areaObj, mode: "reject" })
                                }
                              }}
                              className="h-8 border-rose-200 bg-white text-xs text-rose-700"
                            >
                              Tolak
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: DENAH GEDUNG LANTAI PER LANTAI */}
      {tab === "floorplan" && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-zinc-200 bg-white p-3.5 shadow-sm">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Cari nomor kamar atau nama tamu…"
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pe-3 ps-9 text-sm focus:border-brand-600 focus:bg-white focus:outline-none"
              />
            </div>
            <select
              value={fBuilding}
              onChange={(e) => setFBuilding(e.target.value as "ALL" | "Timur" | "Barat")}
              className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm"
            >
              <option value="ALL">Semua Gedung</option>
              <option value="Timur">Gedung Timur</option>
              <option value="Barat">Gedung Barat</option>
            </select>
            <select
              value={fFloor}
              onChange={(e) => setFFloor(e.target.value)}
              className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm"
            >
              <option value="ALL">Semua Lantai</option>
              {allFloors.map((fl) => (
                <option key={fl} value={fl}>
                  {fl}
                </option>
              ))}
            </select>
            <select
              value={fView}
              onChange={(e) => setFView(e.target.value as "ALL" | "Pool" | "Garden")}
              className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm"
            >
              <option value="ALL">Semua View</option>
              <option value="Pool">View Pool</option>
              <option value="Garden">View Garden</option>
            </select>
            <select
              value={fType}
              onChange={(e) => setFType(e.target.value)}
              className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm"
            >
              <option value="ALL">Semua Tipe</option>
              {(data?.room_types ?? []).map((rt) => (
                <option key={rt.name} value={rt.name}>
                  {rt.room_type_name}
                </option>
              ))}
            </select>
            <select
              value={fStatus}
              onChange={(e) => setFStatus(e.target.value)}
              className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm"
            >
              <option value="ALL">Semua Status</option>
              <option value="READY">READY</option>
              <option value="OCCUPIED">OCCUPIED</option>
              <option value="DIRTY">DIRTY</option>
              <option value="PENDING_VERIFY">Menunggu ACC FO</option>
              <option value="MAINTENANCE">MAINTENANCE</option>
            </select>
          </div>

          {/* Color Legend */}
          <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-600">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="size-2.5 rounded-full bg-emerald-500" /> READY ({counts.READY})
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="size-2.5 rounded-full bg-sky-500" /> OCCUPIED ({counts.OCCUPIED})
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="size-2.5 rounded-full bg-amber-500" /> DIRTY ({counts.DIRTY})
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="size-2.5 rounded-full bg-indigo-600" /> Menunggu ACC FO (
              {counts.pending_verification})
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="size-2.5 rounded-full bg-rose-500" /> MAINTENANCE (
              {counts.MAINTENANCE})
            </span>
          </div>

          {/* Architectural Corridor Strip */}
          <div className="flex flex-wrap items-center justify-center gap-3 rounded-xl border border-sky-200 bg-gradient-to-r from-emerald-50 via-sky-50 to-emerald-50 px-4 py-2 text-xs font-semibold text-sky-900">
            <span className="inline-flex items-center gap-1.5">
              <Trees className="size-4 text-emerald-600" /> Taman &amp; Garden View
            </span>
            <span>•</span>
            <span className="inline-flex items-center gap-1.5">
              <Waves className="size-4 text-sky-600" /> Koridor Kolam Renang Utama &amp; Pool
              View
            </span>
            <span>•</span>
            <span>Klik kartu kamar mana saja untuk detail, booking, check-in, atau verifikasi FO</span>
          </div>

          {/* Two Wings Side-by-Side */}
          <div className="grid gap-5 xl:grid-cols-2">
            {(fBuilding === "ALL" || fBuilding === "Timur") &&
              renderWingColumn(
                "Gedung Timur",
                "Sisi Timur · Lantai 3 → 2 → 1 (Target 38 Kamar)",
                wings.timur,
              )}
            {(fBuilding === "ALL" || fBuilding === "Barat") &&
              renderWingColumn(
                "Gedung Barat",
                "Sisi Barat · Lantai 3 → 2 → 1 (Target 40 Kamar)",
                wings.barat,
              )}
          </div>
          {wings.other.length > 0 &&
            renderWingColumn(
              "Kamar Lainnya (Belum Ditentukan Gedung Timur/Barat)",
              "Atur gedung melalui menu Impor/Edit Kamar",
              wings.other,
            )}
        </div>
      )}

      {/* TAB 3: KALENDER BULANAN (1 s/d AKHIR BULAN) */}
      {tab === "calendar" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  const next = shiftMonth(data?.month ?? "2027-01", -1)
                  setMonth(next)
                  void load(next)
                }}
              >
                <ChevronLeft className="size-4" />
              </Button>
              <span className="min-w-[160px] text-center text-base font-bold text-zinc-900">
                {monthLabel(data?.month ?? "2027-01")}
              </span>
              <Button
                variant="outline"
                onClick={() => {
                  const next = shiftMonth(data?.month ?? "2027-01", 1)
                  setMonth(next)
                  void load(next)
                }}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={fBuilding}
                onChange={(e) => setFBuilding(e.target.value as "ALL" | "Timur" | "Barat")}
                className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">Semua Gedung</option>
                <option value="Timur">Timur</option>
                <option value="Barat">Barat</option>
              </select>
              <select
                value={fFloor}
                onChange={(e) => setFFloor(e.target.value)}
                className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">Semua Lantai</option>
                {allFloors.map((fl) => (
                  <option key={fl} value={fl}>
                    {fl}
                  </option>
                ))}
              </select>
              <select
                value={fView}
                onChange={(e) => setFView(e.target.value as "ALL" | "Pool" | "Garden")}
                className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">Semua View</option>
                <option value="Pool">Pool</option>
                <option value="Garden">Garden</option>
              </select>
              <span className="inline-flex items-center gap-1 rounded bg-sky-100 px-2 py-1 font-semibold text-sky-800">
                Checked In
              </span>
              <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-1 font-semibold text-emerald-800">
                Confirmed
              </span>
              <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-1 font-semibold text-amber-900">
                HOLD
              </span>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-zinc-200 bg-white shadow-sm">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-200 bg-zinc-50">
                  <th className="sticky start-0 z-10 min-w-[140px] border-e border-zinc-200 bg-zinc-50 px-3 py-2 text-start font-bold text-zinc-700">
                    Kamar
                  </th>
                  {calendarDays.map((d) => (
                    <th
                      key={d.date}
                      className={cn(
                        "min-w-[34px] border-e border-zinc-100 px-1 py-2 text-center font-semibold",
                        d.date === data?.date
                          ? "bg-brand-100 text-brand-900"
                          : "text-zinc-600",
                      )}
                    >
                      {d.day}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredRooms.map((room) => {
                  const roomBookings = bookingsByRoom.get(room.name) ?? []
                  return (
                    <tr
                      key={room.name}
                      className="border-b border-zinc-100 hover:bg-zinc-50/60"
                    >
                      <td className="sticky start-0 z-10 border-e border-zinc-200 bg-white px-3 py-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedRoomId(room.name)}
                          className="flex w-full items-center justify-between text-start hover:text-brand-700"
                        >
                          <span className="font-bold text-zinc-900">{room.room_number}</span>
                          <span className="text-[10px] text-zinc-500">
                            {shortType(room.room_type_name)}
                          </span>
                        </button>
                      </td>
                      {calendarDays.map((d) => {
                        // Half-open [check_in_date, check_out_date) rule
                        const b =
                          roomBookings.find(
                            (x) => d.date >= x.check_in_date && d.date < x.check_out_date,
                          ) ?? null
                        const tone = !b
                          ? "hover:bg-emerald-50"
                          : b.status === "Checked In"
                            ? "bg-sky-500 text-white hover:bg-sky-600"
                            : b.status === "Held" || b.status === "Pending Payment"
                              ? "bg-amber-400 text-zinc-950 hover:bg-amber-500"
                              : b.status === "Checked Out"
                                ? "bg-zinc-200 text-zinc-700"
                                : "bg-emerald-500 text-white hover:bg-emerald-600"
                        return (
                          <td
                            key={d.date}
                            className="border-e border-zinc-100 p-0.5 text-center"
                          >
                            <button
                              type="button"
                              onClick={() => setCalCell({ room, date: d.date, booking: b })}
                              title={
                                b
                                  ? `${b.guest_name} (${b.status} · ${b.channel})`
                                  : `Kamar ${room.room_number} kosong ${d.date}`
                              }
                              className={cn(
                                "h-6 w-full rounded text-[10px] font-bold transition-colors",
                                tone,
                              )}
                            >
                              {b ? (d.date === b.check_in_date ? b.guest_name.slice(0, 2).toUpperCase() : "·") : ""}
                            </button>
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: 5 AREA UMUM */}
      {tab === "areas" && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm text-emerald-950">
            <strong>Kendali 5 Area Umum (Taman, Auditorium, Kolam Renang, Area Bermain Anak, Rooftop):</strong>{" "}
            Housekeeping melaporkan kebersihan area selesai → <strong>FO memverifikasi (ACC / Tolak)</strong>.
            Untuk Auditorium, Rooftop, dan Taman, FO juga bisa mengunci status{" "}
            <strong>Sedang Acara</strong> dan otomatis meneruskannya ke antrean HK setelah acara selesai.
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {(data?.public_areas ?? []).map((area) => {
              const st = AREA_STYLE[area.area_status] ?? AREA_STYLE.Ready
              return (
                <div
                  key={area.name}
                  className={cn(
                    "flex flex-col justify-between rounded-2xl border bg-white p-5 shadow-sm",
                    st.cardBorder,
                  )}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
                          {area.area_code || area.category}
                        </p>
                        <h3 className="text-lg font-bold text-zinc-900">{area.area_name}</h3>
                      </div>
                      <span
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-xs font-bold",
                          st.badge,
                        )}
                      >
                        {st.label}
                      </span>
                    </div>

                    {area.checklist_summary && (
                      <p className="text-xs leading-relaxed text-zinc-600">
                        {area.checklist_summary}
                      </p>
                    )}

                    {area.area_status === "In Event" && area.event_name && (
                      <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-950">
                        <strong>Acara Aktif:</strong> {area.event_name}
                      </div>
                    )}

                    {area.pending_note && area.area_status !== "Ready" && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                        <strong>Catatan:</strong> {area.pending_note}
                      </div>
                    )}

                    {area.maintenance_reason && area.area_status === "Maintenance" && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-950">
                        <strong>Maintenance:</strong> {area.maintenance_reason}
                      </div>
                    )}

                    {area.last_verified_on && (
                      <p className="text-[11px] text-zinc-400">
                        Terakhir ACC FO: {area.last_verified_by_name} · {area.last_verified_on.slice(0, 16)}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2 border-t border-zinc-100 pt-3">
                    {area.area_status === "Pending Verification" && (
                      <>
                        <Button
                          disabled={busy !== null}
                          onClick={() =>
                            void runAction(
                              `a-acc-${area.name}`,
                              () =>
                                updateHopeAreaStatus(area.name, "approve", {
                                  reason: "FO menyetujui kebersihan area -> SIAP PAKAI",
                                }),
                              `Area ${area.area_name} resmi SIAP PAKAI!`,
                            )
                          }
                          className="bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                        >
                          <Check className="size-3.5" />
                          ACC Siap Pakai
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => {
                            setAreaInput("")
                            setAreaModal({ area, mode: "reject" })
                          }}
                          className="border-rose-200 text-xs text-rose-700"
                        >
                          Tolak + Alasan
                        </Button>
                      </>
                    )}

                    {area.area_status === "Needs Cleaning" && (
                      <Button
                        variant="outline"
                        disabled={busy !== null}
                        onClick={() =>
                          void runAction(
                            `a-hk-${area.name}`,
                            () =>
                              updateHopeAreaStatus(area.name, "submit_clean", {
                                reason: "HK melaporkan area selesai dibersihkan.",
                              }),
                            `Laporan HK ${area.area_name} masuk antrean verifikasi FO.`,
                          )
                        }
                        className="text-xs"
                      >
                        Lapor HK Selesai
                      </Button>
                    )}

                    {area.area_status === "Ready" && (
                      <>
                        {area.supports_event && (
                          <Button
                            onClick={() => {
                              setAreaInput("")
                              setAreaModal({ area, mode: "event" })
                            }}
                            className="bg-sky-600 text-xs text-white hover:bg-sky-700"
                          >
                            Mulai Acara
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          disabled={busy !== null}
                          onClick={() =>
                            void runAction(
                              `a-dirty-${area.name}`,
                              () =>
                                updateHopeAreaStatus(area.name, "mark_dirty", {
                                  reason: "FO menjadwalkan pembersihan rutin.",
                                }),
                              `${area.area_name} dikirim ke antrean HK.`,
                            )
                          }
                          className="text-xs"
                        >
                          Minta HK Bersihkan
                        </Button>
                      </>
                    )}

                    {area.area_status === "In Event" && (
                      <Button
                        disabled={busy !== null}
                        onClick={() =>
                          void runAction(
                            `a-end-${area.name}`,
                            () => updateHopeAreaStatus(area.name, "end_event"),
                            `Acara di ${area.area_name} selesai → otomatis masuk antrean HK.`,
                          )
                        }
                        className="bg-amber-600 text-xs text-white hover:bg-amber-700"
                      >
                        Selesai Acara → HK
                      </Button>
                    )}

                    {area.area_status === "Maintenance" ? (
                      <Button
                        disabled={busy !== null}
                        onClick={() =>
                          void runAction(
                            `a-mt-ok-${area.name}`,
                            () =>
                              updateHopeAreaStatus(area.name, "verify_maintenance", {
                                reason: "Perbaikan selesai, lanjut pembersihan HK.",
                              }),
                            `Maintenance ${area.area_name} selesai → masuk antrean HK.`,
                          )
                        }
                        className="bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                      >
                        Selesai Maintenance → HK
                      </Button>
                    ) : (
                      area.area_status !== "In Event" && (
                        <Button
                          variant="outline"
                          onClick={() => {
                            setAreaInput("")
                            setAreaModal({ area, mode: "maintenance" })
                          }}
                          className="border-rose-200 text-xs text-rose-700"
                        >
                          <Wrench className="size-3.5" />
                          Maintenance
                        </Button>
                      )
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* TAB 5: RIWAYAT PERMANEN & IMPOR NOMOR KAMAR RESMI */}
      {tab === "history" && (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Immutable Log Feed */}
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-zinc-900">
                  Riwayat Status Kamar &amp; Area (Permanen)
                </h2>
                <p className="text-xs text-zinc-500">
                  Log bersifat append-only — tidak dapat diubah atau dihapus.
                </p>
              </div>
              <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-semibold text-zinc-700">
                {data?.recent_logs.length ?? 0} Catatan Terbaru
              </span>
            </div>
            <div className="max-h-[540px] space-y-2 overflow-y-auto pe-1">
              {!(data?.recent_logs.length) ? (
                <p className="py-10 text-center text-sm text-zinc-400">
                  Belum ada riwayat perubahan status.
                </p>
              ) : (
                data.recent_logs.map((log) => (
                  <div
                    key={log.name}
                    className="rounded-xl border border-zinc-100 bg-zinc-50/70 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-zinc-900">
                        {log.target_type === "Room"
                          ? `Kamar ${log.room_number}`
                          : `Area ${log.area_name}`}
                      </span>
                      <span className="text-[11px] text-zinc-400">
                        {log.changed_on.slice(0, 16)}
                      </span>
                    </div>
                    <p className="mt-1 font-medium text-brand-700">
                      {log.from_status || "-"} → {log.to_status}
                    </p>
                    {log.reason && <p className="mt-0.5 text-zinc-600">{log.reason}</p>}
                    <p className="mt-1 text-[11px] text-zinc-400">
                      Petugas: {log.changed_by_name} ({log.action_type})
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Official 78-Room Number Import Tool */}
          <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-zinc-900">
                <Upload className="size-4 text-brand-600" />
                Ganti / Impor Nomor Kamar Resmi The Hope Heritage
              </h2>
              <p className="mt-1 text-xs text-zinc-600">
                Tempel daftar CSV dari Excel manajemen untuk mengganti nomor kamar contoh
                (T101–B313) menjadi nomor kamar resmi tanpa menghapus riwayat.
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-zinc-700">
                Impor Cepat via CSV (Format: NomorLama,NomorBaru,Gedung,Lantai,View,Tipe)
              </label>
              <textarea
                rows={4}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder={"T101,101,Timur,Lantai 1,Pool,Standar Reguler\nT102,102,Timur,Lantai 1,Pool,Standar Reguler"}
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 p-3 font-mono text-xs focus:border-brand-600 focus:bg-white focus:outline-none"
              />
              <Button
                onClick={handleImportCsv}
                disabled={busy !== null}
                className="bg-brand-600 text-xs text-white hover:bg-brand-700"
              >
                <Upload className="size-3.5" />
                Terapkan CSV Nomor Resmi
              </Button>
            </div>

            <div className="border-t border-zinc-100 pt-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-700">
                  Atau Ubah Langsung per Kamar ({data?.rooms.length ?? 0} kamar)
                </span>
                <Button
                  variant="outline"
                  onClick={handleImportTable}
                  disabled={busy !== null || Object.keys(renameDrafts).length === 0}
                  className="h-7 text-xs"
                >
                  Simpan Perubahan ({Object.values(renameDrafts).filter(Boolean).length})
                </Button>
              </div>
              <div className="max-h-[300px] overflow-y-auto rounded-xl border border-zinc-200">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-zinc-50 text-zinc-600">
                    <tr>
                      <th className="px-3 py-2 text-start">Saat Ini</th>
                      <th className="px-3 py-2 text-start">Gedung / Lt / View</th>
                      <th className="px-3 py-2 text-start">Nomor Resmi Baru</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.rooms ?? []).map((r) => (
                      <tr key={r.name} className="border-t border-zinc-100">
                        <td className="px-3 py-1.5 font-bold text-zinc-900">
                          {r.room_number}
                          {r.is_sample_room_number && (
                            <span className="ms-1 text-[10px] font-normal text-amber-700">
                              (contoh)
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-zinc-600">
                          {r.building || "-"} · {r.floor || "-"} · {r.room_view || "-"}
                        </td>
                        <td className="px-3 py-1.5">
                          <input
                            value={renameDrafts[r.name] ?? ""}
                            onChange={(e) =>
                              setRenameDrafts((prev) => ({
                                ...prev,
                                [r.name]: e.target.value,
                              }))
                            }
                            placeholder={r.room_number}
                            className="w-28 rounded-lg border border-zinc-200 px-2 py-1 text-xs focus:border-brand-600 focus:outline-none"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SLIDE-OVER ROOM DETAIL DRAWER */}
      {selectedRoom && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[1px]"
          onClick={() => setSelectedRoomId(null)}
        >
          <div
            className="animate-sheet-in flex h-full w-full max-w-md flex-col bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-zinc-200 bg-gradient-to-r from-amber-50/80 to-white px-5 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <DoorOpen className="size-5 text-brand-700" />
                  <h2 className="text-xl font-bold text-zinc-900">
                    Kamar {selectedRoom.room_number}
                  </h2>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-xs font-bold",
                      selectedRoom.pending_verification
                        ? "bg-indigo-600 text-white"
                        : PHYS_STYLE[selectedRoom.physical_status].badge,
                    )}
                  >
                    {selectedRoom.pending_verification
                      ? "MENUNGGU ACC FO"
                      : selectedRoom.physical_status}
                  </span>
                </div>
                <p className="mt-1 text-xs text-zinc-600">
                  Gedung {selectedRoom.building || "-"} · {selectedRoom.floor || "-"} · View{" "}
                  {selectedRoom.room_view || "-"} · {selectedRoom.room_type_name}
                </p>
                <p className="mt-0.5 text-xs font-semibold text-brand-700">
                  Tarif dasar: {formatIdr(selectedRoom.base_price)} / malam (+10% PB1 Pajak Hotel)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRoomId(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
              >
                <X className="size-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {/* Current Stay or Today Arrival */}
              {selectedRoom.stay ? (
                <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase text-sky-800">
                      Tamu Sedang Menginap
                    </span>
                    <span
                      className={cn(
                        "rounded border px-2 py-0.5 text-[11px] font-bold",
                        PAY_STYLE[selectedRoom.stay.payment_status],
                      )}
                    >
                      {selectedRoom.stay.payment_status}
                    </span>
                  </div>
                  <p className="mt-1 font-bold text-zinc-900">
                    {selectedRoom.stay.guest_name}
                  </p>
                  <p className="text-xs text-zinc-600">
                    {selectedRoom.stay.name} · {selectedRoom.stay.channel} ·{" "}
                    {selectedRoom.stay.check_in_date} → {selectedRoom.stay.check_out_date}
                  </p>
                  <p className="mt-1 text-xs text-zinc-700">
                    Sisa tagihan:{" "}
                    <strong>{formatIdr(selectedRoom.stay.remaining)}</strong>
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      onClick={() => setCheckingOut(selectedRoom.stay!.name)}
                      className="bg-sky-600 text-xs text-white hover:bg-sky-700"
                    >
                      <LogOut className="size-3.5" />
                      Check-Out &amp; Nota
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() =>
                        setMoving({
                          res: selectedRoom.stay!.name,
                          number: selectedRoom.room_number,
                        })
                      }
                      className="bg-white text-xs"
                    >
                      <ArrowLeftRight className="size-3.5" />
                      Pindah Kamar
                    </Button>
                    {selectedRoom.stay.folio && (
                      <Button
                        variant="outline"
                        onClick={() => navigate(`/folios/${selectedRoom.stay!.folio}`)}
                        className="bg-white text-xs"
                      >
                        <Receipt className="size-3.5" />
                        Buka Folio
                      </Button>
                    )}
                  </div>
                </div>
              ) : selectedRoom.arrival ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase text-emerald-800">
                      Kedatangan Hari Ini
                    </span>
                    <span
                      className={cn(
                        "rounded border px-2 py-0.5 text-[11px] font-bold",
                        PAY_STYLE[selectedRoom.arrival.payment_status],
                      )}
                    >
                      {selectedRoom.arrival.payment_status}
                    </span>
                  </div>
                  <p className="mt-1 font-bold text-zinc-900">
                    {selectedRoom.arrival.guest_name}
                  </p>
                  <p className="text-xs text-zinc-600">
                    {selectedRoom.arrival.name} · {selectedRoom.arrival.channel} · Total{" "}
                    {formatIdr(selectedRoom.arrival.total)}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      onClick={() => setGateTarget({ res: selectedRoom.arrival!.name })}
                      className="bg-brand-600 text-xs text-white hover:bg-brand-700"
                    >
                      <LogIn className="size-3.5" />
                      Check-In (3 Lampu)
                    </Button>
                    {selectedRoom.arrival.folio && (
                      <Button
                        variant="outline"
                        onClick={() => navigate(`/folios/${selectedRoom.arrival!.folio}`)}
                        className="bg-white text-xs"
                      >
                        <Receipt className="size-3.5" />
                        Folio &amp; Bayar
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5">
                  <p className="text-xs font-semibold text-zinc-700">
                    Kamar kosong hari ini
                  </p>
                  {canBook && selectedRoom.physical_status !== "MAINTENANCE" && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <Button
                        onClick={() =>
                          openBooking({
                            room_type: selectedRoom.room_type,
                            room: selectedRoom.name,
                            room_number: selectedRoom.room_number,
                            date: data?.date,
                          })
                        }
                        className="bg-brand-600 text-xs text-white hover:bg-brand-700"
                      >
                        <Plus className="size-3.5" />
                        Booking Kamar Ini
                      </Button>
                      {selectedRoom.physical_status === "READY" && (
                        <Button
                          variant="outline"
                          onClick={() =>
                            openBooking({
                              room_type: selectedRoom.room_type,
                              room: selectedRoom.name,
                              room_number: selectedRoom.room_number,
                              date: data?.date,
                              walkIn: true,
                            })
                          }
                          className="bg-white text-xs"
                        >
                          <KeyRound className="size-3.5" />
                          Walk-In Langsung
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* FO Room Status & Verification Controls */}
              {selectedRoom.occupancy_status !== "Occupied" && (
                <div className="space-y-2.5 rounded-xl border border-zinc-200 p-3.5">
                  <p className="text-xs font-bold uppercase tracking-wide text-zinc-500">
                    Kendali Status &amp; Verifikasi FO
                  </p>

                  {selectedRoom.notes && (
                    <p className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">
                      Catatan: {selectedRoom.notes}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {selectedRoom.physical_status === "DIRTY" &&
                      !selectedRoom.pending_verification && (
                        <Button
                          variant="outline"
                          disabled={busy !== null}
                          onClick={() =>
                            void runAction(
                              "sub-hk",
                              () =>
                                verifyHopeRoom(selectedRoom.name, "submit_clean", {
                                  reason: "Laporan HK selesai dibersihkan.",
                                }),
                              `Kamar ${selectedRoom.room_number} masuk antrean verifikasi FO.`,
                            )
                          }
                          className="text-xs"
                        >
                          Lapor HK Selesai
                        </Button>
                      )}

                    {selectedRoom.pending_verification && (
                      <>
                        <Button
                          disabled={busy !== null}
                          onClick={() =>
                            void runAction(
                              "acc-room",
                              () =>
                                verifyHopeRoom(selectedRoom.name, "approve", {
                                  reason: "Disetujui FO menjadi READY.",
                                }),
                              `Kamar ${selectedRoom.room_number} diverifikasi READY!`,
                            )
                          }
                          className="bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                        >
                          <Check className="size-3.5" />
                          ACC FO → READY
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => {
                            setActionNote("")
                            setDrawerMode("reject_hk")
                          }}
                          className="border-rose-200 text-xs text-rose-700"
                        >
                          Tolak HK (Alasan)
                        </Button>
                      </>
                    )}

                    {selectedRoom.physical_status === "MAINTENANCE" ? (
                      <>
                        <Button
                          disabled={busy !== null}
                          onClick={() =>
                            void runAction(
                              "mt-d",
                              () =>
                                verifyHopeRoom(selectedRoom.name, "approve", {
                                  target_after_maintenance: "Dirty",
                                  reason: "Maintenance selesai — kirim pembersihan HK.",
                                }),
                              `Kamar ${selectedRoom.room_number} keluar Maintenance → DIRTY.`,
                            )
                          }
                          className="bg-amber-600 text-xs text-white hover:bg-amber-700"
                        >
                          Selesai MT → DIRTY (HK)
                        </Button>
                        <Button
                          variant="outline"
                          disabled={busy !== null}
                          onClick={() => {
                            setPinErr(null)
                            setPinTask({
                              title: `Override Darurat — Kamar ${selectedRoom.room_number}`,
                              description:
                                "Kamar Maintenance wajib lewat DIRTY (antrean HK). Akses langsung READY membutuhkan PIN Supervisor & alasan tertulis.",
                              actionType: "override_maintenance_ready",
                              targetDoctype: "Room",
                              targetName: selectedRoom.name,
                            })
                          }}
                          className="border-amber-300 text-xs text-amber-900"
                        >
                          Override PIN → READY
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="outline"
                        onClick={() => {
                          setActionNote("")
                          setDrawerMode("maintenance")
                        }}
                        className="border-rose-200 text-xs text-rose-700"
                      >
                        <Wrench className="size-3.5" />
                        Kunci Maintenance
                      </Button>
                    )}
                  </div>

                  {drawerMode !== "none" && (
                    <div className="mt-2 space-y-2 rounded-xl border border-rose-200 bg-rose-50/60 p-3">
                      <label className="block text-xs font-semibold text-rose-900">
                        {drawerMode === "reject_hk"
                          ? "Alasan Penolakan HK (Wajib):"
                          : "Alasan Kerusakan / Maintenance (Wajib):"}
                      </label>
                      {drawerMode === "reject_hk" && (
                        <div className="flex flex-wrap gap-1">
                          {[
                            "Kamar mandi kurang bersih",
                            "Bau apek",
                            "AC kurang dingin",
                            "Linen belum ganti",
                          ].map((chip) => (
                            <button
                              key={chip}
                              type="button"
                              onClick={() => setActionNote((cur) => (cur ? `${cur}; ${chip}` : chip))}
                              className="rounded-full border border-rose-300 bg-white px-2 py-0.5 text-[11px] font-medium text-rose-800 hover:bg-rose-100"
                            >
                              + {chip}
                            </button>
                          ))}
                        </div>
                      )}
                      <input
                        value={actionNote}
                        onChange={(e) => setActionNote(e.target.value)}
                        placeholder={
                          drawerMode === "reject_hk"
                            ? "Contoh: Kamar mandi masih basah / handuk kurang"
                            : "Contoh: AC bocor / kunci pintu bermasalah"
                        }
                        className="w-full rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs focus:border-rose-500 focus:outline-none"
                      />
                      <div className="flex gap-2">
                        <Button
                          disabled={busy !== null || !actionNote.trim()}
                          onClick={() => {
                            const note = actionNote.trim()
                            if (drawerMode === "reject_hk") {
                              void runAction(
                                "rej-room",
                                async () => {
                                  await verifyHopeRoom(selectedRoom.name, "reject", {
                                    reason: note,
                                  })
                                  setDrawerMode("none")
                                  setActionNote("")
                                },
                                `Kamar ${selectedRoom.room_number} dikembalikan ke HK (DIRTY).`,
                              )
                            } else {
                              void runAction(
                                "mt-lock",
                                async () => {
                                  await markHopeRoomMaintenance(selectedRoom.name, note)
                                  setDrawerMode("none")
                                  setActionNote("")
                                },
                                `Kamar ${selectedRoom.room_number} dikunci ke MAINTENANCE.`,
                              )
                            }
                          }}
                          className="bg-rose-600 text-xs text-white hover:bg-rose-700"
                        >
                          Simpan
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => setDrawerMode("none")}
                          className="bg-white text-xs"
                        >
                          Batal
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Immutable Room History */}
              <div className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-zinc-500">
                  <History className="size-3.5" />
                  Riwayat Status Permanen Kamar {selectedRoom.room_number}
                </h3>
                {roomLogsLoading ? (
                  <p className="text-xs text-zinc-400">Memuat riwayat…</p>
                ) : roomLogs.length === 0 ? (
                  <p className="rounded-xl bg-zinc-50 p-3 text-xs text-zinc-400">
                    Belum ada riwayat perubahan untuk kamar ini.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {roomLogs.map((l) => (
                      <div
                        key={l.name}
                        className="rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2 text-xs"
                      >
                        <div className="flex justify-between gap-2">
                          <span className="font-semibold text-zinc-800">
                            {l.from_status || "-"} → {l.to_status}
                          </span>
                          <span className="text-[10px] text-zinc-400">
                            {l.changed_on.slice(0, 16)}
                          </span>
                        </div>
                        {l.reason && <p className="mt-0.5 text-zinc-600">{l.reason}</p>}
                        <p className="text-[10px] text-zinc-400">{l.changed_by_name}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* AREA ACTION MODAL */}
      {areaModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setAreaModal(null)}
        >
          <div
            className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-zinc-900">
              {areaModal.mode === "event"
                ? `Mulai Acara di ${areaModal.area.area_name}`
                : areaModal.mode === "reject"
                  ? `Tolak Kebersihan ${areaModal.area.area_name}`
                  : `Kunci Maintenance ${areaModal.area.area_name}`}
            </h3>
            <input
              value={areaInput}
              onChange={(e) => setAreaInput(e.target.value)}
              placeholder={
                areaModal.mode === "event"
                  ? "Nama acara (mis. Wedding Gala / Seminar Korporat)"
                  : areaModal.mode === "reject"
                    ? "Alasan penolakan (wajib)"
                    : "Alasan kerusakan / maintenance (wajib)"
              }
              className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setAreaModal(null)}>
                Batal
              </Button>
              <Button
                disabled={!areaInput.trim() || busy !== null}
                onClick={() => {
                  const val = areaInput.trim()
                  const { area, mode } = areaModal
                  void runAction(
                    `area-modal-${area.name}`,
                    async () => {
                      if (mode === "event") {
                        await updateHopeAreaStatus(area.name, "start_event", {
                          event_name: val,
                        })
                      } else if (mode === "reject") {
                        await updateHopeAreaStatus(area.name, "reject", { reason: val })
                      } else {
                        await updateHopeAreaStatus(area.name, "set_maintenance", {
                          reason: val,
                        })
                      }
                      setAreaModal(null)
                    },
                    `Status area ${area.area_name} berhasil diperbarui.`,
                  )
                }}
                className="bg-brand-600 text-white hover:bg-brand-700"
              >
                Simpan
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* CALENDAR CELL DETAIL MODAL (PDF BAB 8) */}
      {calCell && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setCalCell(null)}
        >
          <div
            className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-zinc-900">
                  Kamar {calCell.room.room_number} · {calCell.date}
                </h3>
                <p className="text-xs text-zinc-500">
                  Gedung {calCell.room.building || "-"} · {calCell.room.floor || "-"} · View{" "}
                  {calCell.room.room_view || "-"} · Status Fisik:{" "}
                  <strong>{calCell.room.physical_status}</strong>
                </p>
              </div>
              <button type="button" onClick={() => setCalCell(null)}>
                <X className="size-4 text-zinc-400" />
              </button>
            </div>

            {calCell.booking ? (
              <div className="space-y-1.5 rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 text-xs">
                <p>
                  Kode Booking: <strong>{calCell.booking.name}</strong>
                </p>
                <p>
                  Nama Tamu: <strong>{calCell.booking.guest_name}</strong>
                </p>
                <p>
                  Kanal: <strong>{calCell.booking.channel}</strong>{" "}
                  {calCell.booking.ota_ref ? `(${calCell.booking.ota_ref})` : ""}
                </p>
                <p>
                  Status Reservasi: <strong>{calCell.booking.status}</strong>
                </p>
                <p>
                  Status Pembayaran: <strong>{calCell.booking.payment_status}</strong> (Total{" "}
                  {fmtAmount(calCell.booking.total)})
                </p>
                <p>
                  Tanggal Menginap:{" "}
                  <strong>
                    {calCell.booking.check_in_date} → {calCell.booking.check_out_date}
                  </strong>
                </p>
              </div>
            ) : (
              <p className="rounded-xl bg-emerald-50 p-3.5 text-xs text-emerald-900">
                Kamar kosong pada tanggal {calCell.date}.
              </p>
            )}

            <div className="flex justify-end gap-2">
              {!calCell.booking && canBook && (
                <Button
                  onClick={() => {
                    const target = calCell
                    setCalCell(null)
                    openBooking({
                      room_type: target.room.room_type,
                      room: target.room.name,
                      room_number: target.room.room_number,
                      date: target.date,
                    })
                  }}
                  className="bg-brand-600 text-xs text-white hover:bg-brand-700"
                >
                  <Plus className="size-3.5" />
                  Booking Tanggal Ini
                </Button>
              )}
              {calCell.booking?.folio && (
                <Button
                  variant="outline"
                  onClick={() => {
                    const f = calCell.booking!.folio!
                    setCalCell(null)
                    navigate(`/folios/${f}`)
                  }}
                  className="text-xs"
                >
                  Buka Folio
                </Button>
              )}
              <Button variant="outline" onClick={() => setCalCell(null)}>
                Tutup
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* NATIVE KAMRA GUIDED DIALOGS (SINGLE WRITE PATH) */}
      {gateTarget && (
        <HopeCheckInGateDrawer
          reservation={gateTarget.res}
          initialPanel={gateTarget.panel}
          bankAccounts={shiftInfo?.bank_accounts || []}
          supervisors={shiftInfo?.supervisors || []}
          hasActiveShift={Boolean(shiftInfo?.active_shift)}
          onClose={() => setGateTarget(null)}
          onCompleted={(msg) => {
            flash(msg)
            void load()
          }}
          onOpenNota={(folio, resId, hideOta) => {
            setGateTarget(null)
            void openNota(folio, resId, Boolean(hideOta))
          }}
        />
      )}
      {checkingIn && (
        <CheckInDialog
          reservation={checkingIn}
          onClose={() => setCheckingIn(null)}
          onDone={() => {
            setCheckingIn(null)
            flash("Check-in berhasil diselesaikan!")
            void load()
          }}
        />
      )}
      {checkingOut && (
        <CheckOutDialog
          reservation={checkingOut}
          onClose={() => setCheckingOut(null)}
          onDone={() => {
            setCheckingOut(null)
            flash("Check-out selesai — kamar otomatis masuk antrean Housekeeping (DIRTY).")
            void load()
          }}
        />
      )}
      {moving && (
        <RoomChangeDialog
          reservation={moving.res}
          currentRoomNumber={moving.number}
          onClose={() => setMoving(null)}
          onMoved={() => {
            setMoving(null)
            flash("Pindah kamar berhasil! Kamar lama otomatis menjadi DIRTY.")
            void load()
          }}
        />
      )}
      {payTarget && (
        <HopePayModal
          reservation={payTarget.name}
          folio={payTarget.folio}
          guestName={payTarget.guest_name}
          guestPhone={payTarget.guest_phone}
          roomNumber={payTarget.room_number}
          roomTypeName={payTarget.room_type_name}
          checkIn={payTarget.check_in_date}
          checkOut={payTarget.check_out_date}
          total={payTarget.total}
          paid={payTarget.paid}
          remaining={payTarget.remaining}
          bankAccounts={shiftInfo?.bank_accounts || []}
          hasActiveShift={Boolean(shiftInfo?.active_shift)}
          onClose={() => setPayTarget(null)}
          onPaid={() => {
            flash("Pembayaran berhasil disimpan & disinkronkan ke Billing/Shift.")
            void load()
          }}
          onOpenNota={(folio, resId) => {
            setPayTarget(null)
            void openNota(folio, resId, payTarget.ota_prepaid)
          }}
        />
      )}
      {shiftOpen && (
        <HopeShiftModal
          activeShift={shiftInfo?.active_shift || null}
          onClose={() => setShiftOpen(false)}
          onChanged={(msg) => {
            flash(msg)
            void load()
          }}
        />
      )}
      {pinTask && (
        <SupervisorPinModal
          title={pinTask.title}
          description={pinTask.description}
          supervisors={shiftInfo?.supervisors || []}
          busy={pinBusy}
          error={pinErr}
          onClose={() => setPinTask(null)}
          onConfirm={async (supervisor, pin, reason) => {
            setPinBusy(true)
            setPinErr(null)
            try {
              await runSupervisorAction({
                action_type: pinTask.actionType,
                supervisor,
                pin,
                reason,
                target_doctype: pinTask.targetDoctype,
                target_name: pinTask.targetName,
              })
              const after = pinTask.onAfter
              setPinTask(null)
              flash("Override Supervisor disetujui & tercatat di Audit Log.")
              await load()
              after?.()
            } catch (e) {
              setPinErr(serverError(e))
            } finally {
              setPinBusy(false)
            }
          }}
        />
      )}
      {notaState && (
        <HopeNotaPrint
          nota={notaState.data}
          hideOtaRate={notaState.hideOta}
          onToggleHideOtaRate={(next) => {
            void openNota(notaState.folio, notaState.reservation, next)
          }}
          onClose={() => setNotaState(null)}
        />
      )}
    </div>
  )
}
