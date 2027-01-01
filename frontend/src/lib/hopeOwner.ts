import { call, getCurrentProperty } from "./api"

export type OwnerPeriod = "today" | "7d" | "month"

export interface RoomGroupBucket {
  label: string
  total: number
  occupied: number
  ready: number
  dirty: number
  pending_fo: number
  maintenance: number
  occupancy_pct: number
}

export interface ExecutiveAlert {
  severity: "critical" | "warning" | "info" | string
  department: string
  route: string
  title: string
  detail: string
}

export interface OwnerExecutiveData {
  property: string
  date: string
  period: OwnerPeriod | string
  period_label: string
  from_date: string
  to_date: string
  occupancy: {
    total: number
    occupied: number
    ready: number
    dirty: number
    pending_fo: number
    maintenance: number
    occupancy_pct: number
    adr: number
    revpar: number
    arrivals_today: number
    departures_today: number
    in_house: number
    holds_active: number
    holds_overdue: number
    unpaid_arrivals_today: number
  }
  wings: RoomGroupBucket[]
  floors: RoomGroupBucket[]
  room_types: RoomGroupBucket[]
  views: RoomGroupBucket[]
  finance: {
    gross_revenue: number
    room_revenue: number
    fnb_revenue: number
    other_revenue: number
    pb1_tax: number
    pb1_rate_pct: number
    service_charge_pct: number
    allowances_total: number
    allowance_count: number
    void_count: number
    collections_total: number
    refunds_total: number
    collections_by_mode: Array<{ mode: string; total: number }>
    open_guest_balance: number
    ota_receivables: number
  }
  channels: Array<{ channel: string; bookings: number; revenue: number }>
  public_areas: Array<{
    name: string
    area_name: string
    category: string
    area_status: string
    event_name: string | null
    pending_note: string | null
    maintenance_reason: string | null
    last_verified_on: string | null
  }>
  departments: {
    housekeeping: {
      dirty_rooms: number
      urgent_b2b: number
      pending_fo_rooms: number
      areas_needs_clean: number
      areas_pending_fo: number
      lost_found_open: number
    }
    maintenance: {
      open_tickets: number
      lock_requests: number
      waiting_fo_verify: number
      locked_rooms: number
      locked_areas: number
      cost_mtd: number
      preventive_overdue: number
      preventive_due_soon: number
    }
  }
  alerts: ExecutiveAlert[]
  audit_logs: Array<{
    name: string
    department: string
    target: string
    transition: string
    reason: string
    actor: string
    logged_on: string
  }>
}

export function getOwnerExecutiveDashboard(period: OwnerPeriod = "today") {
  return call<OwnerExecutiveData>("kamra.owner_hope.owner_executive_dashboard", {
    property: getCurrentProperty(),
    period,
  })
}
