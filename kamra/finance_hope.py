# Copyright (c) 2026, HeyKoala and contributors
# For license information, please see license.txt

"""Finance & Cashier module for The Hope Heritage built on Kamra's single write path.

Policies configured for The Hope Heritage:
- Flat 10% PB1 (Pajak Hotel / PBJT), no separate Service Charge.
- Two printable receipt/invoice formats: Nota Resmi A4 and Nota 3 Rangkap
  (Dot-Matrix Continuous Form 3-Ply NCR: Putih=Tamu, Merah=FO/Kasir, Kuning=Accounting).
- Direct payments by FO/Finance without mandatory cashier till shift open/close
  (`use_cashier_tills = 0`).
- Void charges, manual discounts (allowances), and refunds require Finance or
  Owner (Hotel Admin) approval with a mandatory reason and audit trail.

Every mutation delegates to Kamra's canonical writers (`add_folio_charge`,
`add_folio_payment`, `close_folio`, `void_folio_charge`, `post_allowance`,
`refund_folio_payment`, `open_folio`).
"""

from __future__ import annotations

import datetime as dt

import frappe
from frappe import _
from frappe.utils import cint, flt, getdate, now_datetime

from kamra.authz import assert_property_access, is_supervisor, require_perm
from kamra.channel_manager import channel_commission_pcts
from kamra.settings import get_setting

PB1_FLAT_RATE = 10.0

EXTRA_PRESETS: list[dict] = [
	# Kolam Renang (2027)
	{"key": "pool_weekday", "label": "Tiket Kolam Renang (Weekday)", "charge_type": "Misc", "default_amount": 20000, "tax_rate": 10.0},
	{"key": "pool_weekend", "label": "Tiket Kolam Renang (Weekend)", "charge_type": "Misc", "default_amount": 25000, "tax_rate": 10.0},
	{"key": "float_kids", "label": "Sewa Pelampung Anak (2 Jam)", "charge_type": "Misc", "default_amount": 15000, "tax_rate": 10.0},
	{"key": "float_big_wd", "label": "Sewa Pelampung Besar / Floaties (Weekday)", "charge_type": "Misc", "default_amount": 25000, "tax_rate": 10.0},
	{"key": "float_big_we", "label": "Sewa Pelampung Besar / Floaties (Weekend)", "charge_type": "Misc", "default_amount": 30000, "tax_rate": 10.0},
	# Photoshoot (2027)
	{"key": "photo_reg_hr", "label": "Photoshoot Reguler / Wisuda (Per Jam)", "charge_type": "Misc", "default_amount": 60000, "tax_rate": 10.0},
	{"key": "photo_reg_3h", "label": "Photoshoot Reguler / Wisuda (Paket 3 Jam)", "charge_type": "Misc", "default_amount": 150000, "tax_rate": 10.0},
	{"key": "photo_com_hr", "label": "Photoshoot Komersial / Prewedding (Per Jam)", "charge_type": "Misc", "default_amount": 120000, "tax_rate": 10.0},
	{"key": "photo_com_3h", "label": "Photoshoot Komersial / Prewedding (Paket 3 Jam)", "charge_type": "Misc", "default_amount": 325000, "tax_rate": 10.0},
	{"key": "photo_yb_hr", "label": "Photoshoot Yearbook Sekolah (Per Jam)", "charge_type": "Misc", "default_amount": 75000, "tax_rate": 10.0},
	{"key": "photo_yb_3h", "label": "Photoshoot Yearbook Sekolah (Paket 3 Jam)", "charge_type": "Misc", "default_amount": 175000, "tax_rate": 10.0},
	# Venue Rental (2027)
	{"key": "ballroom_hr", "label": "Ballroom Per Jam (Min. 2 Jam)", "charge_type": "Misc", "default_amount": 725000, "tax_rate": 10.0},
	{"key": "ballroom_half", "label": "Ballroom Half-Day (4 Jam)", "charge_type": "Misc", "default_amount": 2700000, "tax_rate": 10.0},
	{"key": "ballroom_eve", "label": "Ballroom Evening / Gala Dinner (4 Jam)", "charge_type": "Misc", "default_amount": 2900000, "tax_rate": 10.0},
	{"key": "ballroom_full", "label": "Ballroom Full-Day Corporate (8 Jam)", "charge_type": "Misc", "default_amount": 5000000, "tax_rate": 10.0},
	{"key": "ballroom_wed", "label": "Ballroom Wedding (Hari H)", "charge_type": "Misc", "default_amount": 8500000, "tax_rate": 10.0},
	{"key": "meeting_half", "label": "Meeting Room Half-Day (4 Jam)", "charge_type": "Misc", "default_amount": 1350000, "tax_rate": 10.0},
	{"key": "meeting_full", "label": "Meeting Room Full-Day (8 Jam)", "charge_type": "Misc", "default_amount": 2450000, "tax_rate": 10.0},
	{"key": "garden_comm", "label": "Garden Komunitas (Per Orang, Min. 10)", "charge_type": "Misc", "default_amount": 55000, "tax_rate": 10.0},
	{"key": "garden_wed", "label": "Garden Wedding & Private Party (Hari H)", "charge_type": "Misc", "default_amount": 9500000, "tax_rate": 10.0},
	{"key": "loading_h1", "label": "Add-on Loading H-1 (Ballroom / Garden)", "charge_type": "Misc", "default_amount": 500000, "tax_rate": 10.0},
	{"key": "ot_ballroom", "label": "Overtime Ballroom (Per Jam)", "charge_type": "Misc", "default_amount": 650000, "tax_rate": 10.0},
	{"key": "ot_meeting", "label": "Overtime Meeting Room (Per Jam)", "charge_type": "Misc", "default_amount": 355000, "tax_rate": 10.0},
	{"key": "venue_deposit", "label": "Security Deposit Wedding/Event (Refund H+1)", "charge_type": "Misc", "default_amount": 1000000, "tax_rate": 0.0},
	# Operasional Kamar & Lainnya
	{"key": "extra_bed", "label": "Extra Bed", "charge_type": "Extra Guests", "default_amount": 250000, "tax_rate": 10.0},
	{"key": "breakfast", "label": "Breakfast Tambahan", "charge_type": "Food & Beverage", "default_amount": 125000, "tax_rate": 10.0},
	{"key": "minibar", "label": "Minibar Kamar", "charge_type": "Minibar", "default_amount": 75000, "tax_rate": 10.0},
	{"key": "laundry", "label": "Laundry", "charge_type": "Laundry", "default_amount": 90000, "tax_rate": 10.0},
	{"key": "room_service", "label": "Restaurant / Room Service", "charge_type": "Food & Beverage", "default_amount": 150000, "tax_rate": 10.0},
	{"key": "late_checkout", "label": "Late Check-Out Fee", "charge_type": "Late Checkout", "default_amount": 350000, "tax_rate": 10.0},
	{"key": "damage_fee", "label": "Denda Kerusakan Aset", "charge_type": "Stolen / Damaged Items", "default_amount": 200000, "tax_rate": 0.0},
]

