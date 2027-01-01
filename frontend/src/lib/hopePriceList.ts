import { call, getCurrentProperty } from "./api"

export interface PriceItem {
  group: string
  name: string
  weekday: number
  weekend: number
  unit: string
  note: string
}

export interface PriceListData {
  year: number
  pb1_percent: number
  items: PriceItem[]
  terms: string[]
  room_counts: Record<string, number>
}

export function getPriceList() {
  return call<PriceListData>("kamra.price_list_hope.hope_price_list_overview", {
    property: getCurrentProperty(),
  })
}
