/* Digital signature pad for Check-In "Lampu Tamu" (Desk Canvas + Mobile hint). */

import { useEffect, useRef, useState } from "react"
import { Eraser, PenLine } from "lucide-react"

import { Button } from "./ui/button"

export default function HopeSignaturePad({
  value,
  onChange,
}: {
  value: string
  onChange: (dataUrl: string) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drawingRef = useRef(false)
  const [hasStroke, setHasStroke] = useState(Boolean(value))

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    ctx.fillStyle = "#ffffff"
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    if (value && value.startsWith("data:image/")) {
      const img = new Image()
      img.onload = () => {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        setHasStroke(true)
      }
      img.src = value
    }
  }, [value])

  function getPos(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    }
  }

  function start(e: React.PointerEvent<HTMLCanvasElement>) {
    const ctx = e.currentTarget.getContext("2d")
    if (!ctx) return
    drawingRef.current = true
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = getPos(e)
    ctx.strokeStyle = "#0f172a"
    ctx.lineWidth = 2.6
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    ctx.beginPath()
    ctx.moveTo(p.x, p.y)
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return
    const ctx = e.currentTarget.getContext("2d")
    if (!ctx) return
    const p = getPos(e)
    ctx.lineTo(p.x, p.y)
    ctx.stroke()
    setHasStroke(true)
  }

  function end(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return
    drawingRef.current = false
    onChange(e.currentTarget.toDataURL("image/png"))
  }

  function clear() {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext("2d")
    if (!canvas || !ctx) return
    ctx.fillStyle = "#ffffff"
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    setHasStroke(false)
    onChange("")
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="inline-flex items-center gap-1 font-semibold text-zinc-700">
          <PenLine className="size-3.5 text-brand-700" />
          Tanda Tangan Digital Tamu
        </span>
        <Button type="button" variant="outline" className="h-7 gap-1 px-2 text-[11px]" onClick={clear}>
          <Eraser className="size-3" />
          Hapus
        </Button>
      </div>
      <div className="overflow-hidden rounded-lg border-2 border-dashed border-zinc-300 bg-white">
        <canvas
          ref={canvasRef}
          width={520}
          height={150}
          className="block h-32 w-full cursor-crosshair touch-none"
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={end}
          onPointerLeave={end}
        />
      </div>
      <p className="text-[11px] text-zinc-500">
        {hasStroke
          ? "Tanda tangan siap disimpan dan dicetak otomatis di Kartu Registrasi A4."
          : "Minta tamu menandatangani langsung di layar dengan jari / mouse / stylus."}
      </p>
    </div>
  )
}