EXTRA_PRESET_MAP = {p["key"]: p for p in EXTRA_PRESETS}

PAYMENT_MODES_ID = ["QRIS", "Bank Transfer", "Card", "Cash"]

DEFAULT_OTA_COMMISSION_PCTS = {
	"Traveloka": 15.0,
	"Tiket.com": 15.0,
	"Agoda": 18.0,
	"Booking.com": 15.0,
	"Expedia": 18.0,
}


def compute_flat_pb1(subtotal: float, tax_rate: float = PB1_FLAT_RATE) -> dict:
	"""Deterministic Indonesian flat PB1 calculation (no separate Service Charge)."""
	base = round(float(subtotal or 0))
	rate = float(tax_rate or 0)
	pb1 = round(base * rate / 100.0)
	return {
		"subtotal": base,
		"service_charge": 0,
		"pb1_rate": rate,
		"pb1_amount": pb1,
		"grand_total": base + pb1,
	}


def _date_range(date_from: str | None, date_to: str | None, today: dt.date) -> tuple[dt.date, dt.date]:
	start = getdate(date_from) if date_from else today.replace(day=1)
	end = getdate(date_to) if date_to else today
	if end < start:
		start, end = end, start
	return start, end


def _payment_badge(total: float, paid: float, remaining: float, ota_prepaid: bool) -> str:
	if ota_prepaid and remaining <= 1:
		return "OTA PREPAID"
	if total > 0 and remaining <= 1:
		return "LUNAS"
	if paid > 0:
		return "DP"
	return "BELUM BAYAR"


