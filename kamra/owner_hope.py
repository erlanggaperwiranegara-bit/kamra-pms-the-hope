# Copyright (c) 2027, HeyKoala and contributors
# For license information, please see license.txt

"""Owner / Management Executive 360° Dashboard for The Hope Heritage.

Consolidates live metrics across all 5 hotel departments into a single fast
executive call with zero raw SQL bypassing permissions:
1. 78-Room Occupancy & Status across Gedung Timur (38) vs Gedung Barat (40),
   Lantai 1-3, Room Types, and View (Pool vs Garden).
2. Revenue, flat 10% PB1 tax, payment collections, OTA/channel breakdown,
   and Finance-approved Void/Discount/Refund counts.
3. Live status of all 5 Public Areas (Taman, Auditorium, Kolam Renang,
   Area Bermain Anak, Rooftop).
4. Housekeeping queue health & Maintenance tickets, locked assets, monthly
   repair cost, and Preventive Maintenance alerts.
5. Actionable Executive Alerts & immutable cross-department Audit Log.
"""

from __future__ import annotations

from datetime import date, timedelta

import frappe
from frappe import _
from frappe.utils import cint, flt, getdate, nowdate

from kamra.authz import ADMIN, assert_property_access, require_perm

OWNER_VIEW_ROLES = set(ADMIN) | {"Owner", "Finance", "Night Auditor"}


def period_date_range(period: str | None, today: date | str | None = None) -> tuple[date, date, str]:
	"""Return (from_date, to_date, Indonesian label) for 'today', '7d', or 'month'."""
	d_today = getdate(today) if isinstance(today, str) else (today or getdate(nowdate()))
	key = (period or "today").strip().lower()
	if key == "7d":
		return d_today - timedelta(days=6), d_today, "7 Hari Terakhir"
	if key == "month":
		return d_today.replace(day=1), d_today, "Bulan Ini (MTD)"
	return d_today, d_today, "Hari Ini"


def compute_occupancy_metrics(rooms_sold: int, total_rooms: int, room_revenue: float) -> tuple[float, float, float]:
	"""Return (occupancy_pct, adr, revpar) rounded cleanly."""
	tot = max(0, cint(total_rooms))
	sold = max(0, cint(rooms_sold))
	rev = max(0.0, flt(room_revenue))
	occ_pct = round((sold / tot) * 100.0, 1) if tot > 0 else 0.0
	adr = round(rev / sold, 0) if sold > 0 else 0.0
	revpar = round(rev / tot, 0) if tot > 0 else 0.0
	return occ_pct, adr, revpar


def build_executive_alerts(counts: dict) -> list[dict]:
	"""Build prioritized executive alerts with 1-click drill-down routes."""
	alerts: list[dict] = []
	if cint(counts.get("holds_overdue")) > 0:
		alerts.append({
			"severity": "critical",
			"department": "FO",
			"route": "/fo-hope",
			"title": f"{cint(counts['holds_overdue'])} Reservasi HOLD melewati batas 24 jam",
			"detail": "Butuh keputusan manual FO (Perpanjang / Konfirmasi / Lepas).",
		})
	if cint(counts.get("maint_lock_requests")) > 0:
		alerts.append({
			"severity": "critical",
			"department": "Maintenance",
			"route": "/maintenance-hope",
			"title": f"{cint(counts['maint_lock_requests'])} Permintaan Kunci Kamar/Area ke MAINTENANCE",
			"detail": "Teknisi menunggu persetujuan FO/Owner untuk mengunci lokasi rusak.",
		})
	if cint(counts.get("hk_urgent_b2b")) > 0:
		alerts.append({
			"severity": "warning",
			"department": "Housekeeping",
			"route": "/housekeeping-hope",
			"title": f"{cint(counts['hk_urgent_b2b'])} Kamar Dirty Back-to-Back tiba hari ini",
			"detail": "Prioritas utama pembersihan Housekeeping sebelum check-in 14:00.",
		})
	pending_fo_total = cint(counts.get("rooms_pending_fo")) + cint(counts.get("areas_pending_fo")) + cint(counts.get("maint_waiting_fo"))
	if pending_fo_total > 0:
		alerts.append({
			"severity": "warning",
			"department": "FO",
			"route": "/fo-hope",
			"title": f"{pending_fo_total} Item menunggu Verifikasi ACC FO",
			"detail": (
				f"{cint(counts.get('rooms_pending_fo'))} kamar HK · "
				f"{cint(counts.get('areas_pending_fo'))} area umum · "
				f"{cint(counts.get('maint_waiting_fo'))} perbaikan Maintenance."
			),
		})
	if cint(counts.get("preventive_overdue")) > 0:
		alerts.append({
			"severity": "warning",
			"department": "Maintenance",
			"route": "/maintenance-hope",
			"title": f"{cint(counts['preventive_overdue'])} Jadwal Perawatan Berkala terlambat",
			"detail": "Cek tab Preventive Maintenance untuk 5 Area Umum & peralatan gedung.",
		})
	if cint(counts.get("unpaid_arrivals_today")) > 0:
		alerts.append({
			"severity": "info",
			"department": "Keuangan",
			"route": "/finance-hope",
			"title": f"{cint(counts['unpaid_arrivals_today'])} Tamu tiba hari ini belum lunas 100%",
			"detail": "Check-in otomatis tertahan sampai pelunasan 100% atau OTA Prepaid.",
		})
	return alerts


