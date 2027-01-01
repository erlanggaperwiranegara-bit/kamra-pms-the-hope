/* Typed client for The Hope Heritage Housekeeping endpoints (78 Rooms + 5 Public Areas). */

import { call, getCurrentProperty } from "./api"
import type { AreaStatus } from "./hopeFrontOffice"

export interface HopeChecklistItem {
  key: string
  label: string
}

export type HkPriorityBucket =
  | "URGENT_BACK_TO_BACK"
  | "FO_REJECTED"
  | "DIRTY_REGULER"
  | "PENDING_FO_VERIFY"
  | "READY"
  | "OCCUPIED"
  | "MAINTENANCE"

export interface HopeHkRoom {
  name: string
  room_number: string
  building: string
  floor: string
  room_view: string
  room_type_name: string
  housekeeping_status: string
  occupancy_status: string
  priority_rank: number
  priority_bucket: HkPriorityBucket
  priority_label: string
  rejection_reason: string | null
  arrival_today: {
    reservation: string
    guest_name: string
    eta: string | null
  } | null
  assignee: string | null
  assignee_name: string | null
  task_name: string | null
  open_maintenance_tickets: {
    name: string
    subject: string
    priority: string
    status: string
  }[]
  notes: string
}

export interface HopeHkArea {
  name: string
  area_name: string
  area_code: string | null
  category: string
  area_status: AreaStatus
  supports_event: boolean
  event_name: string | null
  pending_note: string | null
  maintenance_reason: string | null
  checklist_summary: string | null
  last_verified_on: string | null
  priority_rank: number
  checklist: HopeChecklistItem[]
}

export interface HopeHkTicket {
  name: string
  subject: string
  priority: string
  status: string
  room: string | null
  room_number: string
  description: string
  creation: string
}

export interface HopeLostItem {
  name: string
  item_description: string
  condition: "Found" | "Missing" | "Damaged"
  found_in_room: string | null
  room_number: string
  found_on: string
  found_by: string | null
  status: string
  notes: string | null
}

export interface HopeHkCommandCenter {
  date: string
  property: string
  can: {
    assign_staff: boolean
    report_defect: boolean
  }
  policies: {
    mandatory_checklist: boolean
    use_sla_timers: boolean
    direct_maintenance_reporting: boolean
    fo_only_ready_verification: boolean
  }
  counts: {
    total: number
    urgent_back_to_back: number
    fo_rejected: number
    dirty_total: number
    pending_fo_verify: number
    ready: number
    occupied: number
    maintenance: number
    area_total: number
    area_needs_clean: number
    area_pending_fo: number
    open_maintenance_tickets: number
    room_checks_open: number
  }
  room_checklist: HopeChecklistItem[]
  rooms: HopeHkRoom[]
  public_areas: HopeHkArea[]
  room_checks: {
    name: string
    room: string
    room_number: string
    reservation: string | null
    status: string
    assigned_to_user: string | null
    notes: string
  }[]
  maintenance_tickets: HopeHkTicket[]
  lost_and_found: HopeLostItem[]
  hk_staff: { user: string; full_name: string }[]
}

export const getHkCommandCenter = () =>
  call<HopeHkCommandCenter>("kamra.housekeeping_hope.hk_command_center", {
    property: getCurrentProperty(),
  })

export const submitHkRoomClean = (
  room: string,
  checked_items: string[],
  note?: string,
) =>
  call("kamra.housekeeping_hope.hk_submit_room_clean", {
    room,
    checked_items: JSON.stringify(checked_items),
    ...(note ? { note } : {}),
  })

export const submitHkAreaClean = (
  public_area: string,
  checked_items: string[],
  note?: string,
) =>
  call("kamra.housekeeping_hope.hk_submit_area_clean", {
    public_area,
    checked_items: JSON.stringify(checked_items),
    ...(note ? { note } : {}),
  })

export const reportHkDefect = (params: {
  subject: string
  description: string
  priority?: "Low" | "Medium" | "High" | "Urgent"
  room?: string
  public_area?: string
}) =>
  call<{ ok: boolean; ticket: string; subject: string }>(
    "kamra.housekeeping_hope.hk_report_defect",
    {
      property: getCurrentProperty(),
      ...params,
    },
  )

export const assignHkRoomStaff = (room: string, assignee: string) =>
  call("kamra.housekeeping_hope.hk_assign_room_staff", {
    property: getCurrentProperty(),
    room,
    assignee,
  })

export const logHkLostAndFound = (params: {
  item_description: string
  condition: "Found" | "Missing" | "Damaged"
  room?: string
  notes?: string
}) =>
  call("kamra.housekeeping_hope.hk_log_lost_and_found", {
    property: getCurrentProperty(),
    ...params,
  })