@frappe.whitelist()
@require_perm("Folio", "view_folio")
def finance_command_center(property: str, date_from: str | None = None, date_to: str | None = None):
	"""Unified Finance & Cashier workspace payload for The Hope Heritage:
	KPIs (Room, Extras, PB1 10%, Collections by mode, Guest AR, OTA Settlement),
	open & recent folios, OTA channel reconciliation, pending allowance approvals,
	and recent void/allowance/refund audit rows."""
	assert_property_access(property)
	from kamra.business_date import get_business_date

	today = getdate(get_business_date(property))
	start_date, end_date = _date_range(date_from, date_to, today)

	prop_doc = frappe.db.get_value(
		"Property", property,
		["property_name", "legal_name", "gstin", "address_line", "city", "phone",
		 "email", "currency", "room_levy_percent", "invoice_footer"],
		as_dict=True,
	) or {}

	# Active reservations (so FO/Finance can also collect payment on Confirmed arrivals before Folio opens)
	res_rows = frappe.get_all(
		"Reservation",
		filters={
			"property": property,
			"status": ("in", ["Confirmed", "Checked In", "Checked Out", "Held", "Pending Payment"]),
		},
		fields=[
			"name", "guest", "guest_name", "status", "source", "channel", "ota_ref",
			"room", "room_type", "check_in_date", "check_out_date", "nights",
			"amount_before_tax", "tax_amount", "amount_after_tax",
			"advance_paid", "is_pay_at_hotel", "commission_amount", "company",
		],
		order_by="modified desc",
		limit=200,
	)
	res_by_name = {r.name: r for r in res_rows}

	room_num_map = dict(
		frappe.get_all("Room", filters={"property": property}, fields=["name", "room_number"], as_list=True)
	)
	rt_name_map = dict(
		frappe.get_all("Room Type", filters={"property": property}, fields=["name", "room_type_name"], as_list=True)
	)

	# Folios with charges and payments
	folio_rows = frappe.get_all(
		"Folio",
		filters={"property": property},
		fields=[
			"name", "reservation", "guest", "guest_name", "folio_type", "status",
			"invoice_number", "charges_total", "tax_total", "grand_total",
			"payments_total", "balance", "opened_on", "closed_on", "modified",
		],
		order_by="modified desc",
		limit=200,
	)
	folio_names = [f.name for f in folio_rows]
	folio_by_res: dict[str, dict] = {}
	for f in folio_rows:
		if f.reservation and (f.reservation not in folio_by_res or f.folio_type == "Guest"):
			folio_by_res[f.reservation] = f

	# Pull charge lines and payment lines for period KPIs & void/refund audit
	charges_all = []
	payments_all = []
	if folio_names:
		charges_all = frappe.get_all(
			"Folio Charge",
			filters={"parent": ("in", folio_names), "parenttype": "Folio"},
			fields=[
				"name", "parent", "posting_date", "charge_type", "description",
				"amount", "gst_rate", "gst_amount", "total", "reversal_of",
				"void_reason", "voided_by", "creation",
			],
			order_by="posting_date desc, creation desc",
			limit=1000,
		)
		payments_all = frappe.get_all(
			"Folio Payment",
			filters={"parent": ("in", folio_names), "parenttype": "Folio"},
			fields=[
				"name", "parent", "posting_date", "mode", "amount",
				"reference", "payment_kind", "refund_of", "creation",
			],
			order_by="posting_date desc, creation desc",
			limit=1000,
		)

	voided_originals = {c.reversal_of for c in charges_all if c.get("reversal_of")}

	room_revenue = 0.0
	extra_revenue = 0.0
	pb1_total = 0.0
	collections_by_mode: dict[str, float] = {m: 0.0 for m in PAYMENT_MODES_ID}
	refunds_total = 0.0
	audit_rows: list[dict] = []

	folio_guest_map = {f.name: (f.guest_name or f.guest or f.name) for f in folio_rows}
	folio_res_map = {f.name: f.reservation for f in folio_rows}

	for c in charges_all:
		pdate = getdate(c.posting_date) if c.posting_date else today
		is_reversal = bool(c.get("reversal_of"))
		if is_reversal or c.charge_type == "Allowance":
			audit_rows.append({
				"kind": "VOID" if is_reversal else "DISKON",
				"folio": c.parent,
				"reservation": folio_res_map.get(c.parent),
				"guest_name": folio_guest_map.get(c.parent, ""),
				"date": str(c.posting_date or ""),
				"amount": round(abs(flt(c.total or c.amount))),
				"reason": c.void_reason or c.description or "",
				"by": c.voided_by or "",
			})
		if start_date <= pdate <= end_date:
			if c.charge_type in ("Room", "Rate Adjustment"):
				room_revenue += flt(c.amount)
			elif c.charge_type not in ("Discount", "Allowance"):
				extra_revenue += flt(c.amount)
			else:
				room_revenue += flt(c.amount)
			pb1_total += flt(c.gst_amount)

	for p in payments_all:
		pdate = getdate(p.posting_date) if p.posting_date else today
		amt = flt(p.amount)
		if amt < 0:
			audit_rows.append({
				"kind": "REFUND",
				"folio": p.parent,
				"reservation": folio_res_map.get(p.parent),
				"guest_name": folio_guest_map.get(p.parent, ""),
				"date": str(p.posting_date or ""),
				"amount": round(abs(amt)),
				"reason": p.reference or f"Refund via {p.mode}",
				"by": "",
			})
		if start_date <= pdate <= end_date:
			if amt < 0:
				refunds_total += abs(amt)
			else:
				mode_key = p.mode if p.mode in collections_by_mode else (p.mode or "Cash")
				collections_by_mode[mode_key] = collections_by_mode.get(mode_key, 0.0) + amt

	# Build unified billable list (every existing Folio + Confirmed/Checked-In stays awaiting Folio)
	bill_rows: list[dict] = []
	seen_res: set[str] = set()
	guest_receivable_total = 0.0

	for f in folio_rows:
		res = res_by_name.get(f.reservation) if f.reservation else None
		if f.reservation:
			seen_res.add(f.reservation)
		is_ota = bool(res and (res.source == "OTA" or res.ota_ref))
		ota_prepaid = bool(is_ota and not cint(res.is_pay_at_hotel))
		subtotal = round(flt(f.charges_total))
		tax_amt = round(flt(f.tax_total))
		grand = round(flt(f.grand_total))
		paid = round(flt(f.payments_total))
		# If room nights haven't been posted to Folio yet, show reservation projected total cleanly
		if grand <= 0 and res and flt(res.amount_after_tax) > 0:
			subtotal = round(flt(res.amount_before_tax))
			tax_amt = round(flt(res.tax_amount))
			grand = round(flt(res.amount_after_tax))
			paid = max(paid, round(flt(res.advance_paid)))
		remaining = 0 if ota_prepaid and flt(f.balance) <= 1 else max(0, round(grand - paid))
		if flt(f.balance) > 1 and not ota_prepaid:
			remaining = round(flt(f.balance))
		if remaining > 0 and f.status != "Closed":
			guest_receivable_total += remaining
		badge = _payment_badge(grand, paid, remaining, ota_prepaid)

		bill_rows.append({
			"folio": f.name,
			"reservation": f.reservation,
			"guest_name": f.guest_name or (res.guest_name if res else f.guest) or "",
			"room_number": room_num_map.get(res.room) if res and res.room else "",
			"room_type_name": rt_name_map.get(res.room_type) if res and res.room_type else "",
			"stay_status": res.status if res else f.status,
			"folio_status": f.status,
			"invoice_number": f.invoice_number,
			"source": res.source if res else "Manual",
			"channel": (res.channel or res.source) if res else "Direct",
			"ota_ref": res.ota_ref if res else None,
			"ota_prepaid": ota_prepaid,
			"check_in_date": str(res.check_in_date) if res else "",
			"check_out_date": str(res.check_out_date) if res else "",
			"nights": cint(res.nights) if res else 0,
			"subtotal": subtotal,
			"pb1_amount": tax_amt,
			"grand_total": grand,
			"paid": paid,
			"remaining": remaining,
			"payment_status": badge,
		})

	for r in res_rows:
		if r.name in seen_res or r.status not in ("Confirmed", "Checked In", "Held", "Pending Payment"):
			continue
		is_ota = r.source == "OTA" or bool(r.ota_ref)
		ota_prepaid = bool(is_ota and not cint(r.is_pay_at_hotel))
		subtotal = round(flt(r.amount_before_tax))
		tax_amt = round(flt(r.tax_amount))
		grand = round(flt(r.amount_after_tax))
		paid = round(flt(r.advance_paid))
		remaining = 0 if ota_prepaid else max(0, grand - paid)
		if remaining > 0 and r.status in ("Confirmed", "Checked In"):
			guest_receivable_total += remaining
		badge = _payment_badge(grand, paid, remaining, ota_prepaid)
		bill_rows.append({
			"folio": None,
			"reservation": r.name,
			"guest_name": r.guest_name or r.guest or "",
			"room_number": room_num_map.get(r.room) if r.room else "",
			"room_type_name": rt_name_map.get(r.room_type) if r.room_type else "",
			"stay_status": r.status,
			"folio_status": "Pending Open",
			"invoice_number": None,
			"source": r.source or "Manual",
			"channel": r.channel or r.source or "Direct",
			"ota_ref": r.ota_ref,
			"ota_prepaid": ota_prepaid,
			"check_in_date": str(r.check_in_date),
			"check_out_date": str(r.check_out_date),
			"nights": cint(r.nights or 1),
			"subtotal": subtotal,
			"pb1_amount": tax_amt,
			"grand_total": grand,
			"paid": paid,
			"remaining": remaining,
			"payment_status": badge,
		})

	# OTA Reconciliation Summary (Traveloka, Tiket.com, Agoda, Booking.com, Expedia)
	configured_pcts = channel_commission_pcts()
	ota_groups: dict[str, dict] = {}
	ota_bookings: list[dict] = []
	ota_net_receivable = 0.0

	for r in res_rows:
		if r.source != "OTA" and not r.ota_ref:
			continue
		ch = r.channel or "OTA"
		pct = configured_pcts.get(ch) or DEFAULT_OTA_COMMISSION_PCTS.get(ch, 15.0)
		gross = round(flt(r.amount_after_tax))
		base = round(flt(r.amount_before_tax) or (gross / 1.1 if gross else 0))
		comm = round(flt(r.commission_amount) or (base * pct / 100.0))
		net_payout = max(0, gross - comm)
		is_prepaid = not cint(r.is_pay_at_hotel)
		if is_prepaid and r.status in ("Confirmed", "Checked In", "Checked Out"):
			ota_net_receivable += net_payout

		g = ota_groups.setdefault(ch, {
			"channel": ch,
			"bookings": 0,
			"gross_total": 0,
			"commission_pct": pct,
			"commission_total": 0,
			"net_payout": 0,
		})
		g["bookings"] += 1
		g["gross_total"] += gross
		g["commission_total"] += comm
		g["net_payout"] += net_payout

		ota_bookings.append({
			"reservation": r.name,
			"channel": ch,
			"ota_ref": r.ota_ref or "-",
			"guest_name": r.guest_name or "",
			"room_number": room_num_map.get(r.room) if r.room else "",
			"check_in_date": str(r.check_in_date),
			"check_out_date": str(r.check_out_date),
			"status": r.status,
			"payment_model": "OTA Prepaid" if is_prepaid else "Pay at Hotel",
			"gross_total": gross,
			"commission_amount": comm,
			"net_payout": net_payout,
		})

	# Pending Allowance Requests waiting for Finance/Owner approval
	pending_allowances = []
	if frappe.db.exists("DocType", "Allowance Request"):
		pending_allowances = frappe.get_all(
			"Allowance Request",
			filters={"property": property, "status": "Pending"},
			fields=["name", "folio", "reservation", "amount", "gst_rate", "reason", "requested_by", "requested_on"],
			order_by="requested_on desc",
			limit=30,
		)
		for pa in pending_allowances:
			pa["requested_on"] = str(pa.requested_on)
			pa["guest_name"] = folio_guest_map.get(pa.folio, "")

	total_collected = round(sum(collections_by_mode.values()))

	return {
		"date": str(today),
		"date_from": str(start_date),
		"date_to": str(end_date),
		"property": {
			"name": property,
			"property_name": prop_doc.get("property_name") or property,
			"legal_name": prop_doc.get("legal_name") or prop_doc.get("property_name") or property,
			"npwp": prop_doc.get("gstin") or "-",
			"address": ", ".join(x for x in [prop_doc.get("address_line"), prop_doc.get("city")] if x) or "Indonesia",
			"phone": prop_doc.get("phone") or "-",
			"currency": prop_doc.get("currency") or "IDR",
			"pb1_rate": PB1_FLAT_RATE,
			"service_charge_pct": flt(prop_doc.get("room_levy_percent") or 0),
		},
		"policies": {
			"tax_scheme": "Flat 10% PB1 (Tanpa Service Charge)",
			"use_cashier_tills": bool(cint(get_setting(property, "use_cashier_tills", 0))),
			"strict_finance_approval": bool(cint(get_setting(property, "strict_finance_approval", 0))),
			"allowance_approval": get_setting(property, "allowance_approval", "Hotel Admin or Finance"),
		},
		"can": {
			"bill": bool(frappe.has_permission("Folio", "bill")),
			"approve_finance": is_supervisor(),
		},
		"kpis": {
			"room_revenue": round(room_revenue),
			"extra_revenue": round(extra_revenue),
			"total_revenue_before_tax": round(room_revenue + extra_revenue),
			"pb1_total": round(pb1_total),
			"total_collected": total_collected,
			"refunds_total": round(refunds_total),
			"net_cash_in": round(total_collected - refunds_total),
			"guest_receivable": round(guest_receivable_total),
			"ota_net_receivable": round(ota_net_receivable),
			"collections_by_mode": {k: round(v) for k, v in collections_by_mode.items()},
		},
		"extra_presets": EXTRA_PRESETS,
		"payment_modes": PAYMENT_MODES_ID,
		"folios": bill_rows,
		"ota_summary": sorted(ota_groups.values(), key=lambda x: x["gross_total"], reverse=True),
		"ota_bookings": ota_bookings,
		"pending_allowances": pending_allowances,
		"audit_trail": audit_rows[:40],
		"voided_count": len(voided_originals),
	}