def _assert_owner_dashboard_access():
	roles = set(frappe.get_roles(frappe.session.user))
	if not (roles & OWNER_VIEW_ROLES):
		frappe.throw(
			_("Dashboard Owner Executive hanya dapat diakses oleh Owner, Finance, atau Hotel Admin."),
			frappe.PermissionError,
		)


@frappe.whitelist(methods=["GET"])
@require_perm("Folio", "view_folio")
def owner_executive_dashboard(property: str, period: str = "today"):
	"""Consolidated 360° Owner Executive Dashboard for The Hope Heritage."""
	assert_property_access(property)
	_assert_owner_dashboard_access()

	today = getdate(nowdate())
	from_dt, to_dt, period_label = period_date_range(period, today)
	from_str = str(from_dt)
	to_str = str(to_dt)
	month_start = str(today.replace(day=1))

	# 1. Rooms inventory (78 rooms: Timur vs Barat, Lantai 1-3, Room Types, View)
	room_fields = ["name", "room_number", "room_type", "floor", "housekeeping_status", "occupancy_status"]
	has_building = frappe.db.has_column("Room", "building")
	has_view = frappe.db.has_column("Room", "room_view")
	if has_building:
		room_fields.append("building")
	if has_view:
		room_fields.append("room_view")

	rooms = frappe.get_all("Room", filters={"property": property}, fields=room_fields, order_by="room_number asc")
	rt_map = {
		rt.name: rt.room_type_name or rt.name
		for rt in frappe.get_all("Room Type", filters={"property": property}, fields=["name", "room_type_name"])
	}

	room_counts = {
		"total": 0,
		"occupied": 0,
		"ready": 0,
		"dirty": 0,
		"pending_fo": 0,
		"maintenance": 0,
	}
	wings: dict[str, dict] = {}
	floors: dict[str, dict] = {}
	room_types: dict[str, dict] = {}
	views: dict[str, dict] = {}

	def _bump(bucket: dict, r):
		bucket["total"] += 1
		if r.occupancy_status == "Occupied":
			bucket["occupied"] += 1
		elif r.housekeeping_status == "Out of Order":
			bucket["maintenance"] += 1
		elif r.housekeeping_status == "Ready":
			bucket["ready"] += 1
		elif r.housekeeping_status == "Clean":
			bucket["pending_fo"] += 1
		else:
			bucket["dirty"] += 1

	def _new_bucket(label: str) -> dict:
		return {"label": label, "total": 0, "occupied": 0, "ready": 0, "dirty": 0, "pending_fo": 0, "maintenance": 0}

	for r in rooms:
		_bump(room_counts, r)
		raw_w = (r.get("building") or "Utama").strip() if has_building else "Utama"
		w_label = f"Gedung {raw_w}" if raw_w in ("Timur", "Barat") else raw_w
		_bump(wings.setdefault(w_label, _new_bucket(w_label)), r)

		f_label = f"Lantai {r.floor}" if r.floor else "Lantai -"
		_bump(floors.setdefault(f_label, _new_bucket(f_label)), r)

		rt_label = rt_map.get(r.room_type, r.room_type or "Standard")
		_bump(room_types.setdefault(rt_label, _new_bucket(rt_label)), r)

		v_label = (r.get("room_view") or "Standard") if has_view else "Standard"
		_bump(views.setdefault(v_label, _new_bucket(v_label)), r)

	for group in (wings, floors, room_types, views):
		for b in group.values():
			b["occupancy_pct"] = round((b["occupied"] / b["total"]) * 100.0, 1) if b["total"] else 0.0

	# 2. Reservations movement, HOLDs & Channel/OTA mix
	active_res = frappe.get_all(
		"Reservation",
		filters={
			"property": property,
			"status": ("in", ["Confirmed", "Checked In", "Checked Out", "Held", "Pending Payment"]),
			"check_in_date": ("<=", to_str),
			"check_out_date": (">=", from_str),
		},
		fields=[
			"name", "status", "check_in_date", "check_out_date", "room", "source",
			"channel", "amount_after_tax", "hold_expires_on", "is_pay_at_hotel",
		],
	)

	arrivals_today = 0
	departures_today = 0
	in_house_count = 0
	holds_active = 0
	holds_overdue = 0
	unpaid_arrivals_today = 0
	today_arrival_rooms: set[str] = set()
	channel_mix: dict[str, dict] = {}
	now_dt = frappe.utils.now_datetime()

	# Fetch open folios for balance checks
	folios_by_res = {}
	res_names = [r.name for r in active_res]
	if res_names:
		for f in frappe.get_all(
			"Folio",
			filters={"reservation": ("in", res_names)},
			fields=["name", "reservation", "balance", "charges_total", "payments_total"],
		):
			folios_by_res[f.reservation] = f

	for r in active_res:
		ci = getdate(r.check_in_date) if r.check_in_date else None
		co = getdate(r.check_out_date) if r.check_out_date else None
		is_ota_prepaid = bool(r.source == "OTA" and not cint(r.is_pay_at_hotel))
		if r.status == "Checked In":
			in_house_count += 1
		if ci == today and r.status in ("Confirmed", "Checked In", "Held", "Pending Payment"):
			arrivals_today += 1
			if r.room:
				today_arrival_rooms.add(r.room)
			fol = folios_by_res.get(r.name)
			bal = flt(fol.balance) if fol else flt(r.amount_after_tax)
			if r.status == "Confirmed" and not is_ota_prepaid and bal > 1:
				unpaid_arrivals_today += 1
		if co == today and r.status in ("Checked In", "Checked Out"):
			departures_today += 1
		if r.status in ("Held", "Pending Payment"):
			holds_active += 1
			if r.hold_expires_on and frappe.utils.get_datetime(r.hold_expires_on) < now_dt:
				holds_overdue += 1

		if r.status in ("Confirmed", "Checked In", "Checked Out"):
			ch = (r.channel or r.source or "Direct").strip() or "Direct"
			row = channel_mix.setdefault(ch, {"channel": ch, "bookings": 0, "revenue": 0.0})
			row["bookings"] += 1
			row["revenue"] = round(row["revenue"] + flt(r.amount_after_tax), 2)

	channel_rows = sorted(channel_mix.values(), key=lambda x: x["revenue"], reverse=True)

	# 3. Financial Summary (Charges, PB1 10%, Payments, Receivables, Voids/Allowances)
	all_folios = frappe.get_all(
		"Folio",
		filters={"property": property},
		fields=["name", "reservation", "status", "balance"],
	)
	folio_names = [f.name for f in all_folios]
	room_rev = 0.0
	fnb_rev = 0.0
	other_rev = 0.0
	pb1_tax = 0.0
	allowances_total = 0.0
	void_count = 0
	allowance_count = 0
	collections_total = 0.0
	refunds_total = 0.0
	collections_by_mode: dict[str, float] = {}

	if folio_names:
		charges = frappe.get_all(
			"Folio Charge",
			filters={
				"parent": ("in", folio_names),
				"parenttype": "Folio",
				"posting_date": ("between", [from_str, to_str]),
			},
			fields=["charge_type", "amount", "gst_amount", "reversal_of"],
		)
		for ch in charges:
			if ch.get("reversal_of"):
				void_count += 1
				pb1_tax += flt(ch.gst_amount)
				room_rev += flt(ch.amount)
				continue
			amt = flt(ch.amount)
			tax = flt(ch.gst_amount)
			ctype = (ch.charge_type or "").lower()
			if amt < 0 or "allowance" in ctype or "discount" in ctype:
				allowances_total += abs(amt)
				allowance_count += 1
				continue
			pb1_tax += tax
			if "room" in ctype or "stay" in ctype or "rate" in ctype:
				room_rev += amt
			elif "pos" in ctype or "food" in ctype or "f&b" in ctype or "restaurant" in ctype or "minibar" in ctype:
				fnb_rev += amt
			else:
				other_rev += amt

		payments = frappe.get_all(
			"Folio Payment",
			filters={
				"parent": ("in", folio_names),
				"parenttype": "Folio",
				"posting_date": ("between", [from_str, to_str]),
			},
			fields=["mode", "amount"],
		)
		for p in payments:
			amt = flt(p.amount)
			mode = p.mode or "Lainnya"
			if amt < 0:
				refunds_total += abs(amt)
			else:
				collections_total += amt
				collections_by_mode[mode] = round(collections_by_mode.get(mode, 0.0) + amt, 2)

	gross_revenue = round(room_rev + fnb_rev + other_rev + pb1_tax - allowances_total, 2)
	# Open guest balances & OTA receivables
	open_guest_balance = 0.0
	ota_receivables = 0.0
	open_res_ids = [f.reservation for f in all_folios if f.status == "Open" and flt(f.balance) > 0 and f.reservation]
	ota_res_set: set[str] = set()
	if open_res_ids:
		for rr in frappe.get_all(
			"Reservation",
			filters={"name": ("in", open_res_ids), "source": "OTA", "is_pay_at_hotel": 0},
			pluck="name",
		):
			ota_res_set.add(rr)
	for f in all_folios:
		if f.status == "Open" and flt(f.balance) > 0:
			if f.reservation in ota_res_set:
				ota_receivables += flt(f.balance)
			else:
				open_guest_balance += flt(f.balance)

	# Occupancy KPIs
	occ_pct, adr, revpar = compute_occupancy_metrics(
		room_counts["occupied"],
		room_counts["total"],
		room_rev if room_rev > 0 else gross_revenue,
	)

	# 4. 5 Public Areas
	public_areas = []
	areas_pending_fo = 0
	areas_needs_clean = 0
	areas_maintenance = 0
	if frappe.db.exists("DocType", "Public Area"):
		for a in frappe.get_all(
			"Public Area",
			filters={"property": property},
			fields=[
				"name", "area_name", "category", "area_status",
				"event_name", "pending_note", "maintenance_reason", "last_verified_on",
			],
			order_by="area_code asc, area_name asc",
		):
			if a.area_status == "Pending Verification":
				areas_pending_fo += 1
			elif a.area_status == "Needs Cleaning":
				areas_needs_clean += 1
			elif a.area_status == "Maintenance":
				areas_maintenance += 1
			public_areas.append({
				**a,
				"last_verified_on": str(a.last_verified_on)[:16] if a.last_verified_on else None,
			})

	# 5. Housekeeping & Maintenance operational health
	hk_urgent_b2b = sum(
		1 for r in rooms
		if r.occupancy_status != "Occupied"
		and r.housekeeping_status == "Dirty"
		and r.name in today_arrival_rooms
	)
	lost_found_open = 0
	if frappe.db.exists("DocType", "Lost And Found Item"):
		lost_found_open = frappe.db.count("Lost And Found Item", {"property": property, "status": "In Storage"})

	has_maint_ext = frappe.db.has_column("Service Ticket", "repair_cost")
	tk_fields = ["name", "status", "priority", "creation", "resolved_on"]
	if has_maint_ext:
		tk_fields.extend(["lock_requested", "repair_cost"])
	maint_tickets = frappe.get_all(
		"Service Ticket",
		filters={"property": property, "category": "Maintenance"},
		fields=tk_fields,
		limit=300,
	)
	maint_open = sum(1 for t in maint_tickets if t.status in ("Open", "In Progress"))
	maint_waiting_fo = sum(1 for t in maint_tickets if t.status == "Resolved")
	maint_lock_requests = sum(
		1 for t in maint_tickets
		if has_maint_ext and cint(t.get("lock_requested")) and t.status in ("Open", "In Progress")
	)
	maint_cost_mtd = 0.0
	if has_maint_ext:
		for t in maint_tickets:
			ref = str(t.resolved_on or t.creation or "")[:10]
			if ref >= month_start and flt(t.get("repair_cost")) > 0:
				maint_cost_mtd += flt(t.get("repair_cost"))

	preventive_overdue = 0
	preventive_due_soon = 0
	if frappe.db.exists("DocType", "Maintenance Schedule"):
		for sc in frappe.get_all(
			"Maintenance Schedule",
			filters={"property": property, "active": 1},
			fields=["next_due_date", "last_done_date", "last_cost"],
		):
			if sc.next_due_date:
				delta = (getdate(sc.next_due_date) - today).days
				if delta < 0:
					preventive_overdue += 1
				elif delta <= 3:
					preventive_due_soon += 1
			if sc.last_done_date and str(sc.last_done_date) >= month_start and flt(sc.last_cost) > 0:
				maint_cost_mtd += flt(sc.last_cost)

	# 6. Immutable Audit Log across departments
	audit_logs = []
	if frappe.db.exists("DocType", "Room Status Log"):
		raw_logs = frappe.get_all(
			"Room Status Log",
			filters={"property": property},
			fields=[
				"name", "target_type", "room_number", "area_name",
				"from_status", "to_status", "action_type", "reason", "changed_by", "changed_on",
			],
			order_by="changed_on desc",
			limit=30,
		)
		actor_ids = {lg.changed_by for lg in raw_logs if lg.changed_by}
		actor_names = {}
		if actor_ids:
			for u in frappe.get_all("User", filters={"name": ("in", list(actor_ids))}, fields=["name", "full_name"]):
				actor_names[u.name] = u.full_name or u.name
		for lg in raw_logs:
			act = lg.action_type or ""
			dept = (
				"Maintenance" if ("maint" in act or "preventive" in act or "defect" in act)
				else ("Housekeeping" if ("hk_" in act or "clean" in act) else "Front Office")
			)
			audit_logs.append({
				"name": lg.name,
				"department": dept,
				"target": f"Kamar {lg.room_number}" if lg.room_number else (lg.area_name or lg.target_type),
				"transition": f"{lg.from_status or '-'} -> {lg.to_status}",
				"reason": lg.reason or "",
				"actor": actor_names.get(lg.changed_by, lg.changed_by or "-"),
				"logged_on": str(lg.changed_on)[:16] if lg.changed_on else "",
			})

	alert_counts = {
		"holds_overdue": holds_overdue,
		"maint_lock_requests": maint_lock_requests,
		"hk_urgent_b2b": hk_urgent_b2b,
		"rooms_pending_fo": room_counts["pending_fo"],
		"areas_pending_fo": areas_pending_fo,
		"maint_waiting_fo": maint_waiting_fo,
		"preventive_overdue": preventive_overdue,
		"unpaid_arrivals_today": unpaid_arrivals_today,
	}

	return {
		"property": property,
		"date": str(today),
		"period": period,
		"period_label": period_label,
		"from_date": from_str,
		"to_date": to_str,
		"occupancy": {
			**room_counts,
			"occupancy_pct": occ_pct,
			"adr": adr,
			"revpar": revpar,
			"arrivals_today": arrivals_today,
			"departures_today": departures_today,
			"in_house": in_house_count,
			"holds_active": holds_active,
			"holds_overdue": holds_overdue,
			"unpaid_arrivals_today": unpaid_arrivals_today,
		},
		"wings": sorted(wings.values(), key=lambda x: x["label"]),
		"floors": sorted(floors.values(), key=lambda x: x["label"]),
		"room_types": sorted(room_types.values(), key=lambda x: x["total"], reverse=True),
		"views": sorted(views.values(), key=lambda x: x["total"], reverse=True),
		"finance": {
			"gross_revenue": gross_revenue,
			"room_revenue": round(room_rev, 2),
			"fnb_revenue": round(fnb_rev, 2),
			"other_revenue": round(other_rev, 2),
			"pb1_tax": round(pb1_tax, 2),
			"pb1_rate_pct": 10.0,
			"service_charge_pct": 0.0,
			"allowances_total": round(allowances_total, 2),
			"allowance_count": allowance_count,
			"void_count": void_count,
			"collections_total": round(collections_total, 2),
			"refunds_total": round(refunds_total, 2),
			"collections_by_mode": [
				{"mode": m, "total": tot}
				for m, tot in sorted(collections_by_mode.items(), key=lambda kv: kv[1], reverse=True)
			],
			"open_guest_balance": round(open_guest_balance, 2),
			"ota_receivables": round(ota_receivables, 2),
		},
		"channels": channel_rows,
		"public_areas": public_areas,
		"departments": {
			"housekeeping": {
				"dirty_rooms": room_counts["dirty"],
				"urgent_b2b": hk_urgent_b2b,
				"pending_fo_rooms": room_counts["pending_fo"],
				"areas_needs_clean": areas_needs_clean,
				"areas_pending_fo": areas_pending_fo,
				"lost_found_open": lost_found_open,
			},
			"maintenance": {
				"open_tickets": maint_open,
				"lock_requests": maint_lock_requests,
				"waiting_fo_verify": maint_waiting_fo,
				"locked_rooms": room_counts["maintenance"],
				"locked_areas": areas_maintenance,
				"cost_mtd": round(maint_cost_mtd, 2),
				"preventive_overdue": preventive_overdue,
				"preventive_due_soon": preventive_due_soon,
			},
		},
		"alerts": build_executive_alerts(alert_counts),
		"audit_logs": audit_logs,
	}
