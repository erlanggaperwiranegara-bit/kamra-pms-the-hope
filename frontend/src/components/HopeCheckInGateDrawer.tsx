/* The Hope Heritage - Check-In Drawer "Gerbang 3 Lampu Hijau".
   Smart-routing drawer that unifies:
   - Lampu Uang  (single source of truth + split payment INV-YYYY-XXXXX)
   - Lampu Kamar (embedded reusable HopeFloor2D: READY-only, single or multi-select)
   - Lampu Tamu  (KTP/SIM/Paspor + private-bucket photo + WA + terms + digital signature)
   Supports Walk-In (Kamar -> Uang -> Tamu), Reservasi (Uang -> Kamar -> Tamu,
   OTA Prepaid skipped), and Rombongan (1 master folio, multi-select N rooms, 1 PJ). */

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  BedDouble,
  CheckCircle2,
  MessageCircle,
  Printer,
  Receipt,
  ShieldAlert,
  Upload,
  UserCheck,
  X,
} from "lucide-react"

import HopeFloor2D from "./HopeFloor2D"
import HopePayModal from "./HopePayModal"
import HopeSignaturePad from "./HopeSignaturePad"
import SupervisorPinModal from "./SupervisorPinModal"
import { Button } from "./ui/button"
import { getHopeFloorplan, type FloorCode, type FloorplanData, type FloorplanSlot } from "../lib/hopeFloorplan"
import {
  assignGateRooms,
  completeCheckInGate,
  getCheckInGateState,
  saveGateGuestRegistration,
  type CheckInGateState,
  type GateLightColor,
  type GatePanelKey,
} from "../lib/hopeCheckInGate"
import { buildWaReceiptUrl, type BankAccount, type SupervisorOption } from "../lib/hopeOps"
import { serverError } from "../lib/resource"

function rp(n: number) {
  return `Rp ${Math.round(n || 0).toLocaleString("id-ID")}`
}

const LIGHT_META: Record<GateLightColor, { dot: string; box: string; text: string; label: string }> = {
  green: { dot: "bg-emerald-500", box: "border-emerald-300 bg-emerald-50", text: "text-emerald-900", label: "Beres" },
  yellow: { dot: "bg-amber-400", box: "border-amber-300 bg-amber-50", text: "text-amber-900", label: "Sebagian" },
  red: { dot: "bg-rose-500", box: "border-rose-300 bg-rose-50", text: "text-rose-900", label: "Belum" },
}

const PANEL_TITLE: Record<GatePanelKey, { label: string; icon: typeof Receipt }> = {
  money: { label: "Uang", icon: Receipt },
  room: { label: "Kamar", icon: BedDouble },
  guest: { label: "Tamu", icon: UserCheck },
}