@frappe.whitelist(methods=["POST"])
@require_perm("Folio", "bill")
def finance_ensure_folio(reservation: str):
	"""Open (or return) the Guest Folio for a reservation and ensure booked stay
	nights are visible for prepayment before check-in."""
	res = frappe.get_doc("Reservation", reservation)
	assert_property_access(res.property)
	from kamra.folio import open_folio

	folio_name = open_folio(res)
	return {"ok": True, "folio": folio_name, "reservation": res.name}


@frappe.whitelist()
@require_perm("Folio", "view_folio")
def finance_nota_data(folio: str | None = None, reservation: str | None = None, hide_ota_room_rate: int = 0):
	"""Build exact server-computed data for printing Nota Resmi A4 or
	Nota 3 Rangkap (Dot-Matrix 3-Ply NCR: Putih/Merah/Kuning)."""
	folio_doc = None
	res_doc = None
	if folio:
		folio_doc = frappe.get_doc("Folio", folio)
		assert_property_access(folio_doc.property)
		if folio_doc.reservation:
			res_doc = frappe.get_doc("Reservation", folio_doc.reservation)
		prop_name = folio_doc.property
	elif reservation:
		res_doc = frappe.get_doc("Reservation", reservation)
		assert_property_access(res_doc.property)
		prop_name = res_doc.property
		existing = frappe.db.get_value("Folio", {"reservation": res_doc.name, "folio_type": "Guest"}, "name")
		if existing:
			folio_doc = frappe.get_doc("Folio", existing)
	else:
		frappe.throw(_("Pilih folio atau reservasi terlebih dahulu."))

	prop = frappe.db.get_value(
		"Property", prop_name,
		["property_name", "legal_name", "gstin", "address_line", "city", "state",
		 "phone", "email", "website", "currency", "invoice_footer"],
		as_dict=True,
	) or {}

	room_info = {}
	if res_doc and res_doc.room:
		fields = ["room_number", "floor", "room_type"]
		for extra in ("building", "room_view"):
			if frappe.db.has_column("Room", extra):
				fields.append(extra)
		room_info = frappe.db.get_value("Room", res_doc.room, fields, as_dict=True) or {}

	rt_name = ""
	if res_doc and res_doc.room_type:
		rt_name = frappe.db.get_value("Room Type", res_doc.room_type, "room_type_name") or res_doc.room_type

	is_ota = bool(res_doc and (res_doc.source == "OTA" or res_doc.ota_ref))
	ota_prepaid = bool(is_ota and not cint(res_doc.is_pay_at_hotel))
	mask_room = bool(cint(hide_ota_room_rate)) and ota_prepaid

	lines: list[dict] = []
	voided_ids: set[str] = set()
	if folio_doc:
		voided_ids = {c.reversal_of for c in folio_doc.charges if c.get("reversal_of")}
		for c in folio_doc.charges:
			if c.get("reversal_of") or c.name in voided_ids:
				continue
			is_room_line = c.charge_type in ("Room", "Rate Adjustment")
			if mask_room and is_room_line:
				continue
			lines.append({
				"row": c.name,
				"posting_date": str(c.posting_date or ""),
				"charge_type": c.charge_type,
				"description": c.description or c.charge_type,
				"qty": cint(c.qty or 1),
				"amount": round(flt(c.amount)),
				"pb1_rate": flt(c.gst_rate or 0),
				"pb1_amount": round(flt(c.gst_amount)),
				"total": round(flt(c.total)),
				"can_void": c.charge_type not in ("Room", "Rate Adjustment", "Allowance", "Discount"),
			})

	# If folio has no room charges posted yet (e.g., prepaid before check-in), include projected stay lines
	if not lines and res_doc and not mask_room and flt(res_doc.amount_after_tax) > 0:
		base = round(flt(res_doc.amount_before_tax))
		tax = round(flt(res_doc.tax_amount))
		lines.append({
			"row": "stay-estimate",
			"posting_date": str(res_doc.check_in_date),
			"charge_type": "Room",
			"description": f"Sewa Kamar {room_info.get('room_number') or ''} ({rt_name}) · {res_doc.nights} malam".strip(),
			"qty": cint(res_doc.nights or 1),
			"amount": base,
			"pb1_rate": PB1_FLAT_RATE,
			"pb1_amount": tax,
			"total": base + tax,
			"can_void": False,
		})

	subtotal = sum(x["amount"] for x in lines)
	pb1_amount = sum(x["pb1_amount"] for x in lines)
	grand_total = sum(x["total"] for x in lines)

	payments: list[dict] = []
	if folio_doc:
		for p in folio_doc.payments:
			payments.append({
				"row": p.name,
				"posting_date": str(p.posting_date or ""),
				"mode": p.mode or "Cash",
				"payment_kind": p.payment_kind or "Payment",
				"reference": p.reference or "",
				"amount": round(flt(p.amount)),
				"is_refund": flt(p.amount) < 0,
			})
	elif res_doc and flt(res_doc.advance_paid) > 0:
		payments.append({
			"row": "advance",
			"posting_date": str(res_doc.check_in_date),
			"mode": "Transfer / Advance",
			"payment_kind": "Advance",
			"reference": res_doc.ota_ref or "Pembayaran di Muka",
			"amount": round(flt(res_doc.advance_paid)),
			"is_refund": False,
		})

	paid_total = sum(p["amount"] for p in payments)
	remaining = 0 if (ota_prepaid and not mask_room and not any(x["charge_type"] != "Room" for x in lines)) else max(0, grand_total - paid_total)
	if mask_room:
		remaining = max(0, grand_total - paid_total)
	elif folio_doc and flt(folio_doc.charges_total) > 0 and not ota_prepaid:
		remaining = max(0, round(flt(folio_doc.balance)))

	status_stamp = "OTA PREPAID" if (ota_prepaid and remaining <= 1) else ("LUNAS" if remaining <= 1 and grand_total > 0 else "BELUM LUNAS")
	operator_name = frappe.db.get_value("User", frappe.session.user, "full_name") or frappe.session.user

	return {
		"hotel": {
			"name": prop.get("property_name") or "The Hope Heritage",
			"legal_name": prop.get("legal_name") or prop.get("property_name") or "The Hope Heritage",
			"npwp": prop.get("gstin") or "-",
			"address": ", ".join(x for x in [prop.get("address_line"), prop.get("city"), prop.get("state")] if x) or "Indonesia",
			"phone": prop.get("phone") or "-",
			"email": prop.get("email") or "-",
			"website": prop.get("website") or "www.thehopeheritage.com",
			"footer": prop.get("invoice_footer") or "Terima kasih telah menginap di The Hope Heritage.",
		},
		"document": {
			"folio": folio_doc.name if folio_doc else None,
			"invoice_number": (folio_doc.invoice_number if folio_doc else None) or f"DRAFT-{(res_doc.name if res_doc else folio_doc.name)}",
			"folio_status": folio_doc.status if folio_doc else "Pending Open",
			"printed_at": str(now_datetime())[:16],
			"operator_name": operator_name,
			"hide_ota_room_rate": mask_room,
			"status_stamp": status_stamp,
		},
		"stay": {
			"reservation": res_doc.name if res_doc else None,
			"guest_name": (folio_doc.guest_name if folio_doc else None) or (res_doc.guest_name if res_doc else ""),
			"guest_phone": frappe.db.get_value("Guest", res_doc.guest, "phone") if (res_doc and res_doc.guest) else "",
			"room_number": room_info.get("room_number") or "-",
			"building": room_info.get("building") or "",
			"floor": room_info.get("floor") or "",
			"room_view": room_info.get("room_view") or "",
			"room_type_name": rt_name,
			"check_in_date": str(res_doc.check_in_date) if res_doc else "-",
			"check_out_date": str(res_doc.check_out_date) if res_doc else "-",
			"nights": cint(res_doc.nights) if res_doc else 0,
			"channel": (res_doc.channel or res_doc.source) if res_doc else "Direct",
			"ota_ref": res_doc.ota_ref if res_doc else None,
			"ota_prepaid": ota_prepaid,
		},
		"lines": lines,
		"payments": payments,
		"totals": {
			"subtotal": subtotal,
			"service_charge": 0,
			"pb1_rate": PB1_FLAT_RATE,
			"pb1_amount": pb1_amount,
			"grand_total": grand_total,
			"paid_total": paid_total,
			"remaining": remaining,
		},
		"ply_legend": [
			{"ply": 1, "color": "Putih", "recipient": "Tamu (Original)"},
			{"ply": 2, "color": "Merah / Pink", "recipient": "Front Office / Kasir"},
			{"ply": 3, "color": "Kuning", "recipient": "Accounting / Arsip"},
		],
		"registration": {
			"id_type": (getattr(res_doc, "id_type", "") or "") if res_doc else "",
			"id_number": (getattr(res_doc, "id_number", "") or "") if res_doc else "",
			"terms_accepted": bool(cint(getattr(res_doc, "terms_accepted", 0) or 0)) if res_doc else False,
			"terms_accepted_on": str(getattr(res_doc, "terms_accepted_on", "") or "")[:16] if res_doc else "",
			"signature": (getattr(res_doc, "precheckin_signature", "") or "") if res_doc else "",
			"signature_source": (getattr(res_doc, "signature_source", "") or "") if res_doc else "",
			"group_rooms": (
				[
					frappe.db.get_value("Room", rn, "room_number") or rn
					for rn in frappe.get_all(
						"Reservation",
						filters={"group_booking": res_doc.group_booking, "status": ("!=", "Cancelled")},
						pluck="room",
					)
					if rn
				]
				if (res_doc and getattr(res_doc, "group_booking", None))
				else ([room_info.get("room_number")] if room_info.get("room_number") else [])
			),
		},
	}


