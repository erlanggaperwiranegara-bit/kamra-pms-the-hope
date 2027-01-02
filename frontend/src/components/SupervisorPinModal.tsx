/* Reusable Supervisor PIN + mandatory written reason modal for privileged
   overrides (Check-In belum lunas, Maintenance -> READY darurat, etc.). */

import { useState } from "react"
import { ShieldAlert, X } from "lucide-react"

import { Button } from "./ui/button"
import type { SupervisorOption } from "../lib/hopeOps"

export default function SupervisorPinModal({
  title,
  description,
  supervisors,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  title: string
  description: string
  supervisors: SupervisorOption[]
  busy: boolean
  error: string | null
  onClose: () => void
  onConfirm: (supervisor: string, pin: string, reason: string) => void
}) {
  const [supervisor, setSupervisor] = useState(supervisors[0]?.user || "")
  const [pin, setPin] = useState("")
  const [reason, setReason] = useState("")
  const [localErr, setLocalErr] = useState("")

  function submit() {
    if (!supervisor) {
      setLocalErr("Pilih akun Supervisor terlebih dahulu.")
      return
    }
    if (!/^\d{4,6}$/.test(pin.trim())) {
      setLocalErr("PIN Supervisor wajib 4–6 digit angka.")
      return
    }
    if (reason.trim().length < 5) {
      setLocalErr("Alasan tertulis wajib diisi (minimal 5 karakter).")
      return
    }
    setLocalErr("")
    onConfirm(supervisor, pin.trim(), reason.trim())
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-amber-200 bg-amber-50 px-5 py-3">
          <div className="flex items-center gap-2 text-amber-950">
            <ShieldAlert className="size-4 text-amber-700" />
            <h3 className="text-sm font-bold">{title}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup">
            <X className="size-4 text-zinc-500" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5 text-sm">
          <p className="text-xs text-zinc-600">{description}</p>
          {(localErr || error) && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {localErr || error}
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-700">Supervisor / Manager</label>
            <select
              value={supervisor}
              onChange={(e) => setSupervisor(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm"
            >
              {supervisors.length === 0 && <option value="">Belum ada akun Supervisor</option>}
              {supervisors.map((s) => (
                <option key={s.user} value={s.user}>
                  {s.full_name} {s.has_pin ? "" : "(PIN belum diatur)"}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-700">PIN Supervisor (4–6 digit)</label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              placeholder="••••"
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 font-mono text-base tracking-widest"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-700">Alasan Wajib (Audit Log)</label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Contoh: Tamu VIP / corporate bayar besok pagi atas izin Manager..."
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-xs"
            />
          </div>
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-zinc-200 bg-zinc-50 px-5 py-3">
          <Button type="button" variant="outline" className="h-9 text-xs" onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button
            type="button"
            className="h-9 bg-amber-600 text-xs text-white hover:bg-amber-700"
            disabled={busy}
            onClick={submit}
          >
            {busy ? "Memverifikasi…" : "Setujui dengan PIN"}
          </Button>
        </div>
      </div>
    </div>
  )
}
