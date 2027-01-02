/* Typed client for The Hope Heritage Front Office Command Center APIs.
   All writes delegate to Kamra's single write path on the server. */

import { call, getCurrentProperty } from "./api"

export type PhysicalStatus = "READY" | "OCCUPIED" | "DIRTY" | "MAINTENANCE"
export type PaymentBadge = "LUNAS" | "OTA PREPAID" | "DP" | "BELUM BAYAR"
export type AreaStatus =
  | "Ready"
  | "Needs Cleaning"
  | "Pending Verification"
  | "In Event"
  | "Maintenance"

export interface HopeReservationSummary {
  name: string
  guest: string | null
  guest_name: string
  guest_phone?: string
  status: string
  source: string
  channel: string
  ota_ref: string | null
  room: string | null
  room_number: string
  room_type: string | null
  room_type_name: string
  check_in_date: string
  check_out_date: string
  nights: number
  adults: number
  children: number
  eta: string | null
  special_requests: string
  hold_expires_on: string | null
  created_by_name?: string
  breakfast_included?: boolean
  id_type?: string
  id_number?: string
  company: string | null
  departing_today: boolean
  payment_status: PaymentBadge
  ota_prepaid: boolean
  total: number
  paid: number
  remaining: number
  folio: string | null
  room_physical_status?: PhysicalStatus | "UNASSIGNED"
  room_pending_verification?: boolean
  seconds_left?: number | null
  is_overdue?: boolean
  is_expiring_soon?: boolean
  gate_lights?: import("./hopeCheckInGate").GateLights
}

export interface HopeRoomCard {
  name: string
  room_number: string
  building: "" | "Timur" | "Barat"
  floor: string
  room_view: "" | "Pool" | "Garden"
  room_type: string
  room_type_name: string
  base_price: number
  is_sample_room_number: boolean
  housekeeping_status: string
  occupancy_status: "Vacant" | "Occupied"
  physical_status: PhysicalStatus
  pending_verification: boolean
  notes: string
  stay: HopeReservationSummary | null
  arrival: HopeReservationSummary | null
  block: {
    name: string
    reason: string
    from_date: string
    to_date: string
    note: string
  } | null
  task: {
    name: string
    task_type: string
    status: string
    priority: string
    notes: string
  } | null
}

export interface HopePublicArea {
  name: string
  area_name: string
  area_code: string | null
  category: string
  area_status: AreaStatus
  supports_event: boolean
  event_name: string | null
  event_start: string | null
  event_end: string | null
  pending_report_by: string | null
  pending_report_by_name: string | null
  pending_report_on: string | null
  pending_note: string | null
  last_verified_by: string | null
  last_verified_by_name: string | null
  last_verified_on: string | null
  maintenance_reason: string | null
  checklist_summary: string | null
  notes: string | null
}

export interface HopeVerificationRoomItem {
  kind: "room_hk" | "room_maintenance"
  room: string
  room_number: string
  building: string
  floor: string
  room_view: string
  room_type_name: string
  from_status: string
  reported_by_name?: string
  reported_on?: string
  minutes_waiting?: number
  sla_breached?: boolean
  note: string
}

export interface HopeVerificationAreaItem {
  kind: "area_hk" | "area_maintenance"
  public_area: string
  area_name: string
  category: string
  area_status: AreaStatus
  reported_by: string | null
  note: string
}

export interface HopeStatusLog {
  name: string
  target_type: "Room" | "Public Area"
  room: string | null
  room_number: string | null
  public_area: string | null
  area_name: string | null
  from_status: string
  to_status: string
  action_type: string
  changed_by: string
  changed_by_name: string
  changed_on: string
  reason: string
  reference_doctype: string
  reference_name: string
}