@frappe.whitelist(methods=["POST"])
@require_perm("Folio", "bill")
def finance_quick_extra(
	folio: str,
	preset_key: str,
	amount: float,
	description: str | None = None,
	qty: int = 1,
):
	"""Post an in-house extra charge through Kamra's canonical add_folio_charge
	with flat 10% PB1 (0% separate Service Charge)."""
	preset = EXTRA_PRESET_MAP.get((preset_key or "").strip())
	charge_type = preset["charge_type"] if preset else "Misc"
	tax_rate = preset["tax_rate"] if preset else PB1_FLAT_RATE
	unit_amt = flt(amount)
	q = max(1, cint(qty or 1))
	if unit_amt <= 0:
		frappe.throw(_("Nominal biaya ekstra harus lebih besar dari 0."))
	total_base = round(unit_amt * q)
	desc = (description or "").strip() or (preset["label"] if preset else "Biaya Tambahan")
	if q > 1:
		desc = f"{desc} (x{q})"

	from kamra.api import add_folio_charge
	doc = add_folio_charge(
		folio=folio,
		charge_type=charge_type,
		description=desc,
		amount=total_base,
		gst_rate=tax_rate,
		levy=0,
	)
	return {"ok": True, "folio": folio, "balance": flt(doc.get("balance")), "grand_total": flt(doc.get("grand_total"))}


