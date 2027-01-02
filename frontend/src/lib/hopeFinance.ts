/* Typed client for The Hope Heritage Finance & Cashier endpoints. */

import { call, getCurrentProperty, newIdempotencyKey } from "./api"
import type { PaymentBadge } from "./hopeFrontOffice"

export interface HopeExtraPreset {
  key: string
  label: string
  charge_type: string
  default_amount: number
  tax_rate: number
}

export interface HopeBillRow {
  folio: string | null
  reservation: string | null
  guest_name: string
  room_number: string
  room_type_name: string
  stay_status: string
  folio_status: string
  invoice_number: string | null
  source: string
  channel: string
  ota_ref: string | null
  ota_prepaid: boolean
  check_in_date: string
  check_out_date: string
  nights: number
  subtotal: number
  pb1_amount: number
  grand_total: number
  paid: number
  remaining: number
  payment_status: PaymentBadge
}

export interface HopeOtaChannelSummary {
  channel: string
  bookings: number
  gross_total: number
  commission_pct: number
  commission_total: number
  net_payout: number
}

export interface HopeOtaBookingRow {
  reservation: string
  channel: string
  ota_ref: string
  guest_name: string
  room_number: string
  check_in_date: string
  check_out_date: string
  status: string
  payment_model: "OTA Prepaid" | "Pay at Hotel"
  gross_total: number
  commission_amount: number
  net_payout: number
}

export interface HopeAuditRow {
  kind: "VOID" | "DISKON" | "REFUND"
  folio: string
  reservation: string | null
  guest_name: string
  date: string
  amount: number
  reason: string
  by: string
}

export interface HopePendingAllowance {
  name: string
  folio: string
  reservation: string | null
  guest_name: string
  amount: number
  gst_rate: number
  reason: string
  requested_by: string
  requested_on: string
}

export interface HopeFinanceCommandCenter {
  date: string
  date_from: string
  date_to: string
  property: {
    name: string
    property_name: string
    legal_name: string
    npwp: string
    address: string
    phone: string
    currency: string
    pb1_rate: number
    service_charge_pct: number
  }
  policies: {
    tax_scheme: string
    use_cashier_tills: boolean
    strict_finance_approval: boolean
    allowance_approval: string
  }
  can: {
    bill: boolean
    approve_finance: boolean
  }
  kpis: {
    room_revenue: number
    extra_revenue: number
    total_revenue_before_tax: number
    pb1_total: number
    total_collected: number
    refunds_total: number
    net_cash_in: number
    guest_receivable: number
    ota_net_receivable: number
    collections_by_mode: Record<string, number>
  }
  extra_presets: HopeExtraPreset[]
  payment_modes: string[]
  folios: HopeBillRow[]
  ota_summary: HopeOtaChannelSummary[]
  ota_bookings: HopeOtaBookingRow[]
  pending_allowances: HopePendingAllowance[]
  audit_trail: HopeAuditRow[]
  voided_count: number
}

export interface HopeNotaLine {
  row: string
  posting_date: string
  charge_type: string
  description: string
  qty: number
  amount: number
  pb1_rate: number
  pb1_amount: number
  total: number
  can_void: boolean
}

export interface HopeNotaPayment {
  row: string
  invoice_no?: string
  posting_date: string
  mode: string
  payment_kind: string
  reference: string
  amount: number
  is_refund: boolean
}

export interface HopeNotaRegistration {
  id_type: string
  id_number: string
  terms_accepted: boolean
  terms_accepted_on: string
  signature: string
  signature_source: string
  group_rooms: string[]
}

export interface HopeNotaData {
  hotel: {
    name: string
    legal_name: string
    npwp: string
    address: string
    phone: string
    email: string
    website?: string
    footer: string
  }
  document: {
    folio: string | null
    invoice_number: string
    folio_status: string
    printed_at: string
    operator_name: string
    hide_ota_room_rate: boolean
    status_stamp: "LUNAS" | "OTA PREPAID" | "BELUM LUNAS"
  }
  stay: {
    reservation: string | null
    guest_name: string
    guest_phone?: string
    room_number: string
    building: string
    floor: string
    room_view: string
    room_type_name: string
    check_in_date: string
    check_out_date: string
    nights: number
    channel: string
    ota_ref: string | null
    ota_prepaid: boolean
  }
  lines: HopeNotaLine[]
  payments: HopeNotaPayment[]
  totals: {
    subtotal: number
    service_charge: number
    pb1_rate: number
    pb1_amount: number
    grand_total: number
    paid_total: number
    remaining: number
  }
  registration?: HopeNotaRegistration
  ply_legend: { ply: number; color: string; recipient: string }[]
}

export const getFinanceCommandCenter = (dateFrom?: string, dateTo?: string) =>
  call<HopeFinanceCommandCenter>("kamra.finance_hope.finance_command_center", {
    property: getCurrentProperty(),
    ...(dateFrom ? { date_from: dateFrom } : {}),
    ...(dateTo ? { date_to: dateTo } : {}),
  })

export const getHopeNotaData = (params: {
  folio?: string | null
  reservation?: string | null
  hide_ota_room_rate?: boolean
}) =>
  call<HopeNotaData>("kamra.finance_hope.finance_nota_data", {
    ...(params.folio ? { folio: params.folio } : {}),
    ...(params.reservation ? { reservation: params.reservation } : {}),
    hide_ota_room_rate: params.hide_ota_room_rate ? 1 : 0,
  })

export const ensureHopeFolio = (reservation: string) =>
  call<{ ok: boolean; folio: string; reservation: string }>(
    "kamra.finance_hope.finance_ensure_folio",
    { reservation },
  )

export const postHopeQuickExtra = (params: {
  folio: string
  preset_key: string
  amount: number
  description?: string
  qty?: number
}) => call("kamra.finance_hope.finance_quick_extra", params)

export const postHopeQuickPay = (params: {
  folio?: string | null
  reservation?: string | null
  mode: string
  amount: number
  reference?: string
  kind?: "Payment" | "Advance" | "Security Deposit"
  issue_invoice?: boolean
}) =>
  call<{ ok: boolean; folio: string; paid: number; balance: number; invoice_number: string | null }>(
    "kamra.finance_hope.finance_quick_pay",
    {
      ...(params.folio ? { folio: params.folio } : {}),
      ...(params.reservation ? { reservation: params.reservation } : {}),
      mode: params.mode,
      amount: params.amount,
      ...(params.reference ? { reference: params.reference } : {}),
      kind: params.kind ?? "Payment",
      issue_invoice: params.issue_invoice ? 1 : 0,
      idempotency_key: newIdempotencyKey(),
    },
  )

export const approveHopeVoid = (folio: string, charge_row: string, reason: string) =>
  call("kamra.finance_hope.finance_approve_void", { folio, charge_row, reason })

export const approveHopeDiscount = (folio: string, amount: number, reason: string) =>
  call("kamra.finance_hope.finance_approve_discount", { folio, amount, reason })

export const approveHopeRefund = (
  folio: string,
  amount: number,
  mode: string,
  reason: string,
) => call("kamra.finance_hope.finance_approve_refund", { folio, amount, mode, reason })
