/* The Hope Heritage — Interactive Floorplan (/kamra/denah-hope).
   Opsi B (confirmed by management):
   - Default: fast, printable 2D architectural blueprint per floor (LAS_20200115.pdf)
     with Gedung Barat (Grid 1–5) & Gedung Timur (Grid 6–10, shifted North).
   - Optional: lightweight 3D canvas view toggle (zero external 3D library).
   - Click any of the 85 slots to inspect live status or customize Room Type
     (Price List 2027), official room number, AC/Non-AC note, or mark Non-Kamar
     (7 non-room slots by default so active rooms = 78). */

import { useCallback, useEffect, useMemo, useState } from "react"
import { useNavigate, useOutletContext } from "react-router-dom"
import { Box, Check, ExternalLink, Layers, Printer, RefreshCw, Wind } from "lucide-react"

import type { ShellContext } from "../AppShell"
import HopeFloorplan3D from "../components/HopeFloorplan3D"
import { Button } from "../components/ui/button"
import { Card } from "../components/ui/card"
import {
  getHopeFloorplan,
  updateFloorplanSlot,
  type FloorCode,
  type FloorplanData,
  type FloorplanExtra,
  type FloorplanSlot,
} from "../lib/hopeFloorplan"
import { serverError } from "../lib/resource"

const IDR = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
})

const STATUS_STYLE: Record<string, { fill: string; stroke: string; text: string; badge: string; label: string }> = {
  Ready: { fill: "#d1fae5", stroke: "#059669", text: "#064e3b", badge: "bg-emerald-100 text-emerald-800 border-emerald-300", label: "Ready" },
  Occupied: { fill: "#ffe4e6", stroke: "#e11d48", text: "#881337", badge: "bg-rose-100 text-rose-800 border-rose-300", label: "Terisi" },
  Dirty: { fill: "#fef3c7", stroke: "#d97706", text: "#78350f", badge: "bg-amber-100 text-amber-800 border-amber-300", label: "Kotor (HK)" },
  "Pending FO": { fill: "#dbeafe", stroke: "#2563eb", text: "#1e3a8a", badge: "bg-blue-100 text-blue-800 border-blue-300", label: "Pending FO" },
  Maintenance: { fill: "#ffedd5", stroke: "#ea580c", text: "#7c2d12", badge: "bg-orange-100 text-orange-800 border-orange-300", label: "Maintenance" },
  "Non-Kamar": { fill: "#e2e8f0", stroke: "#64748b", text: "#334155", badge: "bg-slate-200 text-slate-700 border-slate-300", label: "Non-Kamar" },
}

const FLOOR_TITLES: Record<FloorCode, string> = {
  L3: "Lantai 3 (L3) — 26 unit (termasuk 8 Suite Tipe C)",
  L2: "Lantai 2 (L2) — 34 unit + Jembatan Penghubung",
  L1: "Lantai 1 (L1) — 22 unit + Gym / Facility",
  B1: "Basement / Bawah (B1) — 3 unit + Area Servis",
}

type FilterKey = "ALL" | "ACTIVE" | "NON_ROOM" | "AC" | "NON_AC" | "Ready" | "Occupied" | "Dirty" | "Pending FO" | "Maintenance"

// Flip Y so North (Grid C–D) renders at top of SVG, South (Grid A–B) at bottom
const SVG_MAX_Y = 18.0
function sy(y: number) {
  return SVG_MAX_Y - y
}