@frappe.whitelist(methods=["POST"])
@require_perm("Folio", "bill")
def finance_quick_pay(
	folio: str | None = None,
	reservation: str | None = None,
	mode: str = "QRIS",
	amount: float = 0,
	reference: str | None = None,
	kind: str = "Payment",
	issue_invoice: int = 0,
	idempotency_key: str | None = None,
):
	"""Record payment directly (no mandatory shift till when use_cashier_tills=0)
	via Kamra's canonical add_folio_payment. Auto-opens the reservation's folio
	if needed, and optionally closes/issues the invoice number once settled."""
	if not folio:
		if not reservation:
			frappe.throw(_("Pilih folio atau reservasi terlebih dahulu."))
		ensured = finance_ensure_folio(reservation)
		folio = ensured["folio"]

	amt = round(flt(amount))
	if amt <= 0:
		frappe.throw(_("Nominal pembayaran harus lebih besar dari 0."))

	from kamra.api import add_folio_payment, close_folio
	res_doc = add_folio_payment(
		folio=folio,
		mode=mode,
		amount=amt,
		reference=(reference or "").strip() or None,
		kind=kind,
		idempotency_key=idempotency_key,
	)
	invoice_number = res_doc.get("invoice_number")
	if cint(issue_invoice) and flt(res_doc.get("balance")) <= 1 and res_doc.get("status") != "Closed":
		closed = close_folio(folio=folio)
		invoice_number = closed.get("invoice_number") or invoice_number

	return {
		"ok": True,
		"folio": folio,
		"paid": amt,
		"balance": flt(res_doc.get("balance")),
		"invoice_number": invoice_number,
	}


