import { call, getCurrentProperty } from "./api"

export type FloorCode = "B1" | "L1" | "L2" | "L3"

export interface FloorplanSlot {
  slot_id: string
  floor: FloorCode
  building: "Barat" | "Timur"
  row: "N" | "S"
  x0: number
  x1: number
  y0: number
  y1: number
  unit_type: "A" | "B" | "C"
  size_label: string
  grid_label: string
  code: string
  is_non_room: boolean
  non_room_label: string
  room: string | null
  room_number: string | null
  is_sample_room_number: number
  room_view: string
  room_type: string | null
  room_type_name: string
  room_type_code: string
  weekday_price: number
  weekend_price: number
  air_conditioning: string
  ac_custom: string
  status: "Ready" | "Occupied" | "Dirty" | "Pending FO" | "Maintenance" | "Non-Kamar"
  note: string
}

export interface FloorplanExtra {
  id: string
  floor: FloorCode
  building: string
  kind: "FACILITY" | "STAIR" | "BRIDGE" | "SHELL"
  x0: number
  x1: number
  y0: number
  y1: number
  label: string
}

export interface FloorplanRoomType {
  name: string
  room_type_name: string
  room_type_code: string
  base_price: number
  weekday_price: number
  weekend_price: number
  air_conditioning: string
  adults_capacity: number
  tax_percent: number
}

export interface FloorplanData {
  property: string
  can_edit: boolean
  floors: FloorCode[]
  slots: FloorplanSlot[]
  extras: FloorplanExtra[]
  room_types: FloorplanRoomType[]
  counts: {
    total_slots: number
    active_rooms: number
    non_room: number
    ac: number
    non_ac: number
    ready: number
    occupied: number
    dirty: number
    pending_fo: number
    maintenance: number
  }
  unassigned_rooms: { name: string; room_number: string; room_type: string }[]
}

export function getHopeFloorplan() {
  return call<FloorplanData>("kamra.floorplan_hope.floorplan_hope_overview", {
    property: getCurrentProperty(),
  })
}

export interface UpdateSlotPayload {
  slot_id: string
  is_non_room?: number
  non_room_label?: string
  room_type?: string
  room_number?: string
  ac_custom?: string
  note?: string
  room_view?: string
  assign_room?: string
}

export function updateFloorplanSlot(payload: UpdateSlotPayload) {
  return call<{ ok: boolean; slot_id: string; room: string | null; is_non_room: boolean }>(
    "kamra.floorplan_hope.floorplan_update_slot",
    { property: getCurrentProperty(), ...payload },
  )
}
