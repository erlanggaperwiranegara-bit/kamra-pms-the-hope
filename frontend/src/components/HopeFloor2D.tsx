/* Reusable 2D architectural blueprint SVG (LAS_20200115.pdf).
   Shared by `/kamra/denah-hope` AND the "3 Lampu Hijau" Check-In drawer
   (single-select for Walk-In/Reservation, multi-select for Rombongan). */

import type { FloorCode, FloorplanExtra, FloorplanSlot } from "../lib/hopeFloorplan"

export const FLOOR2D_STATUS_STYLE: Record<
  string,
  { fill: string; stroke: string; text: string; badge: string; label: string }
> = {
  Ready: {
    fill: "#d1fae5",
    stroke: "#059669",
    text: "#064e3b",
    badge: "bg-emerald-100 text-emerald-800 border-emerald-300",
    label: "Ready",
  },
  Occupied: {
    fill: "#ffe4e6",
    stroke: "#e11d48",
    text: "#881337",
    badge: "bg-rose-100 text-rose-800 border-rose-300",
    label: "Terisi",
  },
  Dirty: {
    fill: "#fef3c7",
    stroke: "#d97706",
    text: "#78350f",
    badge: "bg-amber-100 text-amber-800 border-amber-300",
    label: "Kotor (HK)",
  },
  "Pending FO": {
    fill: "#dbeafe",
    stroke: "#2563eb",
    text: "#1e3a8a",
    badge: "bg-blue-100 text-blue-800 border-blue-300",
    label: "Pending FO",
  },
  Maintenance: {
    fill: "#ffedd5",
    stroke: "#ea580c",
    text: "#7c2d12",
    badge: "bg-orange-100 text-orange-800 border-orange-300",
    label: "Maintenance",
  },
  "Non-Kamar": {
    fill: "#e2e8f0",
    stroke: "#64748b",
    text: "#334155",
    badge: "bg-slate-200 text-slate-700 border-slate-300",
    label: "Non-Kamar",
  },
}

const SVG_MAX_Y = 18.0
function sy(y: number) {
  return SVG_MAX_Y - y
}