@frappe.whitelist(methods=["POST"])
@require_perm("Folio", "bill")
def finance_approve_void(folio: str, charge_row: str, reason: str):
	"""Finance/Owner-only charge void through Kamra's canonical void_folio_charge."""
	note = (reason or "").strip()
	if not note:
		frappe.throw(_("Alasan pembatalan tagihan (Void) wajib diisi."))
	from kamra.api import void_folio_charge
	return void_folio_charge(folio=folio, charge_row=charge_row, reason=note)


@frappe.whitelist(methods=["POST"])
@require_perm("Folio", "bill")
def finance_approve_discount(folio: str, amount: float, reason: str, gst_rate: float = PB1_FLAT_RATE):
	"""Finance/Owner-only manual discount (allowance) through Kamra's canonical post_allowance."""
	note = (reason or "").strip()
	if not note:
		frappe.throw(_("Alasan diskon manual wajib diisi."))
	if not is_supervisor():
		frappe.throw(
			_("Diskon manual hanya dapat disetujui oleh Finance atau Owner (Hotel Admin)."),
			frappe.PermissionError,
		)
	from kamra.api import post_allowance
	return post_allowance(folio=folio, amount=round(flt(amount)), reason=note, gst_rate=flt(gst_rate))


@frappe.whitelist(methods=["POST"])
@require_perm("Folio", "bill")
def finance_approve_refund(folio: str, amount: float, mode: str, reason: str):
	"""Finance/Owner-only refund through Kamra's canonical refund_folio_payment."""
	note = (reason or "").strip()
	if not note:
		frappe.throw(_("Alasan refund wajib diisi."))
	from kamra.api import refund_folio_payment
	return refund_folio_payment(folio=folio, amount=round(flt(amount)), mode=mode, reason=note)
