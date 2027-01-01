/* Optional lightweight 3D canvas viewer for The Hope Heritage floorplan.
   Zero external 3D library dependency — uses live FloorplanSlot status colors
   and supports orbit drag, wheel zoom, floor explode slider, and click-to-edit. */

import { useEffect, useRef, useState } from "react"

import type { FloorCode, FloorplanExtra, FloorplanSlot } from "../lib/hopeFloorplan"

interface Props {
  slots: FloorplanSlot[]
  extras: FloorplanExtra[]
  activeFloor: FloorCode | "ALL"
  selectedSlotId: string | null
  highlightedIds: Set<string>
  onSelectSlot: (slot: FloorplanSlot) => void
}

const STATUS_3D: Record<string, { top: string; front: string; side: string; stroke: string; text: string }> = {
  Ready: { top: "#34d399", front: "#10b981", side: "#059669", stroke: "#065f46", text: "#052e16" },
  Occupied: { top: "#fb7185", front: "#e11d48", side: "#be123c", stroke: "#881337", text: "#ffffff" },
  Dirty: { top: "#fbbf24", front: "#d97706", side: "#b45309", stroke: "#78350f", text: "#451a03" },
  "Pending FO": { top: "#60a5fa", front: "#2563eb", side: "#1d4ed8", stroke: "#1e3a8a", text: "#ffffff" },
  Maintenance: { top: "#fb923c", front: "#ea580c", side: "#c2410c", stroke: "#7c2d12", text: "#ffffff" },
  "Non-Kamar": { top: "#cbd5e1", front: "#94a3b8", side: "#64748b", stroke: "#475569", text: "#0f172a" },
}

const EXTRA_3D: Record<string, { top: string; front: string; side: string; stroke: string; text: string }> = {
  FACILITY: { top: "#93c5fd", front: "#3b82f6", side: "#2563eb", stroke: "#1d4ed8", text: "#0f172a" },
  STAIR: { top: "#94a3b8", front: "#64748b", side: "#475569", stroke: "#334155", text: "#0f172a" },
  BRIDGE: { top: "#fde68a", front: "#d4b45e", side: "#b8963c", stroke: "#8c6d1f", text: "#422006" },
  SHELL: { top: "#e2e8f0", front: "#94a3b8", side: "#64748b", stroke: "#475569", text: "#334155" },
}

const FLOOR_LIST: { id: FloorCode; level: number; label: string }[] = [
  { id: "B1", level: 0, label: "B1 (3)" },
  { id: "L1", level: 1, label: "L1 (22)" },
  { id: "L2", level: 2, label: "L2 (34)" },
  { id: "L3", level: 3, label: "L3 (26)" },
]

interface Pt { x: number; y: number; d: number; scale: number }

function pointInPoly(x: number, y: number, poly: Pt[]) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y
    const xj = poly[j].x, yj = poly[j].y
    const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-6) + xi)
    if (intersect) inside = !inside
  }
  return inside
}