function Floor2DSvg({
  floor,
  slots,
  extras,
  selectedId,
  highlightedIds,
  onSelect,
}: {
  floor: FloorCode
  slots: FloorplanSlot[]
  extras: FloorplanExtra[]
  selectedId: string | null
  highlightedIds: Set<string>
  onSelect: (s: FloorplanSlot) => void
}) {
  const flSlots = slots.filter((s) => s.floor === floor)
  const flExtras = extras.filter((e) => e.floor === floor)
  const leftGrids = [[3, "1"], [9, "2"], [15, "3"], [21, "4"], [27, "5"]] as const
  const rightGrids = [[31, "6"], [37, "7"], [43, "8"], [49, "9"], [55, "10"]] as const

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-50/70 p-2">
      <svg viewBox="-4.2 -3.2 66.5 24.5" className="w-full min-w-[680px] select-none">
        {/* Wing headers */}
        <text x={13.5} y={-1.6} textAnchor="middle" fontSize={1.25} fontWeight={700} fill="#0f766e">
          GEDUNG BARAT (Grid 1–5)
        </text>
        <text x={44.5} y={-1.6} textAnchor="middle" fontSize={1.25} fontWeight={700} fill="#1d4ed8">
          GEDUNG TIMUR (Grid 6–10)
        </text>

        {/* Grid vertical dashed lines */}
        {[...leftGrids, ...rightGrids].map(([gx, lbl]) => (
          <g key={lbl}>
            <line x1={gx} y1={-0.6} x2={gx} y2={18.8} stroke="#cbd5e1" strokeWidth={0.1} strokeDasharray="0.4 0.35" />
            <text x={gx} y={20.2} textAnchor="middle" fontSize={1.05} fontWeight={600} fill="#64748b">
              {lbl}
            </text>
          </g>
        ))}

        {/* Grid horizontal labels A-D (left reference) */}
        {([["D", 14.2], ["C", 8.2], ["B", 6.0], ["A", 0.0]] as const).map(([lbl, gy]) => (
          <text key={lbl} x={-2.2} y={sy(gy) + 0.35} textAnchor="middle" fontSize={1.05} fontWeight={600} fill="#64748b">
            {lbl}
          </text>
        ))}

        {/* Building footprints & corridors */}
        <rect x={0} y={sy(14.2)} width={27} height={14.2} rx={0.25} fill="#ffffff" stroke="#94a3b8" strokeWidth={0.18} />
        <rect x={0} y={sy(8.2)} width={27} height={2.2} fill="#f1f5f9" />
        <text x={13.5} y={sy(7.1) + 0.32} textAnchor="middle" fontSize={0.85} fill="#94a3b8">
          Koridor Barat
        </text>

        <rect x={31} y={sy(17.4)} width={27} height={14.2} rx={0.25} fill="#ffffff" stroke="#94a3b8" strokeWidth={0.18} />
        <rect x={31} y={sy(11.4)} width={27} height={2.2} fill="#f1f5f9" />
        <text x={44.5} y={sy(10.3) + 0.32} textAnchor="middle" fontSize={0.85} fill="#94a3b8">
          Koridor Timur
        </text>

        {/* Extras: Gym/Facility, Stairs, Bridge, B1 Shell */}
        {flExtras.map((ex) => {
          const w = ex.x1 - ex.x0
          const h = ex.y1 - ex.y0
          const fill =
            ex.kind === "FACILITY"
              ? "#dbeafe"
              : ex.kind === "BRIDGE"
                ? "#fef3c7"
                : ex.kind === "STAIR"
                  ? "#e2e8f0"
                  : "#f1f5f9"
          const stroke =
            ex.kind === "FACILITY"
              ? "#3b82f6"
              : ex.kind === "BRIDGE"
                ? "#d97706"
                : "#94a3b8"
          return (
            <g key={ex.id}>
              <rect
                x={ex.x0 + 0.1}
                y={sy(ex.y1) + 0.1}
                width={w - 0.2}
                height={h - 0.2}
                rx={0.2}
                fill={fill}
                stroke={stroke}
                strokeWidth={0.14}
                strokeDasharray={ex.kind === "SHELL" ? "0.4 0.3" : undefined}
              />
              {ex.kind === "STAIR" &&
                [1, 2, 3, 4, 5].map((k) => (
                  <line
                    key={k}
                    x1={ex.x0 + 0.25}
                    x2={ex.x1 - 0.25}
                    y1={sy(ex.y0 + (h * k) / 6)}
                    y2={sy(ex.y0 + (h * k) / 6)}
                    stroke="#94a3b8"
                    strokeWidth={0.1}
                  />
                ))}
              <text
                x={ex.x0 + w / 2}
                y={sy(ex.y0 + h / 2) + 0.3}
                textAnchor="middle"
                fontSize={ex.kind === "STAIR" ? 0.78 : ex.kind === "BRIDGE" ? 0.75 : 0.95}
                fontWeight={700}
                fill="#334155"
              >
                {ex.kind === "STAIR" ? "TANGGA" : ex.kind === "BRIDGE" ? "JEMBATAN L2" : ex.label}
              </text>
            </g>
          )
        })}

        {/* Unit Slots (85 total across 4 floors) */}
        {flSlots.map((s) => {
          const w = s.x1 - s.x0
          const h = s.y1 - s.y0
          const x = s.x0 + 0.12
          const y = sy(s.y1) + 0.12
          const st = STATUS_STYLE[s.status] || STATUS_STYLE["Non-Kamar"]
          const isSel = s.slot_id === selectedId
          const matched = highlightedIds.has(s.slot_id)
          const label = s.is_non_room ? "NK" : (s.room_number || s.code)
          const hasAc = !s.is_non_room && s.air_conditioning === "AC"
          return (
            <g
              key={s.slot_id}
              onClick={() => onSelect(s)}
              style={{ cursor: "pointer", opacity: matched ? 1 : 0.2 }}
            >
              <rect
                x={x}
                y={y}
                width={w - 0.24}
                height={h - 0.24}
                rx={0.22}
                fill={isSel ? "#fde047" : st.fill}
                stroke={isSel ? "#dc2626" : st.stroke}
                strokeWidth={isSel ? 0.32 : 0.16}
                strokeDasharray={s.is_non_room ? "0.35 0.25" : undefined}
              />
              <text
                x={s.x0 + w / 2}
                y={sy(s.y0 + h / 2) - 0.25}
                textAnchor="middle"
                fontSize={w >= 5 ? 1.1 : 0.86}
                fontWeight={700}
                fill={isSel ? "#0f172a" : st.text}
              >
                {label}
              </text>
              <text
                x={s.x0 + w / 2}
                y={sy(s.y0 + h / 2) + 0.95}
                textAnchor="middle"
                fontSize={0.72}
                fontWeight={600}
                fill={isSel ? "#0f172a" : st.text}
                opacity={0.85}
              >
                {s.is_non_room ? s.unit_type : (s.room_type_code || s.unit_type)}
              </text>
              {hasAc && (
                <g>
                  <circle cx={x + w - 0.85} cy={y + 0.72} r={0.34} fill="#0284c7" />
                  <text x={x + w - 0.85} y={y + 0.92} textAnchor="middle" fontSize={0.42} fontWeight={700} fill="#ffffff">
                    AC
                  </text>
                </g>
              )}
              {s.ac_custom && (
                <circle cx={x + 0.65} cy={y + 0.72} r={0.26} fill="#7c3aed" />
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export default function HopeFloorplan() {
  const navigate = useNavigate()
  const { refreshKey } = useOutletContext<ShellContext>()
  const [data, setData] = useState<FloorplanData | null>(null)
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState("")
  const [activeFloor, setActiveFloor] = useState<FloorCode | "ALL">("L2")
  const [viewMode, setViewMode] = useState<"2d" | "3d">("2d")
  const [filter, setFilter] = useState<FilterKey>("ALL")
  const [selectedId, setSelectedId] = useState<string | null>(null)

  // Editor form state
  const [edNonRoom, setEdNonRoom] = useState(false)
  const [edNonRoomLabel, setEdNonRoomLabel] = useState("")
  const [edRoomType, setEdRoomType] = useState("")
  const [edRoomNumber, setEdRoomNumber] = useState("")
  const [edAcCustom, setEdAcCustom] = useState("")
  const [edView, setEdView] = useState("Garden")
  const [edNote, setEdNote] = useState("")
  const [edAssignRoom, setEdAssignRoom] = useState("")

  const load = useCallback(() => {
    setError("")
    getHopeFloorplan()
      .then(setData)
      .catch((e) => setError(serverError(e)))
  }, [])

  useEffect(() => {
    load()
  }, [load, refreshKey])

  const selectedSlot = useMemo(
    () => data?.slots.find((s) => s.slot_id === selectedId) || null,
    [data, selectedId],
  )

  useEffect(() => {
    if (!selectedSlot) return
    setEdNonRoom(selectedSlot.is_non_room)
    setEdNonRoomLabel(selectedSlot.non_room_label || "")
    setEdRoomType(selectedSlot.room_type || "")
    setEdRoomNumber(selectedSlot.room_number || "")
    setEdAcCustom(selectedSlot.ac_custom || "")
    setEdView(selectedSlot.room_view || "Garden")
    setEdNote(selectedSlot.note || "")
    setEdAssignRoom("")
    setNotice("")
  }, [selectedSlot])

  const highlightedIds = useMemo(() => {
    const set = new Set<string>()
    if (!data) return set
    for (const s of data.slots) {
      let ok = true
      if (filter === "ACTIVE") ok = !s.is_non_room
      else if (filter === "NON_ROOM") ok = s.is_non_room
      else if (filter === "AC") ok = !s.is_non_room && s.air_conditioning === "AC"
      else if (filter === "NON_AC") ok = !s.is_non_room && s.air_conditioning !== "AC"
      else if (filter !== "ALL") ok = s.status === filter
      if (ok) set.add(s.slot_id)
    }
    return set
  }, [data, filter])

  const handleSave = async () => {
    if (!selectedSlot) return
    setSaving(true)
    setError("")
    setNotice("")
    try {
      await updateFloorplanSlot({
        slot_id: selectedSlot.slot_id,
        is_non_room: edNonRoom ? 1 : 0,
        non_room_label: edNonRoom ? edNonRoomLabel : undefined,
        room_type: !edNonRoom ? edRoomType : undefined,
        room_number: !edNonRoom ? edRoomNumber : undefined,
        ac_custom: edAcCustom,
        note: edNote,
        room_view: !edNonRoom ? edView : undefined,
        assign_room: !edNonRoom && edAssignRoom ? edAssignRoom : undefined,
      })
      setNotice("Perubahan slot berhasil disimpan.")
      await getHopeFloorplan().then(setData)
    } catch (e) {
      setError(serverError(e))
    } finally {
      setSaving(false)
    }
  }

  if (error && !data) return <div className="p-6 text-sm text-rose-700">{error}</div>
  if (!data) return <div className="p-6 text-sm text-slate-500">Memuat denah kamar…</div>

  const floorsToRender: FloorCode[] = activeFloor === "ALL" ? ["L3", "L2", "L1", "B1"] : [activeFloor]

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-teal-200 bg-gradient-to-r from-teal-50/80 via-white to-blue-50/80 p-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Denah Gedung Kamar — The Hope Heritage
          </h1>
          <p className="text-xs text-slate-600">
            Gedung Barat (Kiri, Grid 1–5) · Jembatan L2 · Gedung Timur (Kanan, Grid 6–10) · Sesuai denah LAS_20200115.pdf.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setViewMode("2d")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
                viewMode === "2d" ? "bg-teal-700 text-white" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              Denah 2D
            </button>
            <button
              type="button"
              onClick={() => setViewMode("3d")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
                viewMode === "3d" ? "bg-teal-700 text-white" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Box className="h-3.5 w-3.5" />
              Lihat 3D
            </button>
          </div>
          <Button type="button" variant="outline" className="h-8 gap-1.5 text-xs" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" />
            Segarkan
          </Button>
          <Button type="button" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" />
            Cetak A4
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Card className="p-2.5 text-center">
          <div className="text-[11px] text-slate-500">Slot Denah PDF</div>
          <div className="text-lg font-bold tabular-nums">{data.counts.total_slots}</div>
        </Card>
        <Card className="border-emerald-200 bg-emerald-50/50 p-2.5 text-center">
          <div className="text-[11px] text-emerald-700">Kamar Aktif</div>
          <div className="text-lg font-bold text-emerald-900 tabular-nums">{data.counts.active_rooms}</div>
        </Card>
        <Card className="border-slate-300 bg-slate-50 p-2.5 text-center">
          <div className="text-[11px] text-slate-600">Non-Kamar</div>
          <div className="text-lg font-bold text-slate-800 tabular-nums">{data.counts.non_room}</div>
        </Card>
        <Card className="border-sky-200 bg-sky-50/60 p-2.5 text-center">
          <div className="text-[11px] text-sky-700">Ber-AC</div>
          <div className="text-lg font-bold text-sky-900 tabular-nums">{data.counts.ac}</div>
        </Card>
        <Card className="border-amber-200 bg-amber-50/50 p-2.5 text-center">
          <div className="text-[11px] text-amber-800">Non-AC</div>
          <div className="text-lg font-bold text-amber-900 tabular-nums">{data.counts.non_ac}</div>
        </Card>
        <Card className="border-emerald-200 p-2.5 text-center">
          <div className="text-[11px] text-emerald-700">Ready / Terisi</div>
          <div className="text-lg font-bold tabular-nums">
            {data.counts.ready} / {data.counts.occupied}
          </div>
        </Card>
      </div>

      {/* Main Content */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Map Card */}
        <Card className="space-y-3 p-3 lg:col-span-8">
          {/* Floor Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap">
              {([
                ["L3", "L3 (26)"],
                ["L2", "L2 (34)"],
                ["L1", "L1 (22)"],
                ["B1", "B1 (3)"],
                ["ALL", "Semua Lantai"],
              ] as const).map(([fl, lbl]) => (
                <button
                  key={fl}
                  type="button"
                  onClick={() => setActiveFloor(fl)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    activeFloor === fl
                      ? "border-teal-700 bg-teal-700 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <div className="text-[11px] text-slate-500">
              Klik kotak kamar untuk detail &amp; kustomisasi AC / nomor / tipe
            </div>
          </div>

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] print:hidden">
            {([
              ["ALL", `Semua (${data.counts.total_slots})`],
              ["ACTIVE", `Kamar (${data.counts.active_rooms})`],
              ["NON_ROOM", `Non-Kamar (${data.counts.non_room})`],
              ["AC", `AC (${data.counts.ac})`],
              ["NON_AC", `Non-AC (${data.counts.non_ac})`],
              ["Ready", `Ready (${data.counts.ready})`],
              ["Occupied", `Terisi (${data.counts.occupied})`],
              ["Dirty", `Kotor (${data.counts.dirty})`],
              ["Pending FO", `Pending FO (${data.counts.pending_fo})`],
              ["Maintenance", `Maint. (${data.counts.maintenance})`],
            ] as [FilterKey, string][]).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={`rounded-full border px-2 py-0.5 font-medium ${
                  filter === k
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {/* Canvas / SVG */}
          {viewMode === "3d" ? (
            <HopeFloorplan3D
              slots={data.slots}
              extras={data.extras}
              activeFloor={activeFloor}
              selectedSlotId={selectedId}
              highlightedIds={highlightedIds}
              onSelectSlot={(s) => setSelectedId(s.slot_id)}
            />
          ) : (
            <div className="space-y-4">
              {floorsToRender.map((fl) => (
                <div key={fl} className="space-y-1">
                  <div className="text-xs font-bold text-slate-700">{FLOOR_TITLES[fl]}</div>
                  <Floor2DSvg
                    floor={fl}
                    slots={data.slots}
                    extras={data.extras}
                    selectedId={selectedId}
                    highlightedIds={highlightedIds}
                    onSelect={(s) => setSelectedId(s.slot_id)}
                  />
                </div>
              ))}
            </div>
          )}

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-3 border-t pt-2 text-[11px] text-slate-600">
            {Object.entries(STATUS_STYLE).map(([k, v]) => (
              <span key={k} className="inline-flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded border" style={{ background: v.fill, borderColor: v.stroke }} />
                {v.label}
              </span>
            ))}
            <span className="inline-flex items-center gap-1">
              <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-sky-600 text-[8px] font-bold text-white">AC</span>
              Kamar AC
            </span>
          </div>
        </Card>

        {/* Right: Slot Inspector & Custom Editor */}
        <Card className="space-y-3 p-4 lg:col-span-4">
          <div className="flex items-center justify-between gap-2 border-b pb-2">
            <h2 className="text-sm font-bold">Detail &amp; Kustomisasi Unit</h2>
            {selectedSlot && (
              <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[selectedSlot.status]?.badge || ""}`}>
                {STATUS_STYLE[selectedSlot.status]?.label || selectedSlot.status}
              </span>
            )}
          </div>

          {!selectedSlot ? (
            <div className="space-y-2 text-xs text-slate-500">
              <p>Klik salah satu kotak kamar di denah untuk:</p>
              <ul className="list-disc space-y-1 pl-4">
                <li>Melihat nomor kamar, status live, ukuran (3×6 / 6×6 m), dan tarif 2027.</li>
                <li>Mengubah <strong>Tipe Kamar</strong> (Standar Non-AC, Superior Non-AC, Deluxe AC, Family Suite AC).</li>
                <li>Menulis <strong>status / catatan AC kustom</strong> sesuai kondisi asli di lapangan.</li>
                <li>Mengganti <strong>nomor kamar resmi</strong>.</li>
                <li>Menandai slot sebagai <strong>Non-Kamar</strong> (kantor, gudang, atau kamar staf).</li>
              </ul>
              {data.unassigned_rooms.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-900">
                  Ada {data.unassigned_rooms.length} kamar aktif belum terpasang ke slot denah:{" "}
                  {data.unassigned_rooms.map((r) => r.room_number).join(", ")}.
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded border p-2">
                  <div className="text-[11px] text-slate-500">Gedung / Lantai</div>
                  <div className="font-semibold">
                    {selectedSlot.building} · {selectedSlot.floor}
                  </div>
                </div>
                <div className="rounded border p-2">
                  <div className="text-[11px] text-slate-500">Posisi Grid / Ukuran</div>
                  <div className="font-semibold">
                    {selectedSlot.grid_label} · {selectedSlot.size_label}
                  </div>
                </div>
              </div>

              {!selectedSlot.is_non_room && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5">
                  <div className="font-semibold text-emerald-950">
                    {selectedSlot.room_type_name || "Belum ada tipe"} ({selectedSlot.air_conditioning || "-"})
                  </div>
                  <div className="mt-0.5 text-[11px] text-emerald-800">
                    Weekday {IDR.format(selectedSlot.weekday_price)} · Weekend {IDR.format(selectedSlot.weekend_price)} (sebelum PB1 10%)
                  </div>
                </div>
              )}

              {error && <div className="rounded border border-rose-300 bg-rose-50 p-2 text-rose-700">{error}</div>}
              {notice && (
                <div className="inline-flex w-full items-center gap-1.5 rounded border border-emerald-300 bg-emerald-50 p-2 text-emerald-800">
                  <Check className="h-3.5 w-3.5" />
                  {notice}
                </div>
              )}

              <fieldset disabled={!data.can_edit || saving} className="space-y-2.5 disabled:opacity-70">
                <label className="flex items-center gap-2 rounded border bg-slate-50 p-2 font-medium">
                  <input
                    type="checkbox"
                    checked={edNonRoom}
                    onChange={(e) => setEdNonRoom(e.target.checked)}
                    className="accent-teal-700"
                  />
                  <span>Tandai sebagai Non-Kamar (Kantor / Gudang / Staf)</span>
                </label>

                {edNonRoom ? (
                  <div>
                    <label className="mb-1 block font-medium text-slate-700">Keterangan Ruang Non-Kamar</label>
                    <input
                      type="text"
                      value={edNonRoomLabel}
                      onChange={(e) => setEdNonRoomLabel(e.target.value)}
                      placeholder="Contoh: Kantor FO, Gudang Linen, Kamar Staf"
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                ) : (
                  <>
                    {!selectedSlot.room && data.unassigned_rooms.length > 0 && (
                      <div>
                        <label className="mb-1 block font-medium text-slate-700">Pilih Kamar Belum Terpasang</label>
                        <select
                          value={edAssignRoom}
                          onChange={(e) => setEdAssignRoom(e.target.value)}
                          className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                        >
                          <option value="">Otomatis</option>
                          {data.unassigned_rooms.map((r) => (
                            <option key={r.name} value={r.name}>
                              {r.room_number}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div>
                      <label className="mb-1 block font-medium text-slate-700">
                        Nomor Kamar Resmi
                        {selectedSlot.is_sample_room_number === 1 && (
                          <span className="ml-1 text-[10px] font-normal text-amber-700">(contoh)</span>
                        )}
                      </label>
                      <input
                        type="text"
                        value={edRoomNumber}
                        onChange={(e) => setEdRoomNumber(e.target.value)}
                        placeholder="Misal: 201 atau B-201"
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-slate-700">Tipe Kamar (Price List 2027)</label>
                      <select
                        value={edRoomType}
                        onChange={(e) => setEdRoomType(e.target.value)}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                      >
                        {data.room_types.map((rt) => (
                          <option key={rt.name} value={rt.name}>
                            {rt.room_type_name} ({rt.air_conditioning || "Non AC"}) — {IDR.format(rt.weekday_price)}/{IDR.format(rt.weekend_price)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-slate-700">View</label>
                      <select
                        value={edView}
                        onChange={(e) => setEdView(e.target.value)}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                      >
                        <option value="Garden">Garden / Alam</option>
                        <option value="Pool">Pool</option>
                      </select>
                    </div>
                  </>
                )}

                <div>
                  <label className="mb-1 flex items-center gap-1 font-medium text-slate-700">
                    <Wind className="h-3.5 w-3.5 text-sky-600" />
                    Status / Catatan AC Kustom (Opsional)
                  </label>
                  <div className="mb-1 flex gap-1">
                    {([
                      ["", "Ikut Tipe"],
                      ["AC", "AC"],
                      ["Non AC", "Non AC"],
                    ] as const).map(([v, lbl]) => (
                      <button
                        key={lbl}
                        type="button"
                        onClick={() => setEdAcCustom(v)}
                        className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                          edAcCustom === v
                            ? "border-sky-600 bg-sky-600 text-white"
                            : "border-slate-300 bg-white text-slate-600"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={edAcCustom}
                    onChange={(e) => setEdAcCustom(e.target.value)}
                    placeholder="Contoh: AC Split 1 PK — baru dipasang"
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-medium text-slate-700">Catatan Operasional</label>
                  <textarea
                    rows={2}
                    value={edNote}
                    onChange={(e) => setEdNote(e.target.value)}
                    placeholder="Catatan tambahan (opsional)"
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>

                {data.can_edit ? (
                  <Button
                    type="button"
                    className="h-8 w-full text-xs"
                    disabled={saving}
                    onClick={handleSave}
                  >
                    {saving ? "Menyimpan…" : "Simpan Perubahan Slot"}
                  </Button>
                ) : (
                  <div className="text-[11px] text-slate-500">
                    Mode lihat saja — hanya FO, Admin, atau Owner yang dapat mengubah pemetaan kamar.
                  </div>
                )}
              </fieldset>

              {!selectedSlot.is_non_room && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-8 w-full gap-1.5 text-xs"
                  onClick={() => navigate("/fo-hope", { state: { app: "front-desk" } })}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Buka FO The Hope
                </Button>
              )}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