export default function HopeFloor2D({
  floor,
  slots,
  extras,
  selectedId,
  selectedRoomNames,
  highlightedIds,
  pickOnlyReady = false,
  requiredRoomType,
  allowTypeChange = true,
  onSelect,
}: {
  floor: FloorCode
  slots: FloorplanSlot[]
  extras: FloorplanExtra[]
  selectedId?: string | null
  selectedRoomNames?: Set<string>
  highlightedIds: Set<string>
  pickOnlyReady?: boolean
  requiredRoomType?: string | null
  allowTypeChange?: boolean
  onSelect: (s: FloorplanSlot) => void
}) {
  const flSlots = slots.filter((s) => s.floor === floor)
  const flExtras = extras.filter((e) => e.floor === floor)
  const leftGrids = [
    [3, "1"],
    [9, "2"],
    [15, "3"],
    [21, "4"],
    [27, "5"],
  ] as const
  const rightGrids = [
    [31, "6"],
    [37, "7"],
    [43, "8"],
    [49, "9"],
    [55, "10"],
  ] as const

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-50/70 p-2">
      <svg viewBox="-4.2 -3.2 66.5 24.5" className="w-full min-w-[660px] select-none">
        <text x={13.5} y={-1.6} textAnchor="middle" fontSize={1.25} fontWeight={700} fill="#0f766e">
          GEDUNG BARAT (Grid 1–5)
        </text>
        <text x={44.5} y={-1.6} textAnchor="middle" fontSize={1.25} fontWeight={700} fill="#1d4ed8">
          GEDUNG TIMUR (Grid 6–10)
        </text>

        {[...leftGrids, ...rightGrids].map(([gx, lbl]) => (
          <g key={lbl}>
            <line
              x1={gx}
              y1={-0.6}
              x2={gx}
              y2={18.8}
              stroke="#cbd5e1"
              strokeWidth={0.1}
              strokeDasharray="0.4 0.35"
            />
            <text x={gx} y={20.2} textAnchor="middle" fontSize={1.05} fontWeight={600} fill="#64748b">
              {lbl}
            </text>
          </g>
        ))}

        {([
          ["D", 14.2],
          ["C", 8.2],
          ["B", 6.0],
          ["A", 0.0],
        ] as const).map(([lbl, gy]) => (
          <text key={lbl} x={-2.2} y={sy(gy) + 0.35} textAnchor="middle" fontSize={1.05} fontWeight={600} fill="#64748b">
            {lbl}
          </text>
        ))}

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
            ex.kind === "FACILITY" ? "#3b82f6" : ex.kind === "BRIDGE" ? "#d97706" : "#94a3b8"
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

        {flSlots.map((s) => {
          const w = s.x1 - s.x0
          const h = s.y1 - s.y0
          const x = s.x0 + 0.12
          const y = sy(s.y1) + 0.12
          const st = FLOOR2D_STATUS_STYLE[s.status] || FLOOR2D_STATUS_STYLE["Non-Kamar"]
          const isSel =
            s.slot_id === selectedId || (Boolean(s.room) && Boolean(selectedRoomNames?.has(s.room!)))
          const typeOk =
            !requiredRoomType || allowTypeChange || s.room_type === requiredRoomType
          const readyPickable = !s.is_non_room && Boolean(s.room) && s.status === "Ready" && typeOk
          const clickable = pickOnlyReady ? readyPickable : true
          const matched = highlightedIds.has(s.slot_id)
          const opacity = pickOnlyReady ? (isSel ? 1 : readyPickable ? 1 : 0.22) : matched ? 1 : 0.2
          const label = s.is_non_room ? "NK" : s.room_number || s.code
          const hasAc = !s.is_non_room && s.air_conditioning === "AC"

          return (
            <g
              key={s.slot_id}
              onClick={() => {
                if (clickable) onSelect(s)
              }}
              style={{ cursor: clickable ? "pointer" : "not-allowed", opacity }}
            >
              <rect
                x={x}
                y={y}
                width={w - 0.24}
                height={h - 0.24}
                rx={0.22}
                fill={isSel ? "#16a34a" : st.fill}
                stroke={isSel ? "#14532d" : st.stroke}
                strokeWidth={isSel ? 0.36 : 0.16}
                strokeDasharray={s.is_non_room ? "0.35 0.25" : undefined}
              />
              <text
                x={s.x0 + w / 2}
                y={sy(s.y0 + h / 2) - 0.25}
                textAnchor="middle"
                fontSize={w >= 5 ? 1.1 : 0.86}
                fontWeight={700}
                fill={isSel ? "#ffffff" : st.text}
              >
                {label}
              </text>
              <text
                x={s.x0 + w / 2}
                y={sy(s.y0 + h / 2) + 0.95}
                textAnchor="middle"
                fontSize={0.72}
                fontWeight={600}
                fill={isSel ? "#dcfce7" : st.text}
                opacity={0.9}
              >
                {s.is_non_room ? s.unit_type : s.room_type_code || s.unit_type}
              </text>
              {hasAc && !isSel && (
                <g>
                  <circle cx={x + w - 0.85} cy={y + 0.72} r={0.34} fill="#0284c7" />
                  <text
                    x={x + w - 0.85}
                    y={y + 0.92}
                    textAnchor="middle"
                    fontSize={0.42}
                    fontWeight={700}
                    fill="#ffffff"
                  >
                    AC
                  </text>
                </g>
              )}
              {isSel && (
                <text x={x + w - 0.7} y={y + 1.05} textAnchor="middle" fontSize={0.95} fontWeight={900} fill="#ffffff">
                  ✓
                </text>
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}
