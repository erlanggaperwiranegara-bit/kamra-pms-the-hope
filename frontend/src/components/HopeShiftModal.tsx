/* Daily FO Shift modal ("Buka Shift / Kas Kecil / Setor ke Finance / Serah Terima").
   Matches The Hope Heritage workflow: FO hands over daily cash to Finance
   at end of shift, with real-time Cash/QRIS/Transfer/EDC breakdown and variance. */

import { useState } from "react"
import { ArrowRightLeft, Banknote, CheckCircle2, Wallet, X } from "lucide-react"

import { Button } from "./ui/button"
import {
  closeAndHandoverShift,
  openHopeShift,
  recordShiftCashMovement,
  type ShiftSummary,
} from "../lib/hopeOps"
import { serverError } from "../lib/resource"

function rp(n: number) {
  return `Rp ${Math.round(n || 0).toLocaleString("id-ID")}`
}

export default function HopeShiftModal({
  activeShift,
  onClose,
  onChanged,
}: {
  activeShift: ShiftSummary | null
  onClose: () => void
  onChanged: (msg: string) => void
}) {
  const [tab, setTab] = useState<"close" | "move">(activeShift ? "close" : "close")
  const [shiftName, setShiftName] = useState<"Pagi" | "Sore" | "Malam">("Pagi")
  const [openingFloat, setOpeningFloat] = useState("200000")

  const [moveKind, setMoveKind] = useState<"petty_cash" | "cash_drop">("cash_drop")
  const [moveAmt, setMoveAmt] = useState("")
  const [moveReason, setMoveReason] = useState("")

  const [countedCash, setCountedCash] = useState(String(activeShift?.expected_cash ?? 0))
  const [handedOverTo, setHandedOverTo] = useState("Tim Finance Hotel")
  const [issuesChecklist, setIssuesChecklist] = useState("")
  const [logbookNotes, setLogbookNotes] = useState("")
  const [lostFoundNotes, setLostFoundNotes] = useState("")
  const [notes, setNotes] = useState("")

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const expected = activeShift?.expected_cash ?? 0
  const countedNum = Math.round(Number(countedCash) || 0)
  const variance = countedNum - expected

  async function handleOpen() {
    setBusy(true)
    setError("")
    try {
      await openHopeShift(shiftName, Math.max(0, Number(openingFloat) || 0))
      onChanged(`Shift ${shiftName} berhasil dibuka!`)
      onClose()
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(false)
    }
  }

  async function handleMove() {
    if (!activeShift) return
    setBusy(true)
    setError("")
    try {
      await recordShiftCashMovement(activeShift.session, moveKind, Number(moveAmt) || 0, moveReason)
      onChanged(moveKind === "cash_drop" ? "Setor brankas / titip Finance dicatat." : "Kas kecil dicatat.")
      setMoveAmt("")
      setMoveReason("")
      onClose()
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(false)
    }
  }

  async function handleClose() {
    if (!activeShift) return
    setBusy(true)
    setError("")
    try {
      const r = await closeAndHandoverShift({
        session: activeShift.session,
        counted_cash: countedNum,
        handed_over_to: handedOverTo.trim() || "Tim Finance Hotel",
        handover_notes: notes.trim(),
        issues_checklist: issuesChecklist.trim(),
        logbook_notes: logbookNotes.trim(),
        lost_found_notes: lostFoundNotes.trim(),
      })
      onChanged(
        `Shift ditutup & diserahterimakan. Disetor: ${rp(r.counted_cash)} (Selisih: ${rp(r.variance)}).`,
      )
      onClose()
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-200 bg-zinc-50 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Wallet className="size-4 text-emerald-700" />
            <h3 className="text-sm font-bold text-zinc-900">
              {activeShift
                ? `Shift ${activeShift.shift_name} — ${activeShift.user_name}`
                : "Buka Shift FO Baru"}
            </h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup">
            <X className="size-5 text-zinc-500" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {!activeShift ? (
            <div className="space-y-3">
              <p className="text-xs text-zinc-600">
                Buka shift terlebih dahulu agar seluruh penerimaan Cash, QRIS, Transfer Bank, dan EDC terekap akurat untuk disetorkan ke tim Finance setiap hari.
              </p>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-zinc-700">Pilih Shift</label>
                <div className="grid grid-cols-3 gap-2">
                  {(["Pagi", "Sore", "Malam"] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setShiftName(s)}
                      className={`rounded-xl border py-2.5 text-xs font-bold ${
                        shiftName === s
                          ? "border-emerald-600 bg-emerald-600 text-white"
                          : "border-zinc-300 bg-white text-zinc-700"
                      }`}
                    >
                      Shift {s}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700">Modal Awal Laci (Rp)</label>
                <input
                  type="number"
                  min={0}
                  value={openingFloat}
                  onChange={(e) => setOpeningFloat(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-base font-bold tabular-nums"
                />
              </div>
            </div>
          ) : (
            <>
              {/* Real-time Shift Summary */}
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs sm:grid-cols-3">
                <div><div className="text-zinc-500">Modal Awal</div><div className="font-bold tabular-nums">{rp(activeShift.opening_float)}</div></div>
                <div><div className="text-zinc-500">Cash Masuk</div><div className="font-bold text-emerald-700 tabular-nums">{rp(activeShift.cash)}</div></div>
                <div><div className="text-zinc-500">QRIS</div><div className="font-bold tabular-nums">{rp(activeShift.qris)}</div></div>
                <div><div className="text-zinc-500">Transfer Bank</div><div className="font-bold tabular-nums">{rp(activeShift.bank_transfer)}</div></div>
                <div><div className="text-zinc-500">EDC / Kartu</div><div className="font-bold tabular-nums">{rp(activeShift.card)}</div></div>
                <div><div className="text-zinc-500">Kas Kecil / Drop</div><div className="font-bold text-amber-800 tabular-nums">{rp(activeShift.petty_cash + activeShift.cash_drops)}</div></div>
                <div className="col-span-2 border-t pt-2 sm:col-span-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-zinc-700">Ekspektasi Uang Tunai di Laci (Setor Finance):</span>
                    <span className="text-base font-bold text-emerald-900 tabular-nums">{rp(expected)}</span>
                  </div>
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setTab("close")}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-bold ${
                    tab === "close" ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700"
                  }`}
                >
                  <ArrowRightLeft className="size-3.5" />
                  Tutup &amp; Setor ke Finance
                </button>
                <button
                  type="button"
                  onClick={() => setTab("move")}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-bold ${
                    tab === "move" ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700"
                  }`}
                >
                  <Banknote className="size-3.5" />
                  Kas Kecil / Setor Brankas
                </button>
              </div>

              {tab === "move" ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setMoveKind("cash_drop")}
                      className={`rounded-lg border py-2 text-xs font-semibold ${
                        moveKind === "cash_drop" ? "border-emerald-600 bg-emerald-50 text-emerald-900" : "border-zinc-200"
                      }`}
                    >
                      Setor Brankas / Finance
                    </button>
                    <button
                      type="button"
                      onClick={() => setMoveKind("petty_cash")}
                      className={`rounded-lg border py-2 text-xs font-semibold ${
                        moveKind === "petty_cash" ? "border-amber-600 bg-amber-50 text-amber-900" : "border-zinc-200"
                      }`}
                    >
                      Pengeluaran Kas Kecil
                    </button>
                  </div>
                  <input
                    type="number"
                    min={0}
                    value={moveAmt}
                    onChange={(e) => setMoveAmt(e.target.value)}
                    placeholder="Nominal (Rp)"
                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm font-bold tabular-nums"
                  />
                  <input
                    type="text"
                    value={moveReason}
                    onChange={(e) => setMoveReason(e.target.value)}
                    placeholder="Keterangan wajib (mis. setor siang ke Ibu Finance / beli galon)"
                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-xs"
                  />
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-700">Uang Fisik Disetor (Rp)</label>
                      <input
                        type="number"
                        min={0}
                        value={countedCash}
                        onChange={(e) => setCountedCash(e.target.value)}
                        className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm font-bold tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-700">Selisih (Plus / Minus)</label>
                      <div
                        className={`flex h-[38px] items-center rounded-lg border px-3 text-sm font-bold tabular-nums ${
                          variance === 0
                            ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                            : "border-rose-200 bg-rose-50 text-rose-700"
                        }`}
                      >
                        {variance > 0 ? `+${rp(variance)}` : rp(variance)}
                      </div>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-700">Diserahkan Kepada (Finance / Shift Berikutnya)</label>
                    <input
                      type="text"
                      value={handedOverTo}
                      onChange={(e) => setHandedOverTo(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <input
                    type="text"
                    value={issuesChecklist}
                    onChange={(e) => setIssuesChecklist(e.target.value)}
                    placeholder="Kamar / area bermasalah (opsional)"
                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    value={logbookNotes}
                    onChange={(e) => setLogbookNotes(e.target.value)}
                    placeholder="Logbook kejadian / komplain tamu (opsional)"
                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    value={lostFoundNotes}
                    onChange={(e) => setLostFoundNotes(e.target.value)}
                    placeholder="Barang tertinggal / Lost & Found (opsional)"
                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-xs"
                  />
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Catatan serah terima tambahan..."
                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-xs"
                  />
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-zinc-200 bg-zinc-50 px-5 py-3">
          <Button type="button" variant="outline" className="h-9 text-xs" onClick={onClose} disabled={busy}>
            Batal
          </Button>
          {!activeShift ? (
            <Button
              type="button"
              className="h-9 bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-700"
              disabled={busy}
              onClick={handleOpen}
            >
              <CheckCircle2 className="size-4" />
              {busy ? "Membuka…" : `Buka Shift ${shiftName}`}
            </Button>
          ) : tab === "move" ? (
            <Button
              type="button"
              className="h-9 bg-amber-600 text-xs font-bold text-white hover:bg-amber-700"
              disabled={busy}
              onClick={handleMove}
            >
              {busy ? "Menyimpan…" : "Simpan Mutasi Kas"}
            </Button>
          ) : (
            <Button
              type="button"
              className="h-9 bg-zinc-900 text-xs font-bold text-white hover:bg-zinc-800"
              disabled={busy}
              onClick={handleClose}
            >
              {busy ? "Menutup…" : "Tutup Shift & Setor ke Finance"}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
