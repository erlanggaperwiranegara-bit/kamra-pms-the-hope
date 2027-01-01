import { call, getCurrentProperty } from "./api"

export interface PriceItem {
  no: number
  group: string
  name: string
  room_type_name: string
  price_2026: number | null
  weekday: number
  weekend: number
  package_3h: number | null
  change: string
  unit: string
  note: string
}

export interface PriceListData {
  year: number
  pb1_percent: number
  hotel: {
    name: string
    address: string
    phone: string
    website: string
  }
  items: PriceItem[]
  terms: string[]
  room_counts: Record<string, number>
}

export function getPriceList() {
  return call<PriceListData>("kamra.price_list_hope.hope_price_list_overview", {
    property: getCurrentProperty(),
  })
}
