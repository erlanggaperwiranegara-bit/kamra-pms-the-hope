import { call, getCurrentProperty } from "./api"

export interface ShiftSummary {
  session: string
  shift_name: string
  user: string
  user_name: string
  business_date: string
  opened_at: string
  status: string
  opening_float: number
  cash: number
  qris: number
  bank_transfer: number
  card: number
  other: number
  refunds: number
  deposit_held: number
  petty_cash: number
  cash_drops: number
  expected_cash: number
  payment_count: number
  total_non_cash: number
  total_collected: number
}

export interface BankAccount {
  bank: string
  account_no: string
  holder: string
}

export interface SupervisorOption {
  user: string
  full_name: string
  has_pin: boolean
}

export interface ShiftStatusPayload {
  property: string
  active_shift: ShiftSummary | null
  bank_accounts: BankAccount[]
  thermal_width: "58mm" | "80mm"
  handovers: {
    name: string
    shift: string
    shift_date: string
    status: string
    handed_over_to: string
    opening_cash: number
    cash_collected: number
    payouts: number
    closing_cash: number
    handover_notes: string
  }[]
  audit_logs: {
    name: string
    action_type: string
    actor_user: string
    supervisor_user: string | null
    reason: string
    target_name: string
    created_on: string
  }[]
  supervisors: SupervisorOption[]
}

export function getHopeShiftStatus() {
  return call<ShiftStatusPayload>("kamra.hope_ops.hope_shift_status", {
    property: getCurrentProperty(),
  })
}

export function openHopeShift(shiftName: "Pagi" | "Sore" | "Malam", openingFloat: number) {
  return call<{ ok: boolean; shift: ShiftSummary }>("kamra.hope_ops.hope_open_shift", {
    property: getCurrentProperty(),
    shift_name: shiftName,
    opening_float: openingFloat,
  })
}

export function recordShiftCashMovement(
  session: string,
  kind: "petty_cash" | "cash_drop",
  amount: number,
  reason: string,
) {
  return call<{ ok: boolean; shift: ShiftSummary }>("kamra.hope_ops.hope_shift_cash_movement", {
    session,
    kind,
    amount,
    reason,
  })
}

export function closeAndHandoverShift(payload: {
  session: string
  counted_cash: number
  handed_over_to: string
  handover_notes?: string
  issues_checklist?: string
  logbook_notes?: string
  lost_found_notes?: string
}) {
  return call<{
    ok: boolean
    expected_cash: number
    counted_cash: number
    variance: number
    totals: ShiftSummary
  }>("kamra.hope_ops.hope_close_and_handover_shift", payload)
}

export interface ReceivePaymentPayload {
  reservation?: string
  folio?: string
  amount: number
  mode: "Cash" | "QRIS" | "Bank Transfer" | "Card"
  payment_kind?: "Payment" | "Advance" | "Security Deposit"
  cash_received?: number
  reference?: string
  target_account?: string
  proof_url?: string
  qris_confirmed?: number
  card_network?: string
  card_last4?: string
  idempotency_key?: string
}

export function receiveHopePayment(payload: ReceivePaymentPayload) {
  return call<{
    ok: boolean
    folio: string
    payment_row: string | null
    amount: number
    change_given: number
    shift_session: string | null
    deposit?: {
      pct: number
      expected: number
      total: number
      paid: number
      due: number
      remaining: number
      ota_prepaid: boolean
    } | null
  }>("kamra.hope_ops.hope_receive_payment", { ...payload })
}

export function runSupervisorAction(payload: {
  action_type: string
  supervisor: string
  pin: string
  reason: string
  target_doctype: string
  target_name: string
}) {
  return call<{ ok: boolean; approved_by?: string }>("kamra.hope_ops.hope_supervisor_action", {
    property: getCurrentProperty(),
    ...payload,
  })
}

export function normalizeWaPhone(raw: string | null | undefined): string {
  const digits = String(raw || "").replace(/\D/g, "")
  if (digits.length < 9) return ""
  if (digits.startsWith("0")) return `62${digits.slice(1)}`
  if (digits.startsWith("62")) return digits
  return digits
}

export function buildWaReceiptUrl(params: {
  phone?: string | null
  hotelName?: string
  reservation: string
  invoiceNo?: string
  guestName: string
  roomNumber?: string
  roomTypeName?: string
  checkIn?: string
  checkOut?: string
  total: number
  paid: number
  remaining: number
  statusLabel: string
  note?: string
}): string | null {
  const phone = normalizeWaPhone(params.phone)
  if (!phone) return null
  const rp = (n: number) => `Rp${Math.round(n || 0).toLocaleString("id-ID")}`
  const lines = [
    `*${params.hotelName || "The Hope Heritage"}*`,
    `Halo Bapak/Ibu *${params.guestName}*, berikut rincian reservasi Anda:`,
    ``,
    `Kode Booking: ${params.reservation}`,
    params.invoiceNo ? `No. Nota: ${params.invoiceNo}` : "",
    params.roomNumber ? `Kamar: ${params.roomNumber}${params.roomTypeName ? ` (${params.roomTypeName})` : ""}` : "",
    params.checkIn && params.checkOut ? `Tanggal: ${params.checkIn} s/d ${params.checkOut}` : "",
    `Total Tagihan: ${rp(params.total)}`,
    `Sudah Dibayar: ${rp(params.paid)}`,
    `Sisa Tagihan: ${rp(params.remaining)}`,
    `Status: *${params.statusLabel}*`,
    params.note ? `Catatan: ${params.note}` : "",
    ``,
    `Terima kasih telah memilih The Hope Heritage.`,
  ].filter((l, i, arr) => l !== "" || (i > 0 && arr[i - 1] !== ""))
  return `https://wa.me/${phone}?text=${encodeURIComponent(lines.join("\n"))}`
}