export interface HopeFoCommandCenter {
  date: string
  month: string
  month_start: string
  month_days: number
  property: {
    name: string
    property_name: string
    currency: string
    checkin_time: string
    checkout_time: string
    service_charge_pct: number
    service_charge_label: string
  }
  policies: {
    desk_hold_hours: number
    manual_hold_decision_only: boolean
    require_fo_verified_ready_at_checkin: boolean
    require_full_payment_at_checkin: boolean
    fo_verification_required: boolean
  }
  can: {
    approve_fo: boolean
    manage_rooms: boolean
    book: boolean
  }
  is_hope_bootstrapped: boolean
  sample_room_count: number
  counts: {
    total: number
    READY: number
    ready_unassigned?: number
    ready_assigned?: number
    OCCUPIED: number
    DIRTY: number
    MAINTENANCE: number
    pending_verification: number
    occupancy_pct: number
  }
  ready_by_type?: { room_type_name: string; count: number }[]
  rate_warnings?: string[]
  active_shift?: import("./hopeOps").ShiftSummary | null
  room_types: {
    name: string
    room_type_name: string
    base_price: number
    tax_percent: number
  }[]
  rooms: HopeRoomCard[]
  public_areas: HopePublicArea[]
  arrivals_today: HopeReservationSummary[]
  departures_today: HopeReservationSummary[]
  in_house: HopeReservationSummary[]
  holds: HopeReservationSummary[]
  verification_queue: {
    rooms: HopeVerificationRoomItem[]
    areas: HopeVerificationAreaItem[]
    total: number
  }
  month_bookings: HopeReservationSummary[]
  recent_logs: HopeStatusLog[]
}

export const getFoCommandCenter = (month?: string) =>
  call<HopeFoCommandCenter>("kamra.front_office_hope.fo_command_center", {
    property: getCurrentProperty(),
    ...(month ? { month } : {}),
  })

export const getRoomStatusHistory = (params: {
  room?: string
  public_area?: string
  property?: string
  limit?: number
}) =>
  call<{ logs: HopeStatusLog[] }>("kamra.front_office_hope.room_status_history", params)

export const verifyHopeRoom = (
  room: string,
  decision: "approve" | "reject" | "submit_clean",
  opts?: { reason?: string; target_after_maintenance?: "Dirty" | "Ready" },
) =>
  call("kamra.front_office_hope.fo_verify_room", {
    room,
    decision,
    ...(opts?.reason ? { reason: opts.reason } : {}),
    ...(opts?.target_after_maintenance
      ? { target_after_maintenance: opts.target_after_maintenance }
      : {}),
  })

export const markHopeRoomMaintenance = (room: string, reason: string) =>
  call("kamra.front_office_hope.fo_mark_room_maintenance", { room, reason })

export const decideHopeHold = (
  reservation: string,
  action: "EXTEND" | "CONFIRM" | "RELEASE",
  opts?: { extend_hours?: number; reason?: string },
) =>
  call("kamra.front_office_hope.fo_decide_hold", {
    reservation,
    action,
    ...(opts?.extend_hours ? { extend_hours: opts.extend_hours } : {}),
    ...(opts?.reason ? { reason: opts.reason } : {}),
  })

export const updateHopeAreaStatus = (
  public_area: string,
  action:
    | "submit_clean"
    | "mark_dirty"
    | "approve"
    | "reject"
    | "start_event"
    | "end_event"
    | "set_maintenance"
    | "verify_maintenance",
  opts?: {
    reason?: string
    event_name?: string
    event_start?: string
    event_end?: string
  },
) =>
  call("kamra.front_office_hope.fo_update_area_status", {
    public_area,
    action,
    ...opts,
  })

export const setupHopeHeritage = () =>
  call<{
    ok: boolean
    property: string
    room_types_created: number
    rooms_created: number
    areas_created: number
    demo_bookings_created: number
  }>("kamra.front_office_hope.fo_setup_hope_heritage", {
    property: getCurrentProperty(),
  })

export const importOfficialRooms = (
  rows: {
    room?: string
    old_room_number?: string
    new_room_number: string
    building?: string
    floor?: string
    room_view?: string
    room_type?: string
  }[],
) =>
  call<{ ok: boolean; updated: number }>(
    "kamra.front_office_hope.fo_import_official_rooms",
    {
      property: getCurrentProperty(),
      rows: JSON.stringify(rows),
    },
  )
