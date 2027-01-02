import { call } from "./api"

export type GateLightColor = "green" | "yellow" | "red"
export type GatePanelKey = "money" | "room" | "guest"

export interface GateLights {
  money: GateLightColor
  room: GateLightColor
  guest: GateLightColor
  order: GatePanelKey[]
  first_pending: GatePanelKey
  all_green: boolean
}

export interface GateRoomItem {
  reservation: string
  guest_name: string
  room: string | null
  room_number: string
  room_type: string
  room_type_name: string
  physical_status: string
  is_ready: boolean
  status: string
  id_type: string
  id_number: string
  has_id_photo: boolean
}

export interface GatePaymentRow {
  name: string
  invoice_no?: string
  posting_date: string
  mode: string
  payment_kind: string
  amount: number
  cash_received?: number
  change_given?: number
  target_account?: string
  reference?: string
}

export interface CheckInGateState {
  reservation: string
  group_booking: string | null
  property: string
  mode: "walk_in" | "single" | "group"
  is_group: boolean
  status: string
  source: string
  channel: string
  ota_ref: string | null
  guest_name: string
  check_in_date: string
  check_out_date: string
  nights: number
  adults: number
  children: number
  breakfast_included: boolean
  money: {
    folio: string | null
    invoice_no: string | null
    total: number
    paid: number
    remaining: number
    ota_prepaid: boolean
    payments: GatePaymentRow[]
  }
  rooms: GateRoomItem[]
  rooms_required: number
  guest: {
    id_type: string
    id_number: string
    has_id_photo: boolean
    id_document: string | null
    phone: string
    no_phone_flag: boolean
    terms_accepted: boolean
    terms_accepted_on: string
    has_signature: boolean
    signature: string
    signature_source: string
  }
  lights: GateLights
}

export function getCheckInGateState(reservation: string, mode?: string) {
  return call<CheckInGateState>("kamra.checkin_gate_hope.hope_checkin_gate_state", {
    reservation,
    ...(mode ? { mode } : {}),
  })
}

export function saveGateGuestRegistration(payload: {
  reservation: string
  id_type: string
  id_number: string
  phone: string
  no_phone_flag: number
  terms_accepted: number
  signature_data?: string
  signature_source?: string
  id_photo_data?: string
  extra_room_ids?: { reservation: string; id_type: string; id_number: string }[]
}) {
  return call<CheckInGateState>("kamra.checkin_gate_hope.hope_save_guest_registration", {
    ...payload,
    extra_room_ids: payload.extra_room_ids ? JSON.stringify(payload.extra_room_ids) : undefined,
  })
}

export function assignGateRooms(payload: {
  reservation: string
  rooms: string[]
  allow_type_change?: number
}) {
  return call<CheckInGateState>("kamra.checkin_gate_hope.hope_assign_rooms_atomic", {
    reservation: payload.reservation,
    rooms: JSON.stringify(payload.rooms),
    allow_type_change: payload.allow_type_change ?? 0,
  })
}

export function completeCheckInGate(payload: {
  reservation: string
  supervisor?: string
  pin?: string
  override_reason?: string
}) {
  return call<{
    ok: boolean
    checked_in_rooms: string[]
    override_by: string | null
    gate: CheckInGateState
  }>("kamra.checkin_gate_hope.hope_complete_checkin_gate", { ...payload })
}