export default function HopeCheckInGateDrawer({
  reservation,
  initialPanel,
  bankAccounts,
  supervisors,
  hasActiveShift,
  onClose,
  onCompleted,
  onOpenNota,
}: {
  reservation: string
  initialPanel?: GatePanelKey
  bankAccounts: BankAccount[]
  supervisors: SupervisorOption[]
  hasActiveShift: boolean
  onClose: () => void
  onCompleted: (msg: string) => void
  onOpenNota: (folio?: string | null, reservation?: string | null, hideOta?: boolean) => void
}) {
  const [gate, setGate] = useState<CheckInGateState | null>(null)
  const [fpData, setFpData] = useState<FloorplanData | null>(null)
  const [activePanel, setActivePanel] = useState<GatePanelKey>(initialPanel || "money")
  const [floorTab, setFloorTab] = useState<FloorCode>("L2")
  const [selectedRooms, setSelectedRooms] = useState<string[]>([])
  const [allowTypeChange, setAllowTypeChange] = useState(false)
  const [showPayModal, setShowPayModal] = useState(false)
  const [showPinModal, setShowPinModal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [completedRooms, setCompletedRooms] = useState<string[] | null>(null)

  // Guest form state
  const [idType, setIdType] = useState("KTP")
  const [idNumber, setIdNumber] = useState("")
  const [phone, setPhone] = useState("")
  const [noPhone, setNoPhone] = useState(false)
  const [termsOk, setTermsOk] = useState(false)
  const [sigData, setSigData] = useState("")
  const [idPhotoData, setIdPhotoData] = useState("")
  const [extraIds, setExtraIds] = useState<Record<string, { id_type: string; id_number: string }>>({})

  const syncGuestForm = useCallback((g: CheckInGateState) => {
    setIdType(g.guest.id_type || "KTP")
    setIdNumber(g.guest.id_number || "")
    setPhone(g.guest.phone || "")
    setNoPhone(Boolean(g.guest.no_phone_flag))
    setTermsOk(Boolean(g.guest.terms_accepted))
    setSigData(g.guest.signature || "")
    setSelectedRooms(g.rooms.map((r) => r.room).filter((x): x is string => Boolean(x)))
    const map: Record<string, { id_type: string; id_number: string }> = {}
    g.rooms.slice(1).forEach((r) => {
      map[r.reservation] = { id_type: r.id_type || "KTP", id_number: r.id_number || "" }
    })
    setExtraIds(map)
  }, [])

  const loadAll = useCallback(
    async (pickSmartPanel = false) => {
      setError(null)
      try {
        const [g, fp] = await Promise.all([
          getCheckInGateState(reservation),
          getHopeFloorplan().catch(() => null),
        ])
        setGate(g)
        if (fp) setFpData(fp)
        syncGuestForm(g)
        if (pickSmartPanel) setActivePanel(initialPanel || g.lights.first_pending)
        if (fp && g.rooms[0]?.room) {
          const found = fp.slots.find((s) => s.room === g.rooms[0].room)
          if (found) setFloorTab(found.floor)
        }
      } catch (e) {
        setError(serverError(e))
      }
    },
    [initialPanel, reservation, syncGuestForm],
  )

  useEffect(() => {
    void loadAll(true)
  }, [loadAll])

  const selectedRoomSet = useMemo(() => new Set(selectedRooms), [selectedRooms])
  const allSlotsSet = useMemo(
    () => new Set((fpData?.slots || []).map((s) => s.slot_id)),
    [fpData],
  )

  function handleSlotClick(slot: FloorplanSlot) {
    if (!gate || !slot.room) return
    const rn = slot.room
    if (gate.rooms_required <= 1) {
      setSelectedRooms([rn])
      return
    }
    setSelectedRooms((cur) => {
      if (cur.includes(rn)) return cur.filter((x) => x !== rn)
      if (cur.length >= gate.rooms_required) {
        return [...cur.slice(1), rn]
      }
      return [...cur, rn]
    })
  }

  async function saveRooms() {
    if (!gate) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const updated = await assignGateRooms({
        reservation: gate.reservation,
        rooms: selectedRooms,
        allow_type_change: allowTypeChange ? 1 : 0,
      })
      setGate(updated)
      setNotice("Kamar READY berhasil diplot!")
      if (updated.lights.first_pending && updated.lights.first_pending !== "room") {
        setActivePanel(updated.lights.first_pending)
      }
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(false)
    }
  }

  async function saveGuest() {
    if (!gate) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const updated = await saveGateGuestRegistration({
        reservation: gate.reservation,
        id_type: idType,
        id_number: idNumber,
        phone,
        no_phone_flag: noPhone ? 1 : 0,
        terms_accepted: termsOk ? 1 : 0,
        signature_data: sigData || undefined,
        signature_source: "Desk Canvas",
        id_photo_data: idPhotoData || undefined,
        extra_room_ids: gate.is_group
          ? Object.entries(extraIds).map(([resId, v]) => ({ reservation: resId, ...v }))
          : undefined,
      })
      setGate(updated)
      setIdPhotoData("")
      setNotice("Data registrasi, syarat & TTD tamu tersimpan!")
      if (updated.lights.first_pending && updated.lights.first_pending !== "guest") {
        setActivePanel(updated.lights.first_pending)
      }
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(false)
    }
  }

  async function finishCheckIn(override?: { supervisor: string; pin: string; reason: string }) {
    if (!gate) return
    setBusy(true)
    setError(null)
    try {
      const res = await completeCheckInGate({
        reservation: gate.reservation,
        supervisor: override?.supervisor,
        pin: override?.pin,
        override_reason: override?.reason,
      })
      setGate(res.gate)
      setCompletedRooms(res.checked_in_rooms)
      setShowPinModal(false)
      onCompleted(`Check-In selesai: kamar ${res.checked_in_rooms.join(", ")}.`)
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(false)
    }
  }

  function handlePhotoPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === "string") setIdPhotoData(reader.result)
    }
    reader.readAsDataURL(file)
  }

  const waUrl = gate
    ? buildWaReceiptUrl({
        phone: gate.guest.phone || phone,
        reservation: gate.reservation,
        invoiceNo: gate.money.invoice_no || gate.money.folio || undefined,
        guestName: gate.guest_name,
        roomNumber: gate.rooms.map((r) => r.room_number).filter(Boolean).join(", "),
        roomTypeName: gate.rooms[0]?.room_type_name,
        checkIn: gate.check_in_date,
        checkOut: gate.check_out_date,
        total: gate.money.total,
        paid: gate.money.paid,
        remaining: gate.money.remaining,
        statusLabel: gate.money.ota_prepaid
          ? "OTA PREPAID"
          : gate.money.remaining <= 1
            ? "LUNAS"
            : gate.money.paid > 0
              ? "DP"
              : "BELUM BAYAR",
      })
    : null

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50">
      <div className="flex h-full w-full max-w-4xl flex-col bg-white shadow-2xl">
        {/* STICKY HEADER */}
        <div className="shrink-0 border-b border-zinc-200 bg-zinc-50 px-5 py-3.5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-zinc-900">
                  Check-In 3 Lampu Hijau — {gate?.guest_name || reservation}
                </h2>
                {gate && (
                  <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-[11px] font-bold text-zinc-700">
                    {gate.is_group
                      ? `ROMBONGAN (${gate.rooms_required} kamar)`
                      : gate.mode === "walk_in"
                        ? "WALK-IN"
                        : gate.channel}
                  </span>
                )}
              </div>
              {gate && (
                <p className="mt-0.5 text-xs text-zinc-500">
                  {gate.reservation} · {gate.check_in_date} → {gate.check_out_date} ({gate.nights} malam) · Urutan prioritas:{" "}
                  <strong>{gate.lights.order.map((k) => PANEL_TITLE[k].label).join(" → ")}</strong>
                </p>
              )}
            </div>
            <button type="button" onClick={onClose} aria-label="Tutup">
              <X className="size-5 text-zinc-500" />
            </button>
          </div>

          {/* 3 Clickable Traffic Lights */}
          {gate && !completedRooms && (
            <div className="mt-3 grid grid-cols-3 gap-2">
              {gate.lights.order.map((key) => {
                const col = gate.lights[key]
                const lm = LIGHT_META[col]
                const Icon = PANEL_TITLE[key].icon
                const active = activePanel === key
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActivePanel(key)}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition-all ${lm.box} ${active ? "ring-2 ring-zinc-900" : ""}`}
                  >
                    <span className={`inline-flex items-center gap-1.5 font-bold ${lm.text}`}>
                      <span className={`size-2.5 rounded-full ${lm.dot}`} />
                      <Icon className="size-3.5" />
                      {PANEL_TITLE[key].label}
                    </span>
                    <span className={`text-[11px] font-semibold ${lm.text}`}>{lm.label}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* SCROLLABLE MIDDLE */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          {!gate ? (
            <div className="py-10 text-center text-sm text-zinc-500">
              {error ? <span className="text-rose-700">{error}</span> : "Memuat status 3 Lampu Hijau…"}
            </div>
          ) : completedRooms ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-5 text-emerald-950">
                <div className="flex items-center gap-2 text-lg font-bold">
                  <CheckCircle2 className="size-6 text-emerald-600" />
                  Check-In Berhasil — Kamar {completedRooms.join(", ")} OCCUPIED!
                </div>
                <p className="mt-1 text-xs text-emerald-800">
                  Seluruh kamar terpilih telah diaktifkan secara atomik. Silakan cetak nota atau kirim rincian ke tamu:
                </p>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-3">
                <Button
                  type="button"
                  className="h-11 gap-1.5 bg-teal-700 text-xs font-bold text-white hover:bg-teal-800"
                  onClick={() => onOpenNota(gate.money.folio, gate.reservation, gate.money.ota_prepaid)}
                >
                  <Printer className="size-4" />
                  Nota Thermal (58/80mm)
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 gap-1.5 text-xs font-bold"
                  onClick={() => onOpenNota(gate.money.folio, gate.reservation, gate.money.ota_prepaid)}
                >
                  <Printer className="size-4" />
                  Invoice A4 &amp; Kartu TTD
                </Button>
                {waUrl ? (
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700"
                  >
                    <MessageCircle className="size-4" />
                    Kirim WhatsApp
                  </a>
                ) : (
                  <span className="inline-flex h-11 cursor-not-allowed items-center justify-center gap-1.5 rounded-lg border bg-zinc-100 px-3 text-xs text-zinc-400">
                    <MessageCircle className="size-4" />
                    No. WA Kosong
                  </span>
                )}
              </div>
            </div>
          ) : (
            <>
              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                  {error}
                </div>
              )}
              {notice && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900">
                  {notice}
                </div>
              )}

              {/* PANEL 1: LAMPU UANG */}
              {activePanel === "money" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-center">
                    <div>
                      <div className="text-[11px] text-zinc-500">Total Tagihan</div>
                      <div className="text-base font-bold tabular-nums">{rp(gate.money.total)}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-zinc-500">Sudah Dibayar</div>
                      <div className="text-base font-bold text-emerald-700 tabular-nums">{rp(gate.money.paid)}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-zinc-500">Sisa Tagihan</div>
                      <div className={`text-base font-bold tabular-nums ${gate.money.remaining > 0 ? "text-rose-700" : "text-emerald-700"}`}>
                        {gate.money.ota_prepaid ? "OTA PREPAID" : rp(gate.money.remaining)}
                      </div>
                    </div>
                  </div>

                  {gate.money.ota_prepaid ? (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900">
                      Booking ini berstatus <strong>OTA Prepaid</strong> ({gate.channel}). Lampu Uang otomatis <strong>HIJAU</strong> dan dapat langsung dilewati ke kamar/tamu.
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        className="h-10 bg-emerald-600 px-5 text-xs font-bold text-white hover:bg-emerald-700"
                        onClick={() => setShowPayModal(true)}
                      >
                        <Receipt className="size-4" />
                        {gate.money.remaining > 0
                          ? `Terima Bayar (${rp(gate.money.remaining)})`
                          : "Tambah Pembayaran / Uang Jaminan"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-10 text-xs"
                        onClick={() => onOpenNota(gate.money.folio, gate.reservation, gate.money.ota_prepaid)}
                      >
                        Preview Nota
                      </Button>
                    </div>
                  )}

                  {/* Multi-row Split Payment History */}
                  <div className="overflow-hidden rounded-xl border border-zinc-200">
                    <div className="border-b bg-zinc-50 px-3 py-2 text-xs font-bold text-zinc-700">
                      Riwayat Split Payment ({gate.money.payments.length} transaksi)
                    </div>
                    {gate.money.payments.length === 0 ? (
                      <div className="p-4 text-center text-xs text-zinc-500">Belum ada pembayaran tercatat.</div>
                    ) : (
                      <table className="w-full text-xs">
                        <thead className="bg-zinc-50/60 text-left text-[11px] text-zinc-500">
                          <tr>
                            <th className="px-3 py-1.5">No. Nota</th>
                            <th className="px-2 py-1.5">Metode</th>
                            <th className="px-2 py-1.5">Jenis</th>
                            <th className="px-3 py-1.5 text-right">Nominal</th>
                          </tr>
                        </thead>
                        <tbody>
                          {gate.money.payments.map((p) => (
                            <tr key={p.name} className="border-t">
                              <td className="px-3 py-1.5 font-mono text-[11px]">{p.invoice_no || p.name}</td>
                              <td className="px-2 py-1.5">{p.mode}</td>
                              <td className="px-2 py-1.5">{p.payment_kind}</td>
                              <td className="px-3 py-1.5 text-right font-bold tabular-nums">{rp(p.amount)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              )}

              {/* PANEL 2: LAMPU KAMAR (EMBEDDED DENAH 2D) */}
              {activePanel === "room" && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex gap-1">
                      {(["L3", "L2", "L1", "B1"] as FloorCode[]).map((fl) => (
                        <button
                          key={fl}
                          type="button"
                          onClick={() => setFloorTab(fl)}
                          className={`rounded-lg border px-2.5 py-1 font-semibold ${
                            floorTab === fl ? "border-teal-700 bg-teal-700 text-white" : "border-zinc-300 bg-white text-zinc-700"
                          }`}
                        >
                          {fl}
                        </button>
                      ))}
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700">
                      <input
                        type="checkbox"
                        checked={allowTypeChange}
                        onChange={(e) => setAllowTypeChange(e.target.checked)}
                        className="accent-teal-700"
                      />
                      Izinkan ganti / upgrade tipe (hitung selisih)
                    </label>
                  </div>

                  <div className="rounded-lg border border-teal-200 bg-teal-50/50 px-3 py-2 text-xs text-teal-950">
                    {gate.is_group
                      ? `Mode Rombongan (Multi-Select): Pilih ${gate.rooms_required} kamar READY. `
                      : "Hanya kamar READY yang menyala dan dapat diklik (DIRTY / MAINTENANCE / OCCUPIED terkunci). "}
                    <strong>
                      Terpilih: {selectedRooms.length} / {gate.rooms_required} kamar
                    </strong>
                    {selectedRooms.length > 0 && fpData && (
                      <span>
                        {" "}
                        (
                        {selectedRooms
                          .map((r) => fpData.slots.find((s) => s.room === r)?.room_number || r)
                          .join(", ")}
                        )
                      </span>
                    )}
                  </div>

                  {fpData ? (
                    <HopeFloor2D
                      floor={floorTab}
                      slots={fpData.slots}
                      extras={fpData.extras}
                      selectedRoomNames={selectedRoomSet}
                      highlightedIds={allSlotsSet}
                      pickOnlyReady={true}
                      requiredRoomType={gate.rooms[0]?.room_type}
                      allowTypeChange={allowTypeChange}
                      onSelect={handleSlotClick}
                    />
                  ) : (
                    <div className="p-6 text-center text-xs text-zinc-500">Memuat Denah 2D…</div>
                  )}

                  <div className="flex justify-end">
                    <Button
                      type="button"
                      className="h-9 bg-teal-700 px-5 text-xs font-bold text-white hover:bg-teal-800"
                      disabled={busy || selectedRooms.length !== gate.rooms_required}
                      onClick={saveRooms}
                    >
                      {busy ? "Menyimpan…" : `Simpan ${selectedRooms.length} Kamar READY`}
                    </Button>
                  </div>
                </div>
              )}

              {/* PANEL 3: LAMPU TAMU */}
              {activePanel === "guest" && (
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-700">Jenis Identitas</label>
                      <select
                        value={idType}
                        onChange={(e) => setIdType(e.target.value)}
                        className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs"
                      >
                        <option value="KTP">KTP</option>
                        <option value="SIM">SIM</option>
                        <option value="Paspor">Paspor</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-700">Nomor Identitas (Wajib)</label>
                      <input
                        type="text"
                        value={idNumber}
                        onChange={(e) => setIdNumber(e.target.value)}
                        placeholder="Contoh: 332601xxxxxxxxxx"
                        className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-xs">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 font-semibold hover:bg-zinc-100">
                      <Upload className="size-3.5" />
                      {idPhotoData ? "Foto KTP Siap Upload" : gate.guest.has_id_photo ? "Ganti Foto KTP" : "Foto / Scan KTP (Private)"}
                      <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handlePhotoPick} />
                    </label>
                    <span className="text-[11px] text-zinc-500">
                      {gate.guest.has_id_photo ? "Foto tersimpan aman di private bucket." : "Disimpan ke private bucket (input manual nomor tetap didukung)."}
                    </span>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-700">Nomor WhatsApp Tamu</label>
                      <input
                        type="tel"
                        disabled={noPhone}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="0812xxxxxxxx"
                        className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-xs disabled:bg-zinc-100"
                      />
                    </div>
                    <label className="mt-5 flex items-center gap-2 text-xs font-medium text-zinc-700">
                      <input
                        type="checkbox"
                        checked={noPhone}
                        onChange={(e) => setNoPhone(e.target.checked)}
                        className="accent-zinc-800"
                      />
                      Tamu tanpa WA / HP
                    </label>
                  </div>

                  <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
                    <input
                      type="checkbox"
                      checked={termsOk}
                      onChange={(e) => setTermsOk(e.target.checked)}
                      className="mt-0.5 accent-emerald-600"
                    />
                    <span>
                      Tamu menyetujui syarat menginap <strong>The Hope Heritage</strong>: Check-in 14.00 / Check-out 12.00 WIB, aturan bebas rokok (denda berlaku), dan tanggung jawab kerusakan fasilitas kamar.
                    </span>
                  </label>

                  <HopeSignaturePad value={sigData} onChange={setSigData} />

                  {/* Optional per-room IDs for Rombongan */}
                  {gate.is_group && gate.rooms.length > 1 && (
                    <div className="space-y-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                      <div className="text-xs font-bold text-zinc-700">
                        KTP Penghuni Kamar Lain (Opsional — 1 PJ Utama sudah cukup)
                      </div>
                      {gate.rooms.slice(1).map((r) => (
                        <div key={r.reservation} className="grid grid-cols-3 gap-2 text-xs">
                          <span className="self-center font-semibold">
                            Kamar {r.room_number || r.reservation}
                          </span>
                          <select
                            value={extraIds[r.reservation]?.id_type || "KTP"}
                            onChange={(e) =>
                              setExtraIds((cur) => ({
                                ...cur,
                                [r.reservation]: { ...(cur[r.reservation] || { id_number: "" }), id_type: e.target.value },
                              }))
                            }
                            className="rounded border bg-white px-2 py-1"
                          >
                            <option value="KTP">KTP</option>
                            <option value="SIM">SIM</option>
                            <option value="Paspor">Paspor</option>
                          </select>
                          <input
                            type="text"
                            value={extraIds[r.reservation]?.id_number || ""}
                            onChange={(e) =>
                              setExtraIds((cur) => ({
                                ...cur,
                                [r.reservation]: { ...(cur[r.reservation] || { id_type: "KTP" }), id_number: e.target.value },
                              }))
                            }
                            placeholder="No. KTP (opsional)"
                            className="rounded border bg-white px-2 py-1"
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex justify-end">
                    <Button
                      type="button"
                      className="h-9 bg-brand-600 px-5 text-xs font-bold text-white hover:bg-brand-700"
                      disabled={busy}
                      onClick={saveGuest}
                    >
                      {busy ? "Menyimpan…" : "Simpan Registrasi & TTD"}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* STICKY FOOTER */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-zinc-50 px-5 py-3">
          {completedRooms ? (
            <Button type="button" className="ms-auto h-9 px-5 text-xs font-bold" onClick={onClose}>
              Selesai &amp; Kembali ke Beranda Shift
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                className="h-9 gap-1 border-amber-300 text-xs text-amber-900"
                disabled={!gate || busy}
                onClick={() => setShowPinModal(true)}
              >
                <ShieldAlert className="size-3.5" />
                Override Supervisor (PIN)
              </Button>
              <div className="flex gap-2">
                <Button type="button" variant="outline" className="h-9 text-xs" onClick={onClose}>
                  Tutup
                </Button>
                <Button
                  type="button"
                  disabled={!gate || !gate.lights.all_green || busy}
                  onClick={() => void finishCheckIn()}
                  className="h-9 bg-emerald-600 px-5 text-xs font-bold text-white hover:bg-emerald-700 disabled:bg-zinc-300"
                >
                  {busy ? "Memproses…" : "Selesaikan Check-In & Terbitkan Nota"}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>

      {showPayModal && gate && (
        <HopePayModal
          reservation={gate.reservation}
          folio={gate.money.folio}
          guestName={gate.guest_name}
          guestPhone={gate.guest.phone || phone}
          roomNumber={gate.rooms.map((r) => r.room_number).filter(Boolean).join(", ")}
          roomTypeName={gate.rooms[0]?.room_type_name}
          checkIn={gate.check_in_date}
          checkOut={gate.check_out_date}
          total={gate.money.total}
          paid={gate.money.paid}
          remaining={gate.money.remaining}
          bankAccounts={bankAccounts}
          hasActiveShift={hasActiveShift}
          onClose={() => setShowPayModal(false)}
          onPaid={() => {
            void loadAll(false)
          }}
          onOpenNota={(f, r) => {
            setShowPayModal(false)
            onOpenNota(f, r, gate.money.ota_prepaid)
          }}
        />
      )}

      {showPinModal && gate && (
        <SupervisorPinModal
          title={`Override Check-In — ${gate.guest_name}`}
          description="Selesaikan Check-In meskipun ada lampu belum hijau. Wajib PIN Supervisor & alasan tertulis (immutable Audit Log)."
          supervisors={supervisors}
          busy={busy}
          error={error}
          onClose={() => setShowPinModal(false)}
          onConfirm={(supervisor, pin, reason) => {
            void finishCheckIn({ supervisor, pin, reason })
          }}
        />
      )}
    </div>
  )
}
