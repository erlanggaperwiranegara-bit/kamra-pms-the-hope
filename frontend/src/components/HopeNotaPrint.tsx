/* Dual-format Printable Receipt & Tax Invoice for The Hope Heritage:
   1. Nota Resmi A4 (formal hotel invoice / PDF for guests & corporate)
   2. Nota 3 Rangkap (Dot-Matrix Continuous Form 3-Ply NCR: Putih=Tamu,
      Merah/Pink=Front Office/Kasir, Kuning=Accounting — high-contrast
      monochrome layout with zero dark fills for crisp 3-ply carbon impact). */

import { useState } from "react"
import { FileText, Layers, MessageCircle, Printer, Receipt, X } from "lucide-react"
import type { HopeNotaData } from "../lib/hopeFinance"
import { buildWaReceiptUrl } from "../lib/hopeOps"
import { Button } from "./ui/button"
import { cn } from "../lib/utils"

export type NotaFormat = "a4" | "3ply" | "thermal58" | "thermal80"

function rp(n: number): string {
  return `Rp ${Math.round(n || 0).toLocaleString("id-ID")}`
}

function esc(s: unknown): string {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

function safeSig(sig?: string): string {
  return sig && /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(sig) ? sig : ""
}

function buildThermalHtml(nota: HopeNotaData, widthMm: 58 | 80): string {
  const reg = nota.registration
  const roomDisplay =
    reg?.group_rooms && reg.group_rooms.length > 1
      ? reg.group_rooms.join(", ")
      : nota.stay.room_number
  const lines = nota.lines
    .map(
      (l) => `
      <div class="row"><span>${esc(l.description)}</span><span class="num">${rp(l.total)}</span></div>`,
    )
    .join("")
  const pays = nota.payments
    .map(
      (p) => `
      <div class="row"><span>${esc(p.mode)}${p.invoice_no ? ` (${esc(p.invoice_no)})` : ""}${p.is_refund ? " (REFUND)" : ""}</span><span class="num">${rp(p.amount)}</span></div>`,
    )
    .join("")
  return `<!DOCTYPE html>
<html lang="id"><head><meta charset="utf-8" /><title>Thermal ${esc(nota.document.invoice_number)}</title>
<style>
  @page { size: ${widthMm}mm auto; margin: 2mm; }
  body { width: ${widthMm - 4}mm; margin: 0 auto; font-family: "Courier New", monospace; font-size: ${widthMm === 58 ? "9.5px" : "11px"}; line-height: 1.3; color: #000; background: #fff; }
  .c { text-align: center; } .b { font-weight: 700; } .hr { border-top: 1px dashed #000; margin: 4px 0; }
  .row { display: flex; justify-content: space-between; gap: 4px; } .num { white-space: nowrap; }
  .stamp { border: 1.5px solid #000; display: inline-block; padding: 1px 6px; margin-top: 4px; font-weight: 700; }
</style></head><body>
  <div class="c b">${esc(nota.hotel.name)}</div>
  <div class="c">${esc(nota.hotel.address)}</div>
  <div class="c">Telp: ${esc(nota.hotel.phone)}</div>
  <div class="hr"></div>
  <div>Nota: ${esc(nota.document.invoice_number)}</div>
  <div>Kode: ${esc(nota.stay.reservation || "-")}</div>
  <div>Tgl : ${esc(nota.document.printed_at)}</div>
  <div>FO  : ${esc(nota.document.operator_name)}</div>
  <div class="hr"></div>
  <div>Tamu : ${esc(nota.stay.guest_name)}</div>
  <div>Kamar: ${esc(roomDisplay)} (${esc(nota.stay.room_type_name)})</div>
  <div>Stay : ${esc(nota.stay.check_in_date)} s/d ${esc(nota.stay.check_out_date)} (${nota.stay.nights} mlm)</div>
  <div class="hr"></div>
  ${lines || `<div>Tarif kamar (OTA Prepaid)</div>`}
  <div class="hr"></div>
  <div class="row"><span>Subtotal (DPP)</span><span class="num">${rp(nota.totals.subtotal)}</span></div>
  <div class="row"><span>PB1 (${nota.totals.pb1_rate}%)</span><span class="num">${rp(nota.totals.pb1_amount)}</span></div>
  <div class="row b"><span>TOTAL</span><span class="num">${rp(nota.totals.grand_total)}</span></div>
  <div class="hr"></div>
  ${pays || `<div>Belum ada pembayaran.</div>`}
  <div class="row"><span>Dibayar</span><span class="num">${rp(nota.totals.paid_total)}</span></div>
  <div class="row b"><span>SISA</span><span class="num">${rp(nota.totals.remaining)}</span></div>
  <div class="c"><span class="stamp">${esc(nota.document.status_stamp)}</span></div>
  <div class="hr"></div>
  <div class="c">${esc(nota.hotel.footer)}</div>
</body></html>`
}

function buildPrintHtml(nota: HopeNotaData, format: NotaFormat): string {
  if (format === "thermal58") return buildThermalHtml(nota, 58)
  if (format === "thermal80") return buildThermalHtml(nota, 80)
  const is3Ply = format === "3ply"
  const reg = nota.registration
  const sigSrc = safeSig(reg?.signature)
  const roomDisplay =
    reg?.group_rooms && reg.group_rooms.length > 1
      ? reg.group_rooms.join(", ")
      : nota.stay.room_number
  const rowsHtml = nota.lines.length
    ? nota.lines
        .map(
          (l, idx) => `
          <tr>
            <td class="num">${idx + 1}</td>
            <td>${esc(l.posting_date)}</td>
            <td>${esc(l.description)}</td>
            <td class="num">${l.qty}</td>
            <td class="num">${rp(l.amount)}</td>
            <td class="num">${l.pb1_rate ? `${l.pb1_rate}%` : "0%"}</td>
            <td class="num bold">${rp(l.total)}</td>
          </tr>`,
        )
        .join("")
    : `<tr><td colspan="7" class="center">${
        nota.document.hide_ota_room_rate
          ? "Tarif kamar telah dilunasi melalui OTA (Settled by OTA) — Tidak ada biaya ekstra."
          : "Belum ada baris tagihan."
      }</td></tr>`

  const payHtml = nota.payments.length
    ? nota.payments
        .map(
          (p) => `
          <tr>
            <td>${esc(p.posting_date)}</td>
            <td>${esc(p.mode)}${p.is_refund ? " (REFUND)" : ""}</td>
            <td>${p.invoice_no ? `<strong>${esc(p.invoice_no)}</strong> · ` : ""}${esc(p.reference || p.payment_kind)}</td>
            <td class="num bold">${rp(p.amount)}</td>
          </tr>`,
        )
        .join("")
    : `<tr><td colspan="4" class="center">${
        nota.stay.ota_prepaid
          ? `Dibayar di muka via ${esc(nota.stay.channel)} (${esc(nota.stay.ota_ref || "OTA Prepaid")})`
          : "Belum ada pembayaran tercatat."
      }</td></tr>`

  const regCardHtml =
    reg && (reg.id_number || reg.terms_accepted || sigSrc)
      ? `<div style="margin-top:12px;border:1px ${is3Ply ? "dashed #000" : "solid #d4d4d8"};border-radius:${is3Ply ? "0" : "8px"};padding:8px 10px;font-size:${is3Ply ? "10px" : "11px"};">
          <div style="font-weight:700;text-transform:uppercase;margin-bottom:4px;">Kartu Registrasi Tamu</div>
          <div>Identitas: <strong>${esc(reg.id_type || "-")}</strong> · No. <strong>${esc(reg.id_number || "-")}</strong></div>
          <div>Syarat &amp; Ketentuan (CI 14:00 / CO 12:00, bebas rokok &amp; tanggung jawab fasilitas): <strong>${reg.terms_accepted ? "Disetujui" : "Belum dicentang"}</strong>${reg.terms_accepted_on ? ` (${esc(reg.terms_accepted_on)})` : ""}</div>
          ${reg.signature_source ? `<div>Sumber TTD: ${esc(reg.signature_source)}</div>` : ""}
        </div>`
      : ""

  const plyLegend = nota.ply_legend
    .map((p) => `Rangkap ${p.ply} (${esc(p.color)}): ${esc(p.recipient)}`)
    .join("  |  ")

  const pageCss = is3Ply
    ? `
      @page { size: 215mm 140mm; margin: 6mm 8mm; }
      body {
        font-family: "Courier New", Courier, monospace;
        font-size: 11px;
        line-height: 1.35;
        color: #000000;
        background: #ffffff;
        margin: 0;
        padding: 0;
      }
      .sheet { width: 100%; border: 1px dashed #000; padding: 8px 10px; box-sizing: border-box; }
      .header { display: flex; justify-content: space-between; border-bottom: 2px double #000; padding-bottom: 6px; margin-bottom: 6px; }
      .title { font-size: 15px; font-weight: 700; letter-spacing: 0.5px; }
      .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 16px; margin-bottom: 6px; font-size: 10.5px; }
      table { width: 100%; border-collapse: collapse; margin-top: 4px; font-size: 10.5px; }
      th, td { border-top: 1px dashed #000; border-bottom: 1px dashed #000; padding: 3px 4px; text-align: left; }
      th { font-weight: 700; text-transform: uppercase; background: transparent; }
      .totals { margin-top: 6px; display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
      .totals-box { width: 250px; border: 1px dashed #000; padding: 5px 8px; }
      .totals-row { display: flex; justify-content: space-between; margin: 2px 0; }
      .totals-row.grand { border-top: 1px solid #000; padding-top: 3px; font-weight: 700; font-size: 12px; }
      .stamp { display: inline-block; border: 2px solid #000; padding: 2px 8px; font-weight: 700; letter-spacing: 1px; margin-top: 4px; }
      .sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 12px; text-align: center; font-size: 10.5px; }
      .sig-space { height: 42px; display: flex; align-items: flex-end; justify-content: center; }
      .sig-line { margin-top: 4px; border-top: 1px solid #000; padding-top: 2px; }
      .ply-bar { margin-top: 8px; border-top: 1px dashed #000; padding-top: 4px; font-size: 9.5px; text-align: center; font-weight: 700; }
    `
    : `
      @page { size: A4; margin: 14mm 14mm; }
      body {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
        font-size: 12px;
        line-height: 1.5;
        color: #18181b;
        background: #ffffff;
        margin: 0;
        padding: 0;
      }
      .sheet { width: 100%; }
      .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f6b54; padding-bottom: 12px; margin-bottom: 14px; }
      .title { font-size: 20px; font-weight: 700; color: #0f6b54; }
      .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 24px; margin-bottom: 14px; padding: 10px 12px; border: 1px solid #e4e4e7; border-radius: 8px; }
      table { width: 100%; border-collapse: collapse; margin-top: 8px; }
      th, td { border-bottom: 1px solid #e4e4e7; padding: 7px 8px; text-align: left; }
      th { background: #f4f4f5; font-size: 11px; text-transform: uppercase; letter-spacing: 0.4px; }
      .totals { margin-top: 16px; display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; }
      .totals-box { width: 300px; border: 1px solid #d4d4d8; border-radius: 8px; padding: 10px 12px; }
      .totals-row { display: flex; justify-content: space-between; margin: 4px 0; }
      .totals-row.grand { border-top: 1px solid #18181b; padding-top: 6px; margin-top: 6px; font-weight: 700; font-size: 14px; }
      .stamp { display: inline-block; border: 2px solid #0f6b54; color: #0f6b54; padding: 3px 12px; border-radius: 6px; font-weight: 700; letter-spacing: 1px; margin-top: 6px; }
      .sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 24px; text-align: center; }
      .sig-space { height: 58px; display: flex; align-items: flex-end; justify-content: center; }
      .sig-line { margin-top: 4px; border-top: 1px solid #71717a; padding-top: 4px; }
      .ply-bar { margin-top: 16px; border-top: 1px solid #e4e4e7; padding-top: 8px; font-size: 10.5px; color: #52525b; text-align: center; }
    `

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>Nota ${esc(nota.document.invoice_number)} — ${esc(nota.hotel.name)}</title>
  <style>
    ${pageCss}
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .muted { color: ${is3Ply ? "#000" : "#52525b"}; font-size: ${is3Ply ? "10px" : "11px"}; }
    .section-title { margin-top: 10px; font-weight: 700; font-size: ${is3Ply ? "10.5px" : "12px"}; text-transform: uppercase; }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div>
        <div class="title">${esc(nota.hotel.name)}</div>
        <div class="muted">${esc(nota.hotel.address)} · Telp: ${esc(nota.hotel.phone)}${nota.hotel.website ? ` · ${esc(nota.hotel.website)}` : ""}</div>
        <div class="muted">NPWP: ${esc(nota.hotel.npwp)}</div>
      </div>
      <div style="text-align:right">
        <div class="bold" style="font-size:${is3Ply ? "13px" : "16px"}">${is3Ply ? "NOTA TRANSAKSI (3 RANGKAP)" : "NOTA RESMI / TAX INVOICE"}</div>
        <div class="muted">No. Faktur: <strong>${esc(nota.document.invoice_number)}</strong></div>
        <div class="muted">Cetak: ${esc(nota.document.printed_at)}</div>
        <div class="stamp">${esc(nota.document.status_stamp)}</div>
      </div>
    </div>

    <div class="meta-grid">
      <div>
        <div>Nama Tamu: <strong>${esc(nota.stay.guest_name)}</strong></div>
        <div>Kode Booking: <strong>${esc(nota.stay.reservation || "-")}</strong></div>
        <div>Kanal: <strong>${esc(nota.stay.channel)}</strong>${nota.stay.ota_ref ? ` (${esc(nota.stay.ota_ref)})` : ""}</div>
      </div>
      <div>
        <div>Kamar: <strong>${esc(roomDisplay)}</strong>${nota.stay.room_type_name ? ` — ${esc(nota.stay.room_type_name)}` : ""}</div>
        <div>Check-In / Out: <strong>${esc(nota.stay.check_in_date)} → ${esc(nota.stay.check_out_date)}</strong> (${nota.stay.nights} mlm)</div>
        <div>Petugas FO/Kasir: <strong>${esc(nota.document.operator_name)}</strong></div>
      </div>
    </div>

    <div class="section-title">Rincian Tagihan</div>
    <table>
      <thead>
        <tr>
          <th class="num" style="width:28px">No</th>
          <th style="width:82px">Tanggal</th>
          <th>Keterangan</th>
          <th class="num" style="width:36px">Qty</th>
          <th class="num" style="width:95px">Subtotal</th>
          <th class="num" style="width:52px">PB1</th>
          <th class="num" style="width:100px">Jumlah</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>

    <div class="totals">
      <div style="flex:1">
        <div class="section-title" style="margin-top:0">Riwayat Pembayaran</div>
        <table>
          <thead>
            <tr>
              <th>Tanggal</th>
              <th>Metode</th>
              <th>No. Nota / Referensi</th>
              <th class="num">Nominal</th>
            </tr>
          </thead>
          <tbody>${payHtml}</tbody>
        </table>
      </div>
      <div class="totals-box">
        <div class="totals-row"><span>Subtotal (DPP)</span><span class="num">${rp(nota.totals.subtotal)}</span></div>
        <div class="totals-row"><span>PB1 Pajak Hotel (${nota.totals.pb1_rate}%)</span><span class="num">${rp(nota.totals.pb1_amount)}</span></div>
        <div class="totals-row grand"><span>GRAND TOTAL</span><span class="num">${rp(nota.totals.grand_total)}</span></div>
        <div class="totals-row"><span>Telah Dibayar</span><span class="num">${rp(nota.totals.paid_total)}</span></div>
        <div class="totals-row bold"><span>Sisa Tagihan</span><span class="num">${rp(nota.totals.remaining)}</span></div>
      </div>
    </div>

    ${regCardHtml}

    <div class="sigs">
      <div>
        <div>Tamu / Guest</div>
        <div class="sig-space">${sigSrc ? `<img src="${sigSrc}" alt="TTD Tamu" style="max-height:54px;max-width:190px;object-fit:contain;" />` : ""}</div>
        <div class="sig-line">${esc(nota.stay.guest_name)}</div>
      </div>
      <div>
        <div>Front Office / Kasir</div>
        <div class="sig-space"></div>
        <div class="sig-line">${esc(nota.document.operator_name)}</div>
      </div>
    </div>

    <div class="ply-bar">
      ${is3Ply ? plyLegend : esc(nota.hotel.footer)}
    </div>
  </div>
</body>
</html>`
}

export default function HopeNotaPrint(props: {
  nota: HopeNotaData
  hideOtaRate: boolean
  onToggleHideOtaRate: (next: boolean) => void
  onClose: () => void
}) {
  const { nota, hideOtaRate, onToggleHideOtaRate, onClose } = props
  const [format, setFormat] = useState<NotaFormat>("a4")

  const handlePrint = () => {
    const win = window.open("", "_blank", "width=920,height=720")
    if (!win) {
      window.print()
      return
    }
    win.document.open()
    win.document.write(buildPrintHtml(nota, format))
    win.document.close()
    win.focus()
    setTimeout(() => {
      win.print()
    }, 250)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setFormat("a4")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors",
                format === "a4"
                  ? "bg-brand-600 text-white shadow-sm"
                  : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100",
              )}
            >
              <FileText className="size-4" />
              Nota Resmi A4 / PDF
            </button>
            <button
              type="button"
              onClick={() => setFormat("thermal58")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors",
                format === "thermal58"
                  ? "bg-teal-700 text-white shadow-sm"
                  : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100",
              )}
            >
              <Receipt className="size-3.5" />
              Thermal 58mm
            </button>
            <button
              type="button"
              onClick={() => setFormat("thermal80")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors",
                format === "thermal80"
                  ? "bg-teal-700 text-white shadow-sm"
                  : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100",
              )}
            >
              <Receipt className="size-3.5" />
              Thermal 80mm
            </button>
            <button
              type="button"
              onClick={() => setFormat("3ply")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors",
                format === "3ply"
                  ? "bg-zinc-900 text-white shadow-sm"
                  : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100",
              )}
            >
              <Layers className="size-4" />
              3 Rangkap NCR
            </button>
            {nota.stay.ota_prepaid && (
              <label className="ms-2 inline-flex cursor-pointer items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-medium text-sky-900">
                <input
                  type="checkbox"
                  checked={hideOtaRate}
                  onChange={(e) => onToggleHideOtaRate(e.target.checked)}
                />
                Sembunyikan tarif kamar OTA (Nota Ekstra saja)
              </label>
            )}
          </div>

          <div className="flex items-center gap-2">
            {(() => {
              const wa = buildWaReceiptUrl({
                phone: nota.stay.guest_phone,
                hotelName: nota.hotel.name,
                reservation: nota.stay.reservation || nota.document.invoice_number,
                invoiceNo: nota.document.invoice_number,
                guestName: nota.stay.guest_name,
                roomNumber: nota.stay.room_number,
                roomTypeName: nota.stay.room_type_name,
                checkIn: nota.stay.check_in_date,
                checkOut: nota.stay.check_out_date,
                total: nota.totals.grand_total,
                paid: nota.totals.paid_total,
                remaining: nota.totals.remaining,
                statusLabel: nota.document.status_stamp,
              })
              return wa ? (
                <a
                  href={wa}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <MessageCircle className="size-4" />
                  WA
                </a>
              ) : null
            })()}
            <Button onClick={handlePrint} className="bg-brand-600 text-xs text-white hover:bg-brand-700">
              <Printer className="size-4" />
              {format === "thermal58"
                ? "Print 58mm"
                : format === "thermal80"
                  ? "Print 80mm"
                  : format === "3ply"
                    ? "Print 3 Rangkap"
                    : "Print / PDF A4"}
            </Button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup preview nota"
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-200"
            >
              <X className="size-5" />
            </button>
          </div>
        </div>

        {/* Live Paper Preview */}
        <div className="flex-1 overflow-y-auto bg-zinc-200/70 p-5">
          {format === "3ply" && (
            <div className="mx-auto mb-3 max-w-[780px] rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-950">
              <strong>Mode Printer 3 Rangkap (Continuous Form NCR / Dot-Matrix Epson LX-310 / LQ-310):</strong>{" "}
              Desain monokrom hitam-putih tanpa blok warna gelap agar ketukan jarum printer tembus tajam ke semua rangkap (<strong>Putih: Tamu</strong> · <strong>Merah: FO/Kasir</strong> · <strong>Kuning: Accounting</strong>).
            </div>
          )}

          <div
            className={cn(
              "mx-auto bg-white shadow-md",
              format === "3ply"
                ? "max-w-[780px] border-2 border-dashed border-zinc-800 p-6 font-mono text-xs text-black"
                : "max-w-[780px] rounded-xl border border-zinc-200 p-8 text-sm text-zinc-900",
            )}
          >
            {/* Header */}
            <div
              className={cn(
                "flex flex-wrap items-start justify-between gap-4 pb-4",
                format === "3ply"
                  ? "border-b-2 border-double border-black"
                  : "border-b-2 border-brand-600",
              )}
            >
              <div>
                <h2
                  className={cn(
                    "font-bold",
                    format === "3ply" ? "text-base uppercase" : "text-2xl text-brand-700",
                  )}
                >
                  {nota.hotel.name}
                </h2>
                <p className="text-xs opacity-80">
                  {nota.hotel.address} · Telp: {nota.hotel.phone}
                  {nota.hotel.website ? ` · ${nota.hotel.website}` : ""}
                </p>
                <p className="text-xs opacity-80">NPWP: {nota.hotel.npwp}</p>
              </div>
              <div className="text-end">
                <p className="font-bold">
                  {format === "3ply"
                    ? "NOTA TRANSAKSI (3 RANGKAP)"
                    : "NOTA RESMI / TAX INVOICE"}
                </p>
                <p className="text-xs">
                  No. Faktur: <strong>{nota.document.invoice_number}</strong>
                </p>
                <p className="text-xs opacity-75">Cetak: {nota.document.printed_at}</p>
                <span
                  className={cn(
                    "mt-1.5 inline-block border-2 px-3 py-0.5 text-xs font-bold tracking-wider",
                    format === "3ply"
                      ? "border-black text-black"
                      : nota.document.status_stamp === "BELUM LUNAS"
                        ? "rounded-md border-rose-600 text-rose-700"
                        : "rounded-md border-emerald-600 text-emerald-700",
                  )}
                >
                  {nota.document.status_stamp}
                </span>
              </div>
            </div>

            {/* Stay & Guest Meta */}
            <div
              className={cn(
                "mt-4 grid gap-2 text-xs sm:grid-cols-2",
                format === "a4" && "rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5",
              )}
            >
              <div className="space-y-0.5">
                <p>
                  Nama Tamu: <strong>{nota.stay.guest_name}</strong>
                </p>
                <p>
                  Kode Booking: <strong>{nota.stay.reservation || "-"}</strong>
                </p>
                <p>
                  Kanal: <strong>{nota.stay.channel}</strong>
                  {nota.stay.ota_ref ? ` (${nota.stay.ota_ref})` : ""}
                </p>
              </div>
              <div className="space-y-0.5">
                <p>
                  Kamar:{" "}
                  <strong>
                    {nota.registration?.group_rooms && nota.registration.group_rooms.length > 1
                      ? nota.registration.group_rooms.join(", ")
                      : nota.stay.room_number}
                  </strong>{" "}
                  {nota.stay.room_type_name ? `— ${nota.stay.room_type_name}` : ""}
                </p>
                <p>
                  Check-In / Out:{" "}
                  <strong>
                    {nota.stay.check_in_date} → {nota.stay.check_out_date}
                  </strong>{" "}
                  ({nota.stay.nights} mlm)
                </p>
                <p>
                  Petugas Kasir/FO: <strong>{nota.document.operator_name}</strong>
                </p>
              </div>
            </div>

            {/* Charges Table */}
            <table className="mt-4 w-full border-collapse text-xs">
              <thead>
                <tr
                  className={cn(
                    format === "3ply"
                      ? "border-y border-dashed border-black"
                      : "border-y border-zinc-200 bg-zinc-100 text-zinc-700",
                  )}
                >
                  <th className="px-2 py-2 text-end">No</th>
                  <th className="px-2 py-2 text-start">Tanggal</th>
                  <th className="px-2 py-2 text-start">Keterangan</th>
                  <th className="px-2 py-2 text-end">Qty</th>
                  <th className="px-2 py-2 text-end">Subtotal</th>
                  <th className="px-2 py-2 text-end">PB1</th>
                  <th className="px-2 py-2 text-end">Jumlah</th>
                </tr>
              </thead>
              <tbody>
                {nota.lines.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-4 text-center opacity-75">
                      {nota.document.hide_ota_room_rate
                        ? "Tarif kamar sudah dibayar melalui OTA (Settled by OTA) — Tidak ada biaya ekstra."
                        : "Belum ada baris tagihan."}
                    </td>
                  </tr>
                ) : (
                  nota.lines.map((l, idx) => (
                    <tr
                      key={l.row}
                      className={cn(
                        format === "3ply"
                          ? "border-b border-dashed border-black/60"
                          : "border-b border-zinc-100",
                      )}
                    >
                      <td className="px-2 py-1.5 text-end">{idx + 1}</td>
                      <td className="px-2 py-1.5">{l.posting_date}</td>
                      <td className="px-2 py-1.5">{l.description}</td>
                      <td className="px-2 py-1.5 text-end">{l.qty}</td>
                      <td className="px-2 py-1.5 text-end tabular-nums">{rp(l.amount)}</td>
                      <td className="px-2 py-1.5 text-end">{l.pb1_rate}%</td>
                      <td className="px-2 py-1.5 text-end font-bold tabular-nums">
                        {rp(l.total)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>

            {/* Payments + Totals */}
            <div className="mt-4 grid gap-4 sm:grid-cols-5">
              <div className="sm:col-span-3">
                <p className="mb-1 text-xs font-bold uppercase">Riwayat Pembayaran</p>
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr
                      className={cn(
                        format === "3ply"
                          ? "border-y border-dashed border-black"
                          : "border-y border-zinc-200 bg-zinc-50",
                      )}
                    >
                      <th className="px-2 py-1 text-start">Tgl</th>
                      <th className="px-2 py-1 text-start">Metode</th>
                      <th className="px-2 py-1 text-start">No. Nota / Referensi</th>
                      <th className="px-2 py-1 text-end">Nominal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {nota.payments.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-2 text-center opacity-75">
                          {nota.stay.ota_prepaid
                            ? `Dibayar via ${nota.stay.channel} (OTA Prepaid)`
                            : "Belum ada pembayaran."}
                        </td>
                      </tr>
                    ) : (
                      nota.payments.map((p) => (
                        <tr key={p.row} className="border-b border-zinc-100">
                          <td className="px-2 py-1">{p.posting_date}</td>
                          <td className="px-2 py-1">
                            {p.mode}
                            {p.is_refund ? " (REFUND)" : ""}
                          </td>
                          <td className="px-2 py-1">
                            {p.invoice_no ? <strong>{p.invoice_no} · </strong> : null}
                            {p.reference || p.payment_kind}
                          </td>
                          <td className="px-2 py-1 text-end font-bold tabular-nums">
                            {rp(p.amount)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div
                className={cn(
                  "space-y-1.5 p-3 text-xs sm:col-span-2",
                  format === "3ply"
                    ? "border border-dashed border-black"
                    : "rounded-xl border border-zinc-200 bg-zinc-50",
                )}
              >
                <div className="flex justify-between">
                  <span>Subtotal (DPP)</span>
                  <span className="tabular-nums">{rp(nota.totals.subtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span>PB1 Pajak Hotel ({nota.totals.pb1_rate}%)</span>
                  <span className="tabular-nums">{rp(nota.totals.pb1_amount)}</span>
                </div>
                <div className="flex justify-between border-t border-zinc-400 pt-1.5 text-sm font-bold">
                  <span>GRAND TOTAL</span>
                  <span className="tabular-nums">{rp(nota.totals.grand_total)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Telah Dibayar</span>
                  <span className="tabular-nums">{rp(nota.totals.paid_total)}</span>
                </div>
                <div className="flex justify-between font-bold">
                  <span>Sisa Tagihan</span>
                  <span className="tabular-nums">{rp(nota.totals.remaining)}</span>
                </div>
              </div>
            </div>

            {/* Guest Registration Card */}
            {nota.registration &&
              (nota.registration.id_number ||
                nota.registration.terms_accepted ||
                safeSig(nota.registration.signature)) && (
                <div
                  className={cn(
                    "mt-4 space-y-0.5 p-3 text-xs",
                    format === "3ply"
                      ? "border border-dashed border-black"
                      : "rounded-xl border border-zinc-200 bg-zinc-50/70",
                  )}
                >
                  <p className="font-bold uppercase">Kartu Registrasi Tamu</p>
                  <p>
                    Identitas: <strong>{nota.registration.id_type || "-"}</strong> · No.{" "}
                    <strong>{nota.registration.id_number || "-"}</strong>
                  </p>
                  <p>
                    Syarat &amp; Ketentuan (CI 14:00 / CO 12:00, bebas rokok &amp; tanggung jawab fasilitas):{" "}
                    <strong>
                      {nota.registration.terms_accepted ? "Disetujui" : "Belum dicentang"}
                    </strong>
                    {nota.registration.terms_accepted_on
                      ? ` (${nota.registration.terms_accepted_on})`
                      : ""}
                  </p>
                  {nota.registration.signature_source && (
                    <p>Sumber TTD: {nota.registration.signature_source}</p>
                  )}
                </div>
              )}

            {/* Signature Lines */}
            <div className="mt-6 grid grid-cols-2 gap-8 text-center text-xs">
              <div>
                <p>Tamu / Guest</p>
                <div className="flex h-14 items-end justify-center">
                  {safeSig(nota.registration?.signature) && (
                    <img
                      src={safeSig(nota.registration?.signature)}
                      alt="TTD Tamu"
                      className="max-h-12 max-w-[180px] object-contain"
                    />
                  )}
                </div>
                <p className="mt-1 border-t border-zinc-500 pt-1 font-semibold">
                  {nota.stay.guest_name}
                </p>
              </div>
              <div>
                <p>Front Office / Kasir</p>
                <div className="h-14" />
                <p className="mt-1 border-t border-zinc-500 pt-1 font-semibold">
                  {nota.document.operator_name}
                </p>
              </div>
            </div>

            {/* Footer / 3-Ply Legend */}
            <div
              className={cn(
                "mt-5 pt-2.5 text-center text-[11px]",
                format === "3ply"
                  ? "border-t border-dashed border-black font-bold"
                  : "border-t border-zinc-200 text-zinc-500",
              )}
            >
              {format === "3ply"
                ? nota.ply_legend
                    .map((p) => `Rangkap ${p.ply} (${p.color}): ${p.recipient}`)
                    .join("  |  ")
                : nota.hotel.footer}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
