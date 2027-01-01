/* The Hope Heritage — Master Price List 2027 (/kamra/price-list-hope).
   Matches the official "Perbandingan Tarif Master Price List (2026 vs 2027)"
   brochure with optional +10% PB1 preview and A4 print support. */

import { useEffect, useState } from "react"
import { Printer } from "lucide-react"

import { Button } from "../components/ui/button"
import { Card } from "../components/ui/card"
import { getPriceList, type PriceItem, type PriceListData } from "../lib/hopePriceList"
import { serverError } from "../lib/resource"

const IDR = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
})

function fmt(amount: number, withPb1: boolean, pb1Pct: number): string {
  const val = withPb1 ? Math.round(amount * (1 + pb1Pct / 100)) : amount
  return IDR.format(val)
}

function renderTarif2026(item: PriceItem): string {
  if (item.price_2026 === null || item.price_2026 === undefined) return "— (Baru)"
  if (item.price_2026 === 0) return "Rp0 (Free)"
  return IDR.format(item.price_2026)
}

export default function HopePriceList() {
  const [data, setData] = useState<PriceListData | null>(null)
  const [error, setError] = useState("")
  const [includePb1, setIncludePb1] = useState(false)

  useEffect(() => {
    getPriceList().then(setData).catch((e) => setError(serverError(e)))
  }, [])

  if (error) return <div className="p-6 text-sm text-rose-700">{error}</div>
  if (!data) return <div className="p-6 text-sm text-slate-500">Memuat daftar harga…</div>

  const groups = Array.from(new Set(data.items.map((i) => i.group)))

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-200 bg-gradient-to-r from-amber-50/80 via-white to-emerald-50/80 p-4">
        <div>
          <h1 className="text-xl font-bold text-emerald-950">
            Master Price List {data.year} (2026 vs {data.year}) — {data.hotel.name}
          </h1>
          <p className="text-xs text-slate-600">
            {data.hotel.address} · Kontak: {data.hotel.phone} · {data.hotel.website}
          </p>
          <p className="mt-1 text-xs font-medium text-amber-900">
            {includePb1
              ? `Menampilkan simulasi TOTAL TERMASUK PB1 ${data.pb1_percent}% (otomatis di Nota).`
              : `Harga dasar BELUM termasuk PB1 ${data.pb1_percent}%. Weekday: Senin–Kamis · Weekend: Jumat–Minggu & Hari Libur.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={() => setIncludePb1((v) => !v)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              includePb1
                ? "border-emerald-600 bg-emerald-600 text-white"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {includePb1 ? `Mode: Termasuk PB1 ${data.pb1_percent}%` : `Lihat +PB1 ${data.pb1_percent}%`}
          </button>
          <Button
            type="button"
            variant="outline"
            className="h-8 gap-1.5 text-xs"
            onClick={() => window.print()}
          >
            <Printer className="h-3.5 w-3.5" />
            Cetak Daftar Harga
          </Button>
        </div>
      </div>

      {groups.map((g) => (
        <Card key={g} className="overflow-x-auto p-0">
          <div className="border-b bg-emerald-900 px-4 py-2 text-sm font-semibold text-white">
            {g}
          </div>
          <table className="w-full text-sm">
            <thead className="bg-amber-50/70 text-left text-xs text-slate-600">
              <tr>
                <th className="w-10 px-3 py-2 text-center">No.</th>
                <th className="px-3 py-2">Produk / Layanan / Paket</th>
                <th className="px-2 py-2">Satuan</th>
                <th className="px-2 py-2 text-right">Tarif 2026</th>
                <th className="px-3 py-2 text-right">
                  {includePb1 ? `Tarif ${data.year} (+PB1 ${data.pb1_percent}%)` : `Tarif ${data.year} (Baru)`}
                </th>
                <th className="px-2 py-2 text-center">Perubahan</th>
                <th className="px-3 py-2">Keterangan Utama &amp; Aturan {data.year}</th>
              </tr>
            </thead>
            <tbody>
              {data.items
                .filter((i) => i.group === g)
                .map((i) => {
                  const hasDiffWeekend = i.weekend !== i.weekday
                  const roomCount = data.room_counts[i.room_type_name]
                  return (
                    <tr key={i.no} className="border-t align-top">
                      <td className="px-3 py-2.5 text-center text-xs font-semibold text-slate-500">
                        {i.no}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-900">
                        {i.name}
                        {g === "Rooms (Kamar)" && roomCount !== undefined && (
                          <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-normal text-slate-600">
                            {roomCount} unit di sistem
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-xs text-slate-600">
                        {i.unit}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right text-xs text-slate-500 tabular-nums">
                        {renderTarif2026(i)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold text-emerald-950 tabular-nums">
                        {i.package_3h ? (
                          <div className="space-y-0.5">
                            <div>{fmt(i.weekday, includePb1, data.pb1_percent)} / jam</div>
                            <div className="text-xs text-emerald-700">
                              {fmt(i.package_3h, includePb1, data.pb1_percent)} / Paket 3 Jam
                            </div>
                          </div>
                        ) : hasDiffWeekend ? (
                          <div className="space-y-0.5">
                            <div>
                              <span className="mr-1 text-[11px] font-normal text-slate-500">Weekday</span>
                              {fmt(i.weekday, includePb1, data.pb1_percent)}
                            </div>
                            <div className="text-amber-900">
                              <span className="mr-1 text-[11px] font-normal text-amber-700">Weekend</span>
                              {fmt(i.weekend, includePb1, data.pb1_percent)}
                            </div>
                          </div>
                        ) : (
                          fmt(i.weekday, includePb1, data.pb1_percent)
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-center text-[11px] font-medium text-slate-700">
                        {i.change || "—"}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">{i.note}</td>
                    </tr>
                  )
                })}
            </tbody>
          </table>
        </Card>
      ))}

      <Card className="border-emerald-800 bg-emerald-950 p-4 text-emerald-50">
        <div className="mb-2 text-sm font-bold tracking-wide text-amber-300">
          SYARAT &amp; KETENTUAN UMUM {data.year}
        </div>
        <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-emerald-50/95">
          {data.terms.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </Card>
    </div>
  )
}
