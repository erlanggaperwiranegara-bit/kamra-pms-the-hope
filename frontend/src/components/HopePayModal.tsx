/* Fast Split-Payment modal ("Terima Bayar") for The Hope Heritage.
   Supports Lunas 100%, DP 50%, Nominal Bebas, and 4 quick tabs:
   Cash (with auto change), QRIS (with mutation confirmation), Transfer Bank
   (BCA/Mandiri dropdown + reference), and EDC/Card (Debit/Kredit + last 4).
   Separates Room Payment vs Security Deposit. Sticky header & footer. */

import { useState } from "react"
import { Banknote, CheckCircle2, CreditCard, MessageCircle, Printer, QrCode, Smartphone, X } from "lucide-react"

import { Button } from "./ui/button"
import { newIdempotencyKey } from "../lib/api"
import {
  buildWaReceiptUrl,
  receiveHopePayment,
  type BankAccount,
} from "../lib/hopeOps"
import { serverError } from "../lib/resource"

function rp(n: number) {
  return `Rp ${Math.round(n || 0).toLocaleString("id-ID")}`
}

export default function HopePayModal({
  reservation,
  folio,
  guestName,
  guestPhone,
  roomNumber,
  roomTypeName,
  checkIn,
  checkOut,
  total,
  paid,
  remaining,
  bankAccounts,
  hasActiveShift,
  onClose,
  onPaid,
  onOpenNota,
}: {
  reservation?: string
  folio?: string | null
  guestName: string
  guestPhone?: string | null
  roomNumber?: string
  roomTypeName?: string
  checkIn?: string
  checkOut?: string
  total: number
  paid: number
  remaining: number
  bankAccounts: BankAccount[]
  hasActiveShift: boolean
  onClose: () => void
  onPaid: (res: { folio: string; amount: number; change: number }) => void
  onOpenNota?: (folio: string, reservation?: string) => void
}) {
  const defaultDue = Math.max(0, Math.round(remaining))
  const [payKind, setPayKind] = useState<"Payment" | "Security Deposit">("Payment")
  const [amount, setAmount] = useState(String(defaultDue || ""))
  const [mode, setMode] = useState<"Cash" | "QRIS" | "Bank Transfer" | "Card">("Cash")
  const [cashReceived, setCashReceived] = useState(String(defaultDue || ""))
  const [qrisConfirmed, setQrisConfirmed] = useState(false)
  const [targetAccount, setTargetAccount] = useState(
    bankAccounts[0] ? `${bankAccounts[0].bank} - ${bankAccounts[0].account_no} (${bankAccounts[0].holder})` : "",
  )
  const [reference, setReference] = useState("")
  const [cardType, setCardType] = useState("Debit")
  const [cardBank, setCardBank] = useState("BCA")
  const [cardLast4, setCardLast4] = useState("")
  const [idemKey, setIdemKey] = useState(newIdempotencyKey)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [receipt, setReceipt] = useState<{
    folio: string
    amount: number
    change: number
    newRemaining: number
    newPaid: number
  } | null>(null)

  const amtNum = Math.max(0, Math.round(Number(amount) || 0))
  const cashRecNum = Math.max(0, Math.round(Number(cashReceived) || 0))
  const change = mode === "Cash" ? Math.max(0, cashRecNum - amtNum) : 0

  function pickPreset(val: number) {
    setAmount(String(val))
    setCashReceived(String(val))
  }

  async function submit() {
    if (amtNum <= 0) {
      setError("Nominal pembayaran harus lebih dari Rp0.")
      return
    }
    if (mode === "Cash" && cashRecNum < amtNum) {
      setError("Uang diterima lebih kecil dari nominal pembayaran.")
      return
    }
    if (mode === "QRIS" && !qrisConfirmed) {
      setError("Centang konfirmasi dana QRIS sudah masuk di mutasi/merchant.")
      return
    }
    setBusy(true)
    setError("")
    try {
      const r = await receiveHopePayment({
        reservation,
        folio: folio || undefined,
        amount: amtNum,
        mode,
        payment_kind: payKind,
        cash_received: mode === "Cash" ? cashRecNum : undefined,
        reference: reference.trim() || undefined,
        target_account: mode === "Bank Transfer" ? targetAccount : undefined,
        qris_confirmed: mode === "QRIS" && qrisConfirmed ? 1 : 0,
        card_network: mode === "Card" ? `${cardType} ${cardBank}` : undefined,
        card_last4: mode === "Card" && cardLast4 ? cardLast4.slice(-4) : undefined,
        idempotency_key: idemKey,
      })
      setIdemKey(newIdempotencyKey())
      const nextPaid = payKind === "Security Deposit" ? paid : (r.deposit?.paid ?? paid + amtNum)
      const nextRem = payKind === "Security Deposit" ? remaining : (r.deposit?.remaining ?? Math.max(0, total - nextPaid))
      setReceipt({
        folio: r.folio,
        amount: amtNum,
        change: r.change_given || change,
        newPaid: nextPaid,
        newRemaining: nextRem,
      })
      onPaid({ folio: r.folio, amount: amtNum, change: r.change_given || change })
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(false)
    }
  }

  const waUrl = receipt
    ? buildWaReceiptUrl({
        phone: guestPhone,
        reservation: reservation || receipt.folio,
        invoiceNo: receipt.folio,
        guestName,
        roomNumber,
        roomTypeName,
        checkIn,
        checkOut,
        total,
        paid: receipt.newPaid,
        remaining: receipt.newRemaining,
        statusLabel: receipt.newRemaining <= 1 ? "LUNAS" : receipt.newPaid > 0 ? "DP" : "BELUM BAYAR",
      })
    : null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Sticky Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-200 px-5 py-3.5">
          <div>
            <h3 className="text-base font-bold text-zinc-900">Terima Bayar — {guestName}</h3>
            <p className="text-xs text-zinc-500">
              {reservation || folio}
              {roomNumber ? ` · Kamar ${roomNumber}` : ""} · Total {rp(total)} · Sisa{" "}
              <strong className={remaining > 0 ? "text-rose-700" : "text-emerald-700"}>{rp(remaining)}</strong>
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup">
            <X className="size-5 text-zinc-500" />
          </button>
        </div>

        {/* Scrollable Middle */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          {receipt ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
                <div className="flex items-center gap-2 font-bold">
                  <CheckCircle2 className="size-5 text-emerald-600" />
                  Pembayaran Berhasil Dicatat!
                </div>
                <p className="mt-1 text-xs">
                  {mode} · <strong>{rp(receipt.amount)}</strong>
                  {receipt.change > 0 && ` · Kembalian: ${rp(receipt.change)}`}
                  {" · "}Sisa tagihan sekarang: <strong>{rp(receipt.newRemaining)}</strong>
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {onOpenNota && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 gap-1.5 text-xs"
                    onClick={() => onOpenNota(receipt.folio, reservation)}
                  >
                    <Printer className="size-4" />
                    Nota Thermal / A4
                  </Button>
                )}
                {waUrl ? (
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <MessageCircle className="size-4" />
                    Kirim via WA
                  </a>
                ) : (
                  <span
                    title="Nomor HP tamu kosong / tidak valid"
                    className="inline-flex h-10 cursor-not-allowed items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-100 px-3 text-xs text-zinc-400"
                  >
                    <MessageCircle className="size-4" />
                    HP Kosong
                  </span>
                )}
                {receipt.newRemaining > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 text-xs"
                    onClick={() => {
                      const next = Math.round(receipt.newRemaining)
                      setReceipt(null)
                      setAmount(String(next))
                      setCashReceived(String(next))
                      setReference("")
                      setQrisConfirmed(false)
                    }}
                  >
                    Tambah Split Bayar
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <>
              {!hasActiveShift && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <strong>Catatan:</strong> Shift FO belum dibuka. Sebaiknya buka Shift FO di Beranda Shift agar setoran harian ke tim Finance tercatat akurat per shift.
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {error}
                </div>
              )}

              {/* Room Payment vs Security Deposit */}
              <div className="flex gap-2">
                {(
                  [
                    ["Payment", "Pembayaran Kamar / Tagihan"],
                    ["Security Deposit", "Uang Jaminan (Terpisah)"],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setPayKind(k)}
                    className={`flex-1 rounded-lg border px-3 py-2 text-xs font-semibold ${
                      payKind === k
                        ? "border-brand-600 bg-brand-50 text-brand-800"
                        : "border-zinc-200 bg-white text-zinc-600"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {/* Quick Amount Presets */}
              {payKind === "Payment" && (
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => pickPreset(defaultDue)}
                    className="rounded-xl border border-emerald-300 bg-emerald-50 px-2 py-2.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                  >
                    Lunas 100%
                    <span className="mt-0.5 block font-normal">{rp(defaultDue)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => pickPreset(Math.round(defaultDue / 2))}
                    className="rounded-xl border border-amber-300 bg-amber-50 px-2 py-2.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
                  >
                    DP 50%
                    <span className="mt-0.5 block font-normal">{rp(Math.round(defaultDue / 2))}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => pickPreset(0)}
                    className="rounded-xl border border-zinc-300 bg-white px-2 py-2.5 text-xs font-bold text-zinc-800 hover:bg-zinc-50"
                  >
                    Nominal Bebas
                    <span className="mt-0.5 block font-normal">Split Bayar</span>
                  </button>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700">Nominal Dibayar (Rp)</label>
                <input
                  type="number"
                  min={0}
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value)
                    if (mode === "Cash") setCashReceived(e.target.value)
                  }}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2.5 text-base font-bold tabular-nums"
                />
              </div>

              {/* 4 Big Payment Method Tabs */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-zinc-700">Metode Pembayaran</label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(
                    [
                      ["Cash", "Cash", Banknote],
                      ["QRIS", "QRIS", QrCode],
                      ["Bank Transfer", "Transfer", Smartphone],
                      ["Card", "EDC / Kartu", CreditCard],
                    ] as const
                  ).map(([val, lbl, Icon]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setMode(val)}
                      className={`flex flex-col items-center gap-1 rounded-xl border p-2.5 text-xs font-bold transition-colors ${
                        mode === val
                          ? "border-brand-600 bg-brand-600 text-white shadow-sm"
                          : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                      }`}
                    >
                      <Icon className="size-4" />
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              {/* Method-specific details */}
              {mode === "Cash" && (
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-700">Uang Diterima (Rp)</label>
                    <input
                      type="number"
                      min={0}
                      value={cashReceived}
                      onChange={(e) => setCashReceived(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-bold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-700">Kembalian</label>
                    <div className="flex h-[38px] items-center rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-sm font-bold text-emerald-800 tabular-nums">
                      {rp(change)}
                    </div>
                  </div>
                </div>
              )}

              {mode === "QRIS" && (
                <div className="space-y-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                  <input
                    type="text"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="No. Referensi / Nama Pengirim (opsional)"
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs"
                  />
                  <label className="flex items-center gap-2 text-xs font-medium text-zinc-800">
                    <input
                      type="checkbox"
                      checked={qrisConfirmed}
                      onChange={(e) => setQrisConfirmed(e.target.checked)}
                      className="accent-emerald-600"
                    />
                    Dana sudah masuk di mutasi / aplikasi merchant QRIS
                  </label>
                </div>
              )}

              {mode === "Bank Transfer" && (
                <div className="space-y-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-700">Rekening Tujuan</label>
                    <select
                      value={targetAccount}
                      onChange={(e) => setTargetAccount(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs"
                    >
                      {bankAccounts.map((b) => {
                        const label = `${b.bank} - ${b.account_no} (${b.holder})`
                        return (
                          <option key={label} value={label}>
                            {label}
                          </option>
                        )
                      })}
                    </select>
                  </div>
                  <input
                    type="text"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="Nama Pengirim / No. Referensi Transfer"
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
              )}

              {mode === "Card" && (
                <div className="grid grid-cols-3 gap-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                  <select
                    value={cardType}
                    onChange={(e) => setCardType(e.target.value)}
                    className="rounded-lg border border-zinc-300 bg-white px-2 py-2 text-xs"
                  >
                    <option value="Debit">Debit</option>
                    <option value="Kredit">Kredit</option>
                  </select>
                  <input
                    type="text"
                    value={cardBank}
                    onChange={(e) => setCardBank(e.target.value)}
                    placeholder="Bank / EDC"
                    className="rounded-lg border border-zinc-300 bg-white px-2 py-2 text-xs"
                  />
                  <input
                    type="text"
                    maxLength={4}
                    value={cardLast4}
                    onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, ""))}
                    placeholder="4 digit"
                    className="rounded-lg border border-zinc-300 bg-white px-2 py-2 text-xs"
                  />
                  <input
                    type="text"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="Approval code (opsional)"
                    className="col-span-3 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-zinc-200 bg-zinc-50 px-5 py-3">
          <Button type="button" variant="outline" className="h-9 text-xs" onClick={onClose}>
            {receipt ? "Tutup" : "Batal"}
          </Button>
          {!receipt && (
            <Button
              type="button"
              className="h-9 bg-emerald-600 px-5 text-xs font-bold text-white hover:bg-emerald-700"
              disabled={busy}
              onClick={submit}
            >
              {busy ? "Memproses…" : `Simpan ${payKind === "Security Deposit" ? "Jaminan" : "Pembayaran"} ${rp(amtNum)}`}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
