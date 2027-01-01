import { call } from "./api"

export interface MaintTicket {
  name: string
  subject: string
  priority: "Low" | "Medium" | "High" | "Urgent" | string
  status: "Open" | "In Progress" | "Resolved" | "Closed" | "Cancelled" | string
  source: string
  room: string | null
  room_number: string | null
  building: string
  floor: string
  room_hk_status: string | null
  room_occupancy: string | null
  public_area: string | null
  area_name: string | null
  area_status: string | null
  is_locked: boolean
  lock_requested: boolean
  lock_requested_by_name: string | null
  description: string
  resolution_note: string
  spareparts_used: string
  repair_cost: number
  vendor_name: string
  resolved_by_name: string | null
  resolved_on: string | null
  fo_verified_by_name: string | null
  fo_verified_on: string | null
  fo_verification_outcome: string
  reopened_count: number
  awaiting_fo_verify: boolean
  creation: string
}

export interface PreventiveSchedule {
  name: string
  schedule_name: string
  asset_category: string
  location_type: string
  public_area: string | null
  area_name: string | null
  building: string
  floor: string
  frequency_days: number
  next_due_date: string
  due_status: "OVERDUE" | "DUE_SOON" | "SCHEDULED" | string
  days_delta: number
  last_done_date: string | null
  last_done_by_name: string | null
  last_cost: number
  last_vendor: string
  checklist_notes: string
  last_notes: string
}

export interface MaintCommandCenterData {
  date: string
  property: string
  policies: {
    fo_only_lock_and_verify: boolean
    track_spareparts_cost_vendor: boolean
    preventive_enabled: boolean
  }
  can: {
    is_fo_approver: boolean
    work_tickets: boolean
    manage_schedules: boolean
  }
  counts: {
    open: number
    in_progress: number
    waiting_fo_verify: number
    lock_requests_pending: number
    closed_this_month: number
    total_cost_this_month: number
    rooms_in_maintenance: number
    areas_in_maintenance: number
    preventive_total: number
    preventive_overdue: number
    preventive_due_soon: number
  }
  tickets: MaintTicket[]
  locked_rooms: Array<{
    name: string
    room_number: string
    building: string
    floor: string
    notes: string
  }>
  locked_areas: Array<{
    name: string
    area_name: string
    area_status: string
    maintenance_reason: string
  }>
  preventive_schedules: PreventiveSchedule[]
  cost_summary: Array<{
    location: string
    tickets: number
    total_cost: number
  }>
  rooms_lookup: Array<{
    name: string
    room_number: string
    building: string
    floor: string
    housekeeping_status: string
    occupancy_status: string
  }>
  areas_lookup: Array<{
    name: string
    area_name: string
    area_status: string
  }>
  recent_logs: Array<{
    name: string
    target_type: string
    room_number: string | null
    area_name: string | null
    from_status: string
    to_status: string
    action_type: string
    reason: string
    actor_name: string
    logged_on: string
  }>
}

export function getMaintCommandCenter(property: string) {
  return call<MaintCommandCenterData>("kamra.maintenance_hope.maint_command_center", { property })
}

export function maintCreateTicket(args: {
  property: string
  subject: string
  description: string
  priority: string
  room?: string | null
  public_area?: string | null
  request_lock?: number
}) {
  return call<{ ok: boolean; ticket: string; subject: string; lock_requested: boolean }>(
    "kamra.maintenance_hope.maint_create_ticket",
    args,
  )
}

export function maintStartTicket(ticket: string, note?: string) {
  return call<{ ok: boolean; ticket: string; status: string }>(
    "kamra.maintenance_hope.maint_start_ticket",
    { ticket, note },
  )
}

export function maintRequestLock(ticket: string, reason?: string) {
  return call<{ ok: boolean; ticket: string; lock_requested: boolean }>(
    "kamra.maintenance_hope.maint_request_lock",
    { ticket, reason },
  )
}

export function maintFoApproveLock(ticket: string, reason?: string) {
  return call<{ ok: boolean; ticket: string }>(
    "kamra.maintenance_hope.maint_fo_approve_lock",
    { ticket, reason },
  )
}

export function maintCompleteTicket(args: {
  ticket: string
  resolution_note: string
  spareparts_used?: string
  repair_cost?: number
  vendor_name?: string
}) {
  return call<{ ok: boolean; ticket: string; status: string; repair_cost: number }>(
    "kamra.maintenance_hope.maint_complete_ticket",
    args,
  )
}

export function maintFoVerifyTicket(args: {
  ticket: string
  outcome: "Dirty" | "Ready" | "Reopened"
  note?: string
}) {
  return call<{ ok: boolean; ticket: string; status: string; outcome: string }>(
    "kamra.maintenance_hope.maint_fo_verify_ticket",
    args,
  )
}

export function maintCompletePreventive(args: {
  schedule: string
  notes?: string
  repair_cost?: number
  vendor_name?: string
  create_defect_ticket?: number
  defect_subject?: string
}) {
  return call<{
    ok: boolean
    schedule: string
    next_due_date: string
    last_cost: number
    spawned_ticket: string | null
  }>("kamra.maintenance_hope.maint_complete_preventive", args)
}

export function maintSavePreventiveSchedule(args: {
  property: string
  schedule_name: string
  asset_category: string
  location_type: string
  frequency_days: number
  next_due_date?: string
  public_area?: string | null
  building?: string
  floor?: string
  checklist_notes?: string
}) {
  return call<{ ok: boolean; schedule: string; next_due_date: string }>(
    "kamra.maintenance_hope.maint_save_preventive_schedule",
    args,
  )
}
