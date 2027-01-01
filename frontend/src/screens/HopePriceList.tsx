/* The Hope Heritage — Daftar Harga 2027 (/kamra/price-list-hope). Read-only. */

import { useEffect, useState } from "react"

import { Card } from "../components/ui/card"
import { getPriceList, type PriceListData } from "../lib/hopePriceList"
import { serverError } from "../lib/resource"

const IDR = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 })

export default function HopePriceList() {
  const [data, setData] = useState<PriceListData | null>(null)
  const [error, setError] = useState("")

  useEffect(() => {
    getPriceList().then(setData).catch((e) => setError(serverError(e)))
  }, [])

  if (error) return <div className="p-6 text-sm text-rose-700">{error}</div>
  if (!data) return <div className="p-6 text-sm text-slate-500">Memuat daftar harga…</div>

  const groups = Array.from(new Set(data.items.map((i) => i.group)))
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <div>
        <h1 className="text-xl font-semibold">Daftar Harga {data.year} — The Hope Heritage</h1>
        <p className="text-sm text-slate-500">
          Harga belum termasuk PB1 {data.pb1_percent}%. Weekday Senin–Kamis; Weekend Jumat–Minggu &amp; hari libur.
        </p>
      </div>
      {groups.map((g) => (
        <Card key={g} className="overflow-x-auto p-0">
          <div className="border-b bg-slate-50 px-4 py-2 text-sm font-semibold">{g}</div>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2">Item</th>
                <th className="px-2 py-2">Satuan</th>
                <th className="px-2 py-2 text-right">Weekday</th>
                <th className="px-2 py-2 text-right">Weekend</th>
                <th className="px-4 py-2">Keterangan</th>
              </tr>
            </thead>
            <tbody>
              {data.items
                .filter((i) => i.group === g)
                .map((i) => (
                  <tr key={i.name} className="border-t">
                    <td className="px-4 py-2 font-medium">
                      {i.name}
                      {g === "Kamar" && data.room_counts[i.name] !== undefined
                        ? ` (${data.room_counts[i.name]} kamar)`
                        : ""}
                    </td>
                    <td className="px-2 py-2">{i.unit}</td>
                    <td className="px-2 py-2 text-right">{IDR.format(i.weekday)}</td>
                    <td className="px-2 py-2 text-right">{IDR.format(i.weekend)}</td>
                    <td className="px-4 py-2 text-xs text-slate-500">{i.note}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Card>
      ))}
      <Card className="p-4">
        <div className="mb-1 text-sm font-semibold">Syarat &amp; Ketentuan</div>
        <ul className="list-disc pl-5 text-sm text-slate-600">
          {data.terms.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </Card>
    </div>
  )
}