export default function HopeFloorplan3D({
  slots,
  extras,
  activeFloor,
  selectedSlotId,
  highlightedIds,
  onSelectSlot,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const hitPolysRef = useRef<{ slot: FloorplanSlot; poly: Pt[] }[]>([])
  const camRef = useRef({ yaw: -0.58, pitch: 0.56, zoom: 1.0 })
  const dragRef = useRef({ active: false, moved: false, lastX: 0, lastY: 0 })
  const [explode, setExplode] = useState(50)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const onResize = () => setTick((n) => n + 1)
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const rect = canvas.parentElement?.getBoundingClientRect()
    const w = Math.max(200, Math.floor(rect?.width || 720))
    const h = Math.max(300, Math.floor(rect?.height || 460))
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = w * dpr
    canvas.height = h * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    ctx.fillStyle = "#f8fafc"
    ctx.fillRect(0, 0, w, h)

    const { yaw, pitch, zoom } = camRef.current
    const cosY = Math.cos(yaw), sinY = Math.sin(yaw)
    const cosP = Math.cos(pitch), sinP = Math.sin(pitch)
    const baseH = 3.5
    const gap = activeFloor === "ALL" ? (explode / 100) * 9.5 : 0
    const floorZ = (fl: FloorCode) => {
      const f = FLOOR_LIST.find((x) => x.id === fl)
      return (f ? f.level : 0) * (baseH + gap)
    }
    const midZ = activeFloor === "ALL" ? 1.5 * (baseH + gap) + 1.4 : floorZ(activeFloor) + 1.4

    const project = (x: number, y: number, z: number): Pt => {
      const cx = x - 29
      const cy = y - 8.7
      const cz = z - midZ
      const rx = cx * cosY - cy * sinY
      const ry = cx * sinY + cy * cosY
      const camUp = cz * cosP + ry * sinP
      const depth = -ry * cosP + cz * sinP
      const baseScale = Math.min(w / 72, h / 46) * zoom
      const persp = 1 / Math.max(0.45, 1 - depth * 0.0038)
      return {
        x: w * 0.5 + rx * baseScale * persp,
        y: h * 0.54 - camUp * baseScale * persp,
        d: depth,
        scale: baseScale * persp,
      }
    }

    const drawPoly = (pts: Pt[], fill: string, stroke: string, lw = 0.9) => {
      ctx.beginPath()
      ctx.moveTo(pts[0].x, pts[0].y)
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
      ctx.closePath()
      ctx.fillStyle = fill
      ctx.fill()
      ctx.strokeStyle = stroke
      ctx.lineWidth = lw
      ctx.stroke()
    }

    type DrawItem = { d: number; draw: () => void; slot?: FloorplanSlot; poly?: Pt[] }
    const items: DrawItem[] = []
    const visibleFloors = activeFloor === "ALL" ? FLOOR_LIST : FLOOR_LIST.filter((f) => f.id === activeFloor)

    const pushBox = (
      x0: number, y0: number, x1: number, y1: number, z0: number, z1: number,
      col: { top: string; front: string; side: string; stroke: string; text: string },
      alpha: number, strokeOverride: string | null, lw: number,
      bias: number, label: string, slot?: FloorplanSlot,
    ) => {
      const faces = [
        { pts: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], fill: col.front, top: false },
        { pts: [[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]], fill: col.front, top: false },
        { pts: [[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], fill: col.side, top: false },
        { pts: [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], fill: col.side, top: false },
        { pts: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], fill: col.top, top: true },
      ]
      faces.forEach((f) => {
        const ps = f.pts.map((p) => project(p[0], p[1], p[2]))
        const avgD = ps.reduce((s, p) => s + p.d, 0) / 4 + bias
        items.push({
          d: avgD,
          slot: slot && alpha > 0.25 ? slot : undefined,
          poly: slot && alpha > 0.25 ? ps : undefined,
          draw: () => {
            ctx.save()
            ctx.globalAlpha = alpha
            drawPoly(ps, f.fill, strokeOverride || col.stroke, lw)
            if (f.top && label && alpha > 0.4) {
              const approxW = Math.hypot(ps[1].x - ps[0].x, ps[1].y - ps[0].y)
              if (approxW >= 20) {
                const c = project((x0 + x1) / 2, (y0 + y1) / 2, z1 + 0.03)
                ctx.fillStyle = col.text
                ctx.font = "700 10px system-ui, sans-serif"
                ctx.textAlign = "center"
                ctx.textBaseline = "middle"
                ctx.fillText(label, c.x, c.y)
              }
            }
            ctx.restore()
          },
        })
      })
    }

    // Floor slabs
    const slabCol = { top: "#e2e8f0", front: "#cbd5e1", side: "#cbd5e1", stroke: "#94a3b8", text: "#0f172a" }
    visibleFloors.forEach((fl) => {
      const z = floorZ(fl.id)
      pushBox(-0.4, -0.4, 27.4, 14.6, z - 0.35, z, slabCol, 1, null, 0.7, -2.5, "")
      pushBox(30.6, 2.8, 58.4, 17.8, z - 0.35, z, slabCol, 1, null, 0.7, -2.5, "")
    })

    // Extras (gym, stairs, bridge, shells)
    extras.forEach((ex) => {
      if (activeFloor !== "ALL" && ex.floor !== activeFloor) return
      const z = floorZ(ex.floor) + 0.02
      const hBox = ex.kind === "BRIDGE" ? 0.35 : 2.5
      const c = EXTRA_3D[ex.kind] || EXTRA_3D.SHELL
      pushBox(ex.x0 + 0.1, ex.y0 + 0.1, ex.x1 - 0.1, ex.y1 - 0.1, z, z + hBox, c, 0.9, null, 0.8, 0, ex.kind === "STAIR" ? "TG" : ex.kind === "FACILITY" ? "GYM" : "")
    })

    // Room slots colored by live status
    slots.forEach((s) => {
      if (activeFloor !== "ALL" && s.floor !== activeFloor) return
      const z = floorZ(s.floor) + 0.02
      const col = STATUS_3D[s.status] || STATUS_3D["Non-Kamar"]
      const selected = s.slot_id === selectedSlotId
      const matched = highlightedIds.has(s.slot_id)
      const label = s.is_non_room ? "NK" : (s.room_number || s.code)
      pushBox(
        s.x0 + 0.12, s.y0 + 0.12, s.x1 - 0.12, s.y1 - 0.12, z, z + 2.85,
        selected ? { ...col, top: "#fde047", text: "#0f172a" } : col,
        matched ? 1.0 : 0.18,
        selected ? "#dc2626" : null,
        selected ? 2.1 : 0.9,
        selected ? 0.1 : 0,
        activeFloor !== "ALL" ? label : (s.is_non_room ? "NK" : s.unit_type),
        s,
      )
    })

    // Floor label tags
    visibleFloors.forEach((fl) => {
      const p = project(-4.2, 7.1, floorZ(fl.id) + 1.5)
      items.push({
        d: 9999,
        draw: () => {
          ctx.save()
          ctx.font = "700 11px system-ui, sans-serif"
          const tw = ctx.measureText(fl.label).width + 12
          ctx.fillStyle = "rgba(255,255,255,0.92)"
          ctx.strokeStyle = "#cbd5e1"
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.roundRect(p.x - tw / 2, p.y - 10, tw, 20, 6)
          ctx.fill()
          ctx.stroke()
          ctx.fillStyle = "#0f172a"
          ctx.textAlign = "center"
          ctx.textBaseline = "middle"
          ctx.fillText(fl.label, p.x, p.y)
          ctx.restore()
        },
      })
    })

    items.sort((a, b) => a.d - b.d)
    const hits: { slot: FloorplanSlot; poly: Pt[] }[] = []
    items.forEach((it) => {
      it.draw()
      if (it.slot && it.poly) hits.push({ slot: it.slot, poly: it.poly })
    })
    hitPolysRef.current = hits.reverse()
  }, [slots, extras, activeFloor, selectedSlotId, highlightedIds, explode, tick])

  const pick = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    const x = clientX - rect.left
    const y = clientY - rect.top
    for (const h of hitPolysRef.current) {
      if (pointInPoly(x, y, h.poly)) return h.slot
    }
    return null
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>Geser untuk memutar 360° · Scroll untuk zoom · Klik kamar untuk edit tipe / AC / nomor.</span>
        <div className="flex items-center gap-3">
          {activeFloor === "ALL" && (
            <label className="flex items-center gap-2">
              <span>Jarak lantai</span>
              <input
                type="range"
                min={0}
                max={100}
                value={explode}
                onChange={(e) => setExplode(Number(e.target.value))}
                className="w-24 accent-emerald-700"
              />
            </label>
          )}
          <button
            type="button"
            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium hover:bg-slate-50"
            onClick={() => {
              camRef.current = { yaw: -0.58, pitch: 0.56, zoom: 1.0 }
              setTick((n) => n + 1)
            }}
          >
            Reset Kamera
          </button>
        </div>
      </div>
      <div className="relative h-[460px] w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
        <canvas
          ref={canvasRef}
          className="block h-full w-full cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => {
            dragRef.current = { active: true, moved: false, lastX: e.clientX, lastY: e.clientY }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (!dragRef.current.active) return
            const dx = e.clientX - dragRef.current.lastX
            const dy = e.clientY - dragRef.current.lastY
            if (Math.abs(dx) + Math.abs(dy) > 3) dragRef.current.moved = true
            dragRef.current.lastX = e.clientX
            dragRef.current.lastY = e.clientY
            camRef.current.yaw += dx * 0.008
            camRef.current.pitch = Math.max(0.18, Math.min(1.52, camRef.current.pitch + dy * 0.006))
            setTick((n) => n + 1)
          }}
          onPointerUp={(e) => {
            const wasMoved = dragRef.current.moved
            dragRef.current.active = false
            if (!wasMoved) {
              const s = pick(e.clientX, e.clientY)
              if (s) onSelectSlot(s)
            }
          }}
          onWheel={(e) => {
            e.preventDefault()
            camRef.current.zoom = Math.max(0.65, Math.min(2.5, camRef.current.zoom * (e.deltaY > 0 ? 0.92 : 1.09)))
            setTick((n) => n + 1)
          }}
        />
      </div>
    </div>
  )
}
