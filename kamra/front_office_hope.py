# Copyright (c) 2026, HeyKoala and contributors
# For license information, please see license.txt

"""Front Office module for The Hope Heritage built on Kamra's single write path.

All room/stay/money mutations flow through Kamra's canonical writers
(`set_housekeeping_status`, `confirm_pending_reservation`, `cancel_reservation`,
`check_in`, `check_out`, `move_reservation`, `create_booking`) while enforcing:

- Building (Timur 38 / Barat 40), Floor (1/2/3), and View (Pool 30 / Garden 48)
  master layout across 78 rooms.
- FO-centric verification: Housekeeping & Maintenance submit completion reports;
  only Front Desk / Hotel Admin promotes rooms to Ready or areas to Ready.
- Manual HOLD governance: when `manual_hold_decision_only` is enabled, holds
  never auto-cancel or auto-confirm; FO explicitly chooses EXTEND, CONFIRM,
  or RELEASE with an audit record.
- 5 Public Areas (Taman, Auditorium, Kolam Renang, Area Bermain Anak, Rooftop)
  with FO verification, event locking, and maintenance controls.
- Append-only immutable Room Status Log for every room and public area change.
"""

from __future__ import annotations

import calendar
import datetime as dt
import json

import frappe
from frappe import _
from frappe.utils import add_days, add_to_date, cint, flt, get_datetime, getdate, now_datetime

from kamra.authz import ADMIN, assert_property_access, require_perm
from kamra.floors import ensure_floor
from kamra.settings import clear_cache, get_setting

FO_APPROVER_ROLES = {"Front Desk", *ADMIN}

# Exact 78-room distribution from Master Requirement Bab 4 & Bab 21:
# - Gedung Timur: 38 rooms | Gedung Barat: 40 rooms
# - Lantai 1: 19 | Lantai 2: 34 | Lantai 3: 25
# - View Pool: 30 | View Garden: 48
# - Tarif 2027: Standar Non-AC 58 | Superior Non-AC 4 | Deluxe AC 8 | Family Suite AC 8 (sample split)
HOPE_ROOM_TYPES = [
	{"name": "Standar Non-AC", "code": "SNA", "base_price": 200000, "adults_capacity": 2,
	 "children_capacity": 0, "tax_percent": 10, "legacy": "Standar Reguler",
	 "description": "Kipas angin, air mineral, gratis kolam renang (maks 2 orang)."},
	{"name": "Superior Non-AC", "code": "SPN", "base_price": 300000, "adults_capacity": 3,
	 "children_capacity": 0, "tax_percent": 10, "legacy": "Luxury Reguler",
	 "description": "Teras view alam, gratis kolam renang (maks 3 orang)."},
	{"name": "Deluxe AC", "code": "DLX", "base_price": 420000, "adults_capacity": 2,
	 "children_capacity": 0, "tax_percent": 10, "legacy": "Luxury Exclusive",
	 "description": "AC, TV, air panas, amenities, gratis kolam renang (maks 2 orang)."},
	{"name": "Family Suite AC", "code": "FST", "base_price": 630000, "adults_capacity": 4,
	 "children_capacity": 0, "tax_percent": 10, "legacy": "Standar Exclusive",
	 "description": "AC, TV, air panas, teras view alam, gratis kolam renang (maks 4 orang)."},
]

HOPE_PUBLIC_AREAS = [
	{
		"area_name": "Taman",
		"area_code": "AREA-TMN",
		"category": "Taman",
		"supports_event": 1,
		"checklist_summary": "Kebersihan jalur setapak, penyiraman tanaman, bangku taman, lampu & tempat sampah.",
	},
	{
		"area_name": "Auditorium",
		"area_code": "AREA-AUD",
		"category": "Auditorium",
		"supports_event": 1,
		"checklist_summary": "Vacuum karpet, kursi & panggung, AC, audio-visual, toilet tamu & kaca pintu.",
	},
	{
		"area_name": "Kolam Renang",
		"area_code": "AREA-KLM",
		"category": "Kolam Renang",
		"supports_event": 0,
		"checklist_summary": "Kejernihan air & pH, deck anti-slip, kursi jemur, handuk pool & bilas luar.",
	},
	{
		"area_name": "Area Bermain Anak",
		"area_code": "AREA-KDS",
		"category": "Area Bermain Anak",
		"supports_event": 0,
		"checklist_summary": "Sanitasi mainan & matras lembut, pengaman sudut, sirkulasi udara & lantai bersih.",
	},
	{
		"area_name": "Rooftop",
		"area_code": "AREA-RFT",
		"category": "Rooftop",
		"supports_event": 1,
		"checklist_summary": "Kebersihan deck & railing kaca, meja lounge, pencahayaan malam & area pantry.",
	},
]


def is_fo_approver() -> bool:
	if frappe.session.user == "Administrator":
		return True
	return bool(set(frappe.get_roles()) & FO_APPROVER_ROLES)


def _display_physical_status(occupancy_status: str | None, housekeeping_status: str | None,
                             has_maintenance_block: bool = False) -> str:
	"""Map Kamra's occupancy + housekeeping fields onto the 4 official statuses:
	READY, OCCUPIED, DIRTY, MAINTENANCE."""
	if occupancy_status == "Occupied":
		return "OCCUPIED"
	if housekeeping_status == "Out of Order" or has_maintenance_block:
		return "MAINTENANCE"
	if housekeeping_status == "Ready":
		return "READY"
	return "DIRTY"


def append_status_log(
	*,
	property: str,
	target_type: str,
	to_status: str,
	action_type: str,
	from_status: str | None = None,
	room: str | None = None,
	room_number: str | None = None,
	public_area: str | None = None,
	area_name: str | None = None,
	reason: str | None = None,
	reference_doctype: str | None = None,
	reference_name: str | None = None,
) -> str | None:
	"""Append an immutable Room Status Log record without blocking callers if
	the site has not migrated the DocType yet."""
	if not frappe.db.exists("DocType", "Room Status Log"):
		return None
	if target_type == "Room" and room and not room_number:
		room_number = frappe.db.get_value("Room", room, "room_number") or room
	if target_type == "Public Area" and public_area and not area_name:
		area_name = frappe.db.get_value("Public Area", public_area, "area_name") or public_area
	doc = frappe.get_doc({
		"doctype": "Room Status Log",
		"property": property,
		"target_type": target_type,
		"room": room,
		"room_number": room_number,
		"public_area": public_area,
		"area_name": area_name,
		"from_status": from_status or "",
		"to_status": to_status,
		"action_type": action_type,
		"changed_by": frappe.session.user,
		"changed_on": now_datetime(),
		"reason": (reason or "").strip()[:500],
		"reference_doctype": reference_doctype or "",
		"reference_name": reference_name or "",
	})
	doc.insert(ignore_permissions=True)
	return doc.name


def generate_hope_78_sample_rooms() -> list[dict]:
	"""Deterministic 78-room sample master matching exact PDF Bab 4 & Bab 21 totals.

	Clearly flagged `is_sample_room_number=1` until management replaces them with
	official hotel room numbers via `fo_import_official_rooms`.
	"""
	specs = [
		# (building, floor, count, pool_count)
		("Timur", "Lantai 1", 9, 4),
		("Timur", "Lantai 2", 17, 6),
		("Timur", "Lantai 3", 12, 5),
		("Barat", "Lantai 1", 10, 4),
		("Barat", "Lantai 2", 17, 6),
		("Barat", "Lantai 3", 13, 5),
	]
	type_pool = (
		["Standar Non-AC"] * 58
		+ ["Superior Non-AC"] * 4
		+ ["Deluxe AC"] * 8
		+ ["Family Suite AC"] * 8
	)
	rooms: list[dict] = []
	idx = 0
	for building, floor_label, count, pool_count in specs:
		prefix = "T" if building == "Timur" else "B"
		floor_num = floor_label.split()[-1]
		for seq in range(1, count + 1):
			rooms.append({
				"room_number": f"{prefix}{floor_num}{seq:02d}",
				"building": building,
				"floor": floor_label,
				"room_view": "Pool" if seq <= pool_count else "Garden",
				"room_type": type_pool[idx],
				"is_sample_room_number": 1,
			})
			idx += 1
	return rooms


def _payment_summary_for(res_rows: list[dict], property_name: str) -> dict[str, dict]:
	"""Compute lightweight payment badge (`LUNAS`, `OTA PREPAID`, `DP`, `BELUM BAYAR`)
	and remaining balance for each reservation."""
	if not res_rows:
		return {}
	names = [r["name"] for r in res_rows]
	folios = frappe.get_all(
		"Folio",
		filters={"reservation": ("in", names), "folio_type": ("in", ["Guest", "Company"])},
		fields=["name", "reservation", "folio_type", "grand_total", "payments_total", "balance", "status"],
	)
	by_res: dict[str, list[dict]] = {}
	for f in folios:
		by_res.setdefault(f.reservation, []).append(f)

	out: dict[str, dict] = {}
	for r in res_rows:
		res_folios = by_res.get(r["name"], [])
		guest_folio = next((f for f in res_folios if f.folio_type == "Guest"), res_folios[0] if res_folios else None)
		is_ota = r.get("source") == "OTA" or bool(r.get("ota_ref"))
		ota_prepaid = bool(is_ota and not cint(r.get("is_pay_at_hotel")))
		total = flt(r.get("amount_after_tax") or 0)
		paid = flt(r.get("advance_paid") or 0)
		if guest_folio:
			folio_total = flt(guest_folio.grand_total or 0)
			folio_paid = flt(guest_folio.payments_total or 0)
			if folio_total > total:
				total = folio_total
			if folio_paid > paid:
				paid = folio_paid
		remaining = 0.0 if ota_prepaid else max(0.0, round(total - paid))
		if ota_prepaid:
			status_badge = "OTA PREPAID"
		elif total > 0 and remaining <= 1:
			status_badge = "LUNAS"
		elif paid > 0:
			status_badge = "DP"
		else:
			status_badge = "BELUM BAYAR"
		out[r["name"]] = {
			"payment_status": status_badge,
			"ota_prepaid": ota_prepaid,
			"total": round(total),
			"paid": round(paid),
			"remaining": round(remaining),
			"folio": guest_folio.name if guest_folio else None,
		}
	return out


def _user_labels(users) -> dict[str, str]:
	unique = sorted({u for u in users if u})
	if not unique:
		return {}
	return {
		u.name: (u.full_name or u.name)
		for u in frappe.get_all("User", filters={"name": ("in", unique)}, fields=["name", "full_name"])
	}


def _month_bounds(month: str | None, today: dt.date) -> tuple[str, dt.date, dt.date, int]:
	if month:
		try:
			y_s, m_s = month.split("-")[:2]
			y, m = int(y_s), int(m_s)
			if 1 <= m <= 12 and 2000 <= y <= 2100:
				days = calendar.monthrange(y, m)[1]
				return f"{y:04d}-{m:02d}", dt.date(y, m, 1), dt.date(y, m, days), days
		except (ValueError, TypeError):
			pass
	y, m = today.year, today.month
	days = calendar.monthrange(y, m)[1]
	return f"{y:04d}-{m:02d}", dt.date(y, m, 1), dt.date(y, m, days), days


@frappe.whitelist()
@require_perm("Room", "view_rooms")
def fo_command_center(property: str, month: str | None = None):
	"""Complete read model for The Hope Heritage Front Office Command Center:
	78-room floorplan, monthly calendar, 5 public areas, arrivals/departures,
	HOLD reminders, verification queue, and recent immutable status logs."""
	assert_property_access(property)
	from kamra.business_date import get_business_date

	today = getdate(get_business_date(property))
	month_key, month_start, month_end, month_days = _month_bounds(month, today)
	month_end_exclusive = add_days(month_end, 1)
	now = now_datetime()

	prop_doc = frappe.db.get_value(
		"Property", property,
		["property_name", "country", "currency", "checkin_time", "checkout_time",
		 "room_levy_label", "room_levy_percent"],
		as_dict=True,
	) or {}

	room_fields = [
		"name", "room_number", "room_type", "floor",
		"housekeeping_status", "occupancy_status", "notes", "modified",
	]
	for extra in ("building", "room_view", "is_sample_room_number"):
		if frappe.db.has_column("Room", extra):
			room_fields.append(extra)

	rooms = frappe.get_all(
		"Room", filters={"property": property},
		fields=room_fields, order_by="room_number asc",
	)
	rt_rows = frappe.get_all(
		"Room Type", filters={"property": property, "disabled": 0},
		fields=["name", "room_type_name", "base_price", "tax_percent"],
		order_by="room_type_name asc",
	)
	rt_map = {r.name: r for r in rt_rows}

	# Active stays, today's arrivals, holds, and month-overlapping bookings
	res_fields = [
		"name", "guest", "guest_name", "status", "source", "channel", "ota_ref",
		"room_type", "room", "check_in_date", "check_out_date", "nights",
		"adults", "children", "amount_after_tax", "advance_paid",
		"is_pay_at_hotel", "hold_expires_on", "eta", "special_requests",
		"group_booking", "company", "checked_in_by", "checked_in_at", "owner",
	]
	if frappe.db.has_column("Reservation", "hold_created_by"):
		res_fields.append("hold_created_by")
	if frappe.db.has_column("Reservation", "breakfast_included"):
		res_fields.append("breakfast_included")
	if frappe.db.has_column("Reservation", "id_type"):
		res_fields.append("id_type")
	if frappe.db.has_column("Reservation", "id_number"):
		res_fields.append("id_number")
	active_stays = frappe.get_all(
		"Reservation",
		filters={"property": property, "status": "Checked In"},
		fields=res_fields, order_by="check_out_date asc",
	)
	arrivals_today = frappe.get_all(
		"Reservation",
		filters={"property": property, "status": "Confirmed", "check_in_date": today},
		fields=res_fields, order_by="creation asc",
	)
	holds = frappe.get_all(
		"Reservation",
		filters={"property": property, "status": ("in", ["Held", "Pending Payment"])},
		fields=res_fields, order_by="hold_expires_on asc",
	)
	month_bookings = frappe.get_all(
		"Reservation",
		filters={
			"property": property,
			"status": ("in", ["Held", "Pending Payment", "Confirmed", "Checked In", "Checked Out"]),
			"check_in_date": ("<", month_end_exclusive),
			"check_out_date": (">", month_start),
		},
		fields=res_fields, order_by="check_in_date asc",
	)

	all_res_by_name = {}
	for group in (active_stays, arrivals_today, holds, month_bookings):
		for row in group:
			all_res_by_name[row["name"]] = row
	pay_map = _payment_summary_for(list(all_res_by_name.values()), property)

	guest_ids = sorted({r.get("guest") for r in all_res_by_name.values() if r.get("guest")})
	guest_phones = {}
	if guest_ids:
		for g in frappe.get_all("Guest", filters={"name": ("in", guest_ids)}, fields=["name", "phone"]):
			guest_phones[g.name] = g.phone or ""

	creator_users = _user_labels(
		[r.get("hold_created_by") or r.get("owner") for r in all_res_by_name.values()]
	)

	room_num_map = {r["name"]: r["room_number"] for r in rooms}

	def _enrich_res(row: dict) -> dict:
		pay = pay_map.get(row["name"], {})
		rt = rt_map.get(row.get("room_type"))
		creator_id = row.get("hold_created_by") or row.get("owner") or ""
		return {
			"name": row["name"],
			"guest": row.get("guest"),
			"guest_name": row.get("guest_name") or row.get("guest") or "",
			"guest_phone": guest_phones.get(row.get("guest") or "", ""),
			"status": row["status"],
			"source": row.get("source") or "Manual",
			"channel": row.get("channel") or (row.get("source") or "Direct"),
			"ota_ref": row.get("ota_ref"),
			"room": row.get("room"),
			"room_number": room_num_map.get(row.get("room")) or row.get("room") or "",
			"room_type": row.get("room_type"),
			"room_type_name": (rt.room_type_name if rt else row.get("room_type")) or "",
			"check_in_date": str(row["check_in_date"]),
			"check_out_date": str(row["check_out_date"]),
			"nights": cint(row.get("nights") or 1),
			"adults": cint(row.get("adults") or 1),
			"children": cint(row.get("children") or 0),
			"eta": str(row["eta"])[:5] if row.get("eta") else None,
			"special_requests": row.get("special_requests") or "",
			"hold_expires_on": str(row["hold_expires_on"]) if row.get("hold_expires_on") else None,
			"created_by_name": creator_users.get(creator_id) or creator_id,
			"breakfast_included": bool(cint(row.get("breakfast_included") or 0)),
			"id_type": row.get("id_type") or "",
			"id_number": row.get("id_number") or "",
			"company": row.get("company"),
			"departing_today": getdate(row["check_out_date"]) <= today,
			**pay,
		}

	# Active room blocks & open HK tasks
	blocks_by_room: dict[str, dict] = {}
	for b in frappe.get_all(
		"Room Block",
		filters={
			"property": property,
			"block_status": "Active",
			"from_date": ("<=", today),
			"to_date": (">", today),
		},
		fields=["name", "room", "reason", "from_date", "to_date", "note"],
		order_by="from_date asc",
	):
		blocks_by_room.setdefault(b.room, b)

	tasks_by_room: dict[str, dict] = {}
	for t in frappe.get_all(
		"Housekeeping Task",
		filters={"property": property, "status": ("in", ["Pending", "In Progress"])},
		fields=["name", "room", "task_type", "status", "priority", "assigned_to_user", "notes", "due_by"],
		order_by="creation desc",
	):
		tasks_by_room.setdefault(t.room, t)

	in_house_by_room = {r["room"]: _enrich_res(r) for r in active_stays if r.get("room")}
	arrival_by_room: dict[str, dict] = {}
	for r in arrivals_today:
		if r.get("room") and r["room"] not in arrival_by_room:
			arrival_by_room[r["room"]] = _enrich_res(r)

	# Enrich rooms for the Floorplan & Room Drawer
	require_fo_verify = bool(cint(get_setting(property, "fo_verification_required", 0)))
	room_cards = []
	room_verification_queue = []
	counts = {
		"total": 0, "READY": 0, "ready_unassigned": 0, "ready_assigned": 0,
		"OCCUPIED": 0, "DIRTY": 0, "MAINTENANCE": 0, "pending_verification": 0,
	}
	sample_count = 0

	ready_by_type: dict[str, int] = {}
	for r in rooms:
		blk = blocks_by_room.get(r["name"])
		has_maint = bool(blk and blk.reason == "Maintenance")
		phys = _display_physical_status(r.get("occupancy_status"), r.get("housekeeping_status"), has_maint)
		pending_verify = (
			r.get("occupancy_status") != "Occupied"
			and r.get("housekeeping_status") == "Clean"
			and require_fo_verify
		)
		task = tasks_by_room.get(r["name"])
		rt = rt_map.get(r.get("room_type"))
		is_sample = bool(cint(r.get("is_sample_room_number")))
		if is_sample:
			sample_count += 1
		is_cleaning = bool(
			phys == "DIRTY" and not pending_verify and task and task.status == "In Progress"
		)
		arrival_info = arrival_by_room.get(r["name"])

		card = {
			"name": r["name"],
			"room_number": r["room_number"],
			"building": r.get("building") or "",
			"floor": r.get("floor") or "",
			"room_view": r.get("room_view") or "",
			"room_type": r["room_type"],
			"room_type_name": (rt.room_type_name if rt else r["room_type"]) or "",
			"base_price": flt(rt.base_price) if rt else 0.0,
			"is_sample_room_number": is_sample,
			"housekeeping_status": r.get("housekeeping_status") or "Clean",
			"occupancy_status": r.get("occupancy_status") or "Vacant",
			"physical_status": phys,
			"is_cleaning": is_cleaning,
			"pending_verification": pending_verify,
			"notes": r.get("notes") or "",
			"stay": in_house_by_room.get(r["name"]),
			"arrival": arrival_info,
			"block": {
				"name": blk.name, "reason": blk.reason,
				"from_date": str(blk.from_date), "to_date": str(blk.to_date),
				"note": blk.note or "",
			} if blk else None,
			"task": {
				"name": task.name, "task_type": task.task_type,
				"status": task.status, "priority": task.priority,
				"notes": task.notes or "",
			} if task else None,
		}
		room_cards.append(card)
		counts["total"] += 1
		counts[phys] += 1
		if phys == "READY":
			if arrival_info:
				counts["ready_assigned"] = counts.get("ready_assigned", 0) + 1
			else:
				counts["ready_unassigned"] = counts.get("ready_unassigned", 0) + 1
				rt_lbl = card["room_type_name"] or "Lainnya"
				ready_by_type[rt_lbl] = ready_by_type.get(rt_lbl, 0) + 1
		if pending_verify:
			counts["pending_verification"] += 1
			rep_dt = get_datetime(r.get("modified")) if r.get("modified") else now
			wait_min = max(0, int((now - rep_dt).total_seconds() // 60))
			room_verification_queue.append({
				"kind": "room_hk",
				"room": r["name"],
				"room_number": r["room_number"],
				"building": card["building"],
				"floor": card["floor"],
				"room_view": card["room_view"],
				"room_type_name": card["room_type_name"],
				"from_status": "CLEAN (Laporan HK Selesai)",
				"reported_by_name": (task.assigned_to_user if task and task.assigned_to_user else "Tim HK"),
				"reported_on": str(rep_dt)[:16],
				"minutes_waiting": wait_min,
				"sla_breached": wait_min > 30,
				"note": (task.notes if task else "") or r.get("notes") or "HK melaporkan pembersihan kamar selesai.",
			})
		elif phys == "MAINTENANCE":
			rep_dt = get_datetime(blk.from_date) if (blk and blk.from_date) else now
			wait_min = max(0, int((now - rep_dt).total_seconds() // 60))
			room_verification_queue.append({
				"kind": "room_maintenance",
				"room": r["name"],
				"room_number": r["room_number"],
				"building": card["building"],
				"floor": card["floor"],
				"room_view": card["room_view"],
				"room_type_name": card["room_type_name"],
				"from_status": "MAINTENANCE",
				"reported_by_name": "Tim Maintenance",
				"reported_on": str(rep_dt)[:16],
				"minutes_waiting": wait_min,
				"sla_breached": False,
				"note": (blk.note if blk else "") or r.get("notes") or "Kamar sedang dalam perbaikan Maintenance.",
			})

	# 5 Public Areas
	areas = []
	area_verification_queue = []
	if frappe.db.exists("DocType", "Public Area"):
		raw_areas = frappe.get_all(
			"Public Area", filters={"property": property},
			fields=[
				"name", "area_name", "area_code", "category", "area_status",
				"supports_event", "event_name", "event_start", "event_end",
				"pending_report_by", "pending_report_on", "pending_note",
				"last_verified_by", "last_verified_on", "maintenance_reason",
				"checklist_summary", "notes",
			],
			order_by="area_code asc, area_name asc",
		)
		area_users = _user_labels(
			[a.pending_report_by for a in raw_areas] + [a.last_verified_by for a in raw_areas]
		)
		for a in raw_areas:
			item = {
				**a,
				"supports_event": bool(cint(a.supports_event)),
				"event_start": str(a.event_start) if a.event_start else None,
				"event_end": str(a.event_end) if a.event_end else None,
				"pending_report_on": str(a.pending_report_on) if a.pending_report_on else None,
				"pending_report_by_name": area_users.get(a.pending_report_by) or a.pending_report_by,
				"last_verified_on": str(a.last_verified_on) if a.last_verified_on else None,
				"last_verified_by_name": area_users.get(a.last_verified_by) or a.last_verified_by,
			}
			areas.append(item)
			if a.area_status in ("Pending Verification", "Maintenance"):
				area_verification_queue.append({
					"kind": "area_hk" if a.area_status == "Pending Verification" else "area_maintenance",
					"public_area": a.name,
					"area_name": a.area_name,
					"category": a.category,
					"area_status": a.area_status,
					"reported_by": item["pending_report_by_name"],
					"note": a.pending_note or a.maintenance_reason or a.checklist_summary or "",
				})

	# Enrich HOLDs with countdown & overdue flags (manual FO decision)
	hold_list = []
	for h in holds:
		eh = _enrich_res(h)
		exp = get_datetime(h["hold_expires_on"]) if h.get("hold_expires_on") else None
		seconds_left = int((exp - now).total_seconds()) if exp else None
		eh["seconds_left"] = seconds_left
		eh["is_overdue"] = bool(seconds_left is not None and seconds_left <= 0)
		eh["is_expiring_soon"] = bool(seconds_left is not None and 0 < seconds_left <= 6 * 3600)
		hold_list.append(eh)

	# Departures today
	departures_today = [_enrich_res(r) for r in active_stays if getdate(r["check_out_date"]) <= today]
	arrivals_enriched = []
	room_phys_map = {c["name"]: c["physical_status"] for c in room_cards}
	from kamra.checkin_gate_hope import compute_gate_lights
	room_pending_map = {c["name"]: c["pending_verification"] for c in room_cards}
	for r in arrivals_today:
		er = _enrich_res(r)
		phys = room_phys_map.get(r.get("room"), "UNASSIGNED")
		er["room_physical_status"] = phys
		er["room_pending_verification"] = bool(room_pending_map.get(r.get("room")))
		g_phone = er.get("guest_phone") or ""
		g_digits = "".join(ch for ch in g_phone if ch.isdigit())
		has_id = bool(r.get("id_type") and (r.get("id_number") or "").strip())
		no_hp = bool(cint(frappe.db.get_value("Reservation", r["name"], "no_phone_flag") or 0))
		terms_ok = bool(cint(frappe.db.get_value("Reservation", r["name"], "terms_accepted") or 0))
		has_sig = bool(frappe.db.get_value("Reservation", r["name"], "precheckin_signature"))
		er["gate_lights"] = compute_gate_lights(
			total=flt(er.get("total") or 0),
			paid=flt(er.get("paid") or 0),
			remaining=flt(er.get("remaining") or 0),
			ota_prepaid=bool(er.get("ota_prepaid")),
			rooms_required=1,
			rooms_ready_assigned=1 if phys == "READY" else 0,
			rooms_assigned=1 if r.get("room") else 0,
			has_id=has_id,
			has_phone_or_flag=no_hp or len(g_digits) >= 9,
			terms_accepted=terms_ok,
			has_signature=has_sig,
			mode="walk_in" if (r.get("source") or "").lower() == "walk-in" else "single",
		)
		arrivals_enriched.append(er)

	# Recent immutable status logs
	recent_logs = []
	if frappe.db.exists("DocType", "Room Status Log"):
		raw_logs = frappe.get_all(
			"Room Status Log",
			filters={"property": property},
			fields=[
				"name", "target_type", "room", "room_number", "public_area", "area_name",
				"from_status", "to_status", "action_type", "changed_by", "changed_on",
				"reason", "reference_doctype", "reference_name",
			],
			order_by="changed_on desc, creation desc",
			limit=40,
		)
		log_users = _user_labels([x.changed_by for x in raw_logs])
		for x in raw_logs:
			recent_logs.append({
				**x,
				"changed_on": str(x.changed_on),
				"changed_by_name": log_users.get(x.changed_by) or x.changed_by,
			})

	occ_pct = round((counts["OCCUPIED"] / counts["total"]) * 100, 1) if counts["total"] else 0.0
	is_hope_bootstrapped = (
		counts["total"] >= 78
		and any(c["building"] == "Timur" for c in room_cards)
		and any(c["building"] == "Barat" for c in room_cards)
		and len(areas) >= 5
	)

	# P3 #3: Tariff sanity check (detect higher-tier cheaper than lower-tier or legacy mismatched rates)
	rate_warnings: list[str] = []
	tier_order = ["Standar Non-AC", "Superior Non-AC", "Deluxe AC", "Family Suite AC"]
	by_tier = {r.room_type_name: flt(r.base_price) for r in rt_rows}
	for i in range(len(tier_order) - 1):
		lo_n, hi_n = tier_order[i], tier_order[i + 1]
		if lo_n in by_tier and hi_n in by_tier and by_tier[hi_n] < by_tier[lo_n]:
			rate_warnings.append(
				f"Tarif {hi_n} (Rp{round(by_tier[hi_n]):,}) lebih rendah dari {lo_n} (Rp{round(by_tier[lo_n]):,}).".replace(",", ".")
			)
	# Also flag active reservations whose per-night total exceeds a higher tier (e.g. pre-2027 bookings)
	for r in arrivals_today + active_stays:
		rt_obj = rt_map.get(r.get("room_type"))
		if not rt_obj:
			continue
		nights_n = max(1, cint(r.get("nights") or 1))
		eff_night = flt(r.get("amount_after_tax") or 0) / nights_n
		if eff_night > flt(rt_obj.base_price or 0) * 1.5 and flt(rt_obj.base_price or 0) > 0:
			rate_warnings.append(
				f"Booking {r['name']} ({rt_obj.room_type_name}): tarif efektif Rp{round(eff_night):,}/malam lebih tinggi dari tarif 2027 (cek tarif lama).".replace(",", ".")
			)

	from kamra.hope_ops import _active_shift_name, _compute_shift_totals
	_shift_id = _active_shift_name(property)
	active_shift = _compute_shift_totals(property, _shift_id) if _shift_id else None

	return {
		"date": str(today),
		"month": month_key,
		"month_start": str(month_start),
		"month_days": month_days,
		"property": {
			"name": property,
			"property_name": prop_doc.get("property_name") or property,
			"currency": prop_doc.get("currency") or "IDR",
			"checkin_time": str(prop_doc.get("checkin_time") or "14:00:00")[:5],
			"checkout_time": str(prop_doc.get("checkout_time") or "12:00:00")[:5],
			"service_charge_pct": flt(prop_doc.get("room_levy_percent") or 0),
			"service_charge_label": prop_doc.get("room_levy_label") or "Service Charge",
		},
		"policies": {
			"desk_hold_hours": cint(get_setting(property, "desk_hold_hours", 24)),
			"manual_hold_decision_only": bool(cint(get_setting(property, "manual_hold_decision_only", 0))),
			"require_fo_verified_ready_at_checkin": bool(
				cint(get_setting(property, "require_fo_verified_ready_at_checkin", 0))
			),
			"require_full_payment_at_checkin": bool(
				cint(get_setting(property, "require_full_payment_at_checkin", 0))
			),
			"fo_verification_required": require_fo_verify,
		},
		"can": {
			"approve_fo": is_fo_approver(),
			"manage_rooms": bool(frappe.has_permission("Room", "write")),
			"book": bool(frappe.has_permission("Reservation", "handle_stays")),
		},
		"is_hope_bootstrapped": is_hope_bootstrapped,
		"sample_room_count": sample_count,
		"counts": {**counts, "occupancy_pct": occ_pct},
		"ready_by_type": [{"room_type_name": k, "count": v} for k, v in sorted(ready_by_type.items())],
		"rate_warnings": rate_warnings,
		"active_shift": active_shift,
		"room_types": [
			{
				"name": r.name,
				"room_type_name": r.room_type_name,
				"base_price": flt(r.base_price),
				"tax_percent": flt(r.tax_percent or 10),
			}
			for r in rt_rows
		],
		"rooms": room_cards,
		"public_areas": areas,
		"arrivals_today": arrivals_enriched,
		"departures_today": departures_today,
		"in_house": [_enrich_res(r) for r in active_stays],
		"holds": hold_list,
		"verification_queue": {
			"rooms": room_verification_queue,
			"areas": area_verification_queue,
			"total": len(room_verification_queue) + len(area_verification_queue),
		},
		"month_bookings": [_enrich_res(r) for r in month_bookings],
		"recent_logs": recent_logs,
	}


@frappe.whitelist()
@require_perm("Room", "view_rooms")
def room_status_history(room: str | None = None, public_area: str | None = None,
                        property: str | None = None, limit: int = 50):
	"""Read immutable Room Status Log entries for one room, one public area,
	or the whole property."""
	if room:
		prop = frappe.db.get_value("Room", room, "property")
		if not prop:
			frappe.throw(_("Room {0} not found.").format(room), frappe.DoesNotExistError)
		assert_property_access(prop)
		filters = {"room": room}
	elif public_area:
		prop = frappe.db.get_value("Public Area", public_area, "property")
		if not prop:
			frappe.throw(_("Public Area {0} not found.").format(public_area), frappe.DoesNotExistError)
		assert_property_access(prop)
		filters = {"public_area": public_area}
	else:
		if not property:
			frappe.throw(_("Specify a room, public_area, or property."))
		assert_property_access(property)
		filters = {"property": property}

	if not frappe.db.exists("DocType", "Room Status Log"):
		return {"logs": []}

	cap = max(1, min(int(limit or 50), 200))
	rows = frappe.get_all(
		"Room Status Log",
		filters=filters,
		fields=[
			"name", "target_type", "room", "room_number", "public_area", "area_name",
			"from_status", "to_status", "action_type", "changed_by", "changed_on",
			"reason", "reference_doctype", "reference_name",
		],
		order_by="changed_on desc, creation desc",
		limit=cap,
	)
	users = _user_labels([r.changed_by for r in rows])
	return {
		"logs": [
			{**r, "changed_on": str(r.changed_on), "changed_by_name": users.get(r.changed_by) or r.changed_by}
			for r in rows
		]
	}


@frappe.whitelist(methods=["POST"])
@require_perm("Room", "update_rooms")
def fo_verify_room(
	room: str,
	decision: str,
	reason: str | None = None,
	target_after_maintenance: str = "Dirty",
	supervisor_override: int = 0,
):
	"""FO verification endpoint with strict state machine:
	- OCCUPIED -> DIRTY -> CLEANING -> Clean (Menunggu ACC FO) -> READY
	- MAINTENANCE (Out of Order) -> DIRTY (mandatory HK queue).
	  Direct Maintenance -> READY requires `supervisor_override=1` (via PIN).
	- Rejecting Clean -> Dirty requires a written reason synced to HK Task."""
	r = frappe.db.get_value(
		"Room", room,
		["name", "property", "room_number", "housekeeping_status", "occupancy_status"],
		as_dict=True,
	)
	if not r:
		frappe.throw(_("Room {0} not found.").format(room), frappe.DoesNotExistError)
	assert_property_access(r.property)

	decision_key = (decision or "").strip().lower()
	if decision_key not in ("approve", "reject", "submit_clean"):
		frappe.throw(_("Decision must be approve, reject, or submit_clean."))
	if r.occupancy_status == "Occupied":
		frappe.throw(_("Kamar {0} sedang OCCUPIED dan tidak dapat diverifikasi kosong.").format(r.room_number))

	from kamra.api import set_housekeeping_status
	from kamra.hope_ops import append_hope_audit

	prev_status = r.housekeeping_status or "Dirty"
	note = (reason or "").strip()

	if decision_key == "submit_clean":
		set_housekeeping_status(room, "Clean")
		append_status_log(
			property=r.property, target_type="Room", room=r.name, room_number=r.room_number,
			from_status=prev_status, to_status="Clean (Menunggu ACC FO)",
			action_type="hk_submit_clean", reason=note or "HK melaporkan kamar selesai dibersihkan.",
		)
		return {"ok": True, "room": room, "housekeeping_status": "Clean", "physical_status": "DIRTY"}

	if not is_fo_approver():
		frappe.throw(
			_("Hanya Front Office / Hotel Admin yang dapat menyetujui atau menolak verifikasi kamar."),
			frappe.PermissionError,
		)

	if decision_key == "reject":
		if not note:
			frappe.throw(_("Alasan penolakan wajib diisi saat menolak hasil pembersihan kamar."))
		if prev_status not in ("Clean", "Inspected"):
			frappe.throw(_("Hanya kamar berstatus Menunggu ACC FO yang dapat ditolak."))
		set_housekeeping_status(room, "Dirty")
		for tname in frappe.get_all(
			"Housekeeping Task",
			filters={"room": room, "status": ("in", ["Pending", "In Progress"])},
			pluck="name",
		):
			frappe.db.set_value("Housekeeping Task", tname, {
				"reject_reason": note,
				"status": "Pending",
			})
		append_status_log(
			property=r.property, target_type="Room", room=r.name, room_number=r.room_number,
			from_status=prev_status, to_status="Dirty",
			action_type="fo_verify_reject", reason=note,
		)
		append_hope_audit(
			r.property, "fo_verify_reject", note,
			target_doctype="Room", target_name=r.name,
			payload={"room_number": r.room_number, "from": prev_status},
		)
		return {"ok": True, "room": room, "housekeeping_status": "Dirty", "physical_status": "DIRTY"}

	# approve
	if prev_status == "Out of Order":
		if target_after_maintenance == "Ready" and not cint(supervisor_override):
			frappe.throw(
				_("Kamar {0} dari Maintenance wajib kembali ke DIRTY (antrean HK) terlebih dahulu. "
				  "Akses langsung READY hanya dapat dilakukan melalui Override Supervisor dengan PIN.").format(r.room_number)
			)
		next_status = "Ready" if target_after_maintenance == "Ready" else "Dirty"
		set_housekeeping_status(room, next_status)
		active_blocks = frappe.get_all(
			"Room Block",
			filters={"room": room, "reason": "Maintenance", "block_status": "Active"},
			pluck="name",
		)
		for blk_name in active_blocks:
			frappe.db.set_value("Room Block", blk_name, {
				"block_status": "Released",
				"released_by": frappe.session.user,
				"released_on": now_datetime(),
			})
		append_status_log(
			property=r.property, target_type="Room", room=r.name, room_number=r.room_number,
			from_status="Out of Order (MAINTENANCE)", to_status=next_status,
			action_type="fo_verify_maintenance",
			reason=note or f"FO memverifikasi perbaikan selesai -> {next_status}.",
		)
		append_hope_audit(
			r.property, "fo_verify_maintenance", note or f"Maintenance -> {next_status}",
			target_doctype="Room", target_name=r.name,
			payload={"room_number": r.room_number, "next_status": next_status,
			         "supervisor_override": bool(cint(supervisor_override))},
		)
		return {
			"ok": True, "room": room, "housekeeping_status": next_status,
			"physical_status": "READY" if next_status == "Ready" else "DIRTY",
		}

	if prev_status == "Dirty":
		frappe.throw(
			_("Kamar {0} masih DIRTY dan belum selesai dibersihkan HK. "
			  "Tidak dapat di-ACC menjadi READY.").format(r.room_number)
		)

	set_housekeeping_status(room, "Ready")
	for insp in frappe.get_all(
		"Housekeeping Task",
		filters={"room": room, "task_type": "Inspection", "status": ("in", ["Pending", "In Progress"])},
		pluck="name",
	):
		doc = frappe.get_doc("Housekeeping Task", insp)
		doc.status = "Verified"
		doc.inspection_result = "Passed"
		doc.save(ignore_permissions=True)

	append_status_log(
		property=r.property, target_type="Room", room=r.name, room_number=r.room_number,
		from_status=prev_status, to_status="Ready",
		action_type="fo_verify_approve",
		reason=note or "FO menyetujui kesiapan kamar -> READY.",
	)
	append_hope_audit(
		r.property, "fo_verify_approve", note or "ACC HK -> READY",
		target_doctype="Room", target_name=r.name,
		payload={"room_number": r.room_number},
	)
	return {"ok": True, "room": room, "housekeeping_status": "Ready", "physical_status": "READY"}


@frappe.whitelist(methods=["POST"])
@require_perm("Room", "update_rooms")
def fo_mark_room_maintenance(room: str, reason: str):
	"""Lock a vacant room into MAINTENANCE (Out of Order) with mandatory reason."""
	note = (reason or "").strip()
	if not note:
		frappe.throw(_("Alasan kerusakan/maintenance wajib diisi."))
	r = frappe.db.get_value(
		"Room", room,
		["name", "property", "room_number", "housekeeping_status", "occupancy_status"],
		as_dict=True,
	)
	if not r:
		frappe.throw(_("Room {0} not found.").format(room), frappe.DoesNotExistError)
	assert_property_access(r.property)
	if not is_fo_approver():
		frappe.throw(_("Hanya Front Office / Hotel Admin yang dapat mengunci kamar ke Maintenance."),
		             frappe.PermissionError)
	if r.occupancy_status == "Occupied":
		frappe.throw(_("Kamar {0} sedang ditempati tamu. Pindahkan tamu terlebih dahulu sebelum Maintenance.").format(r.room_number))

	from kamra.api import set_housekeeping_status

	prev = r.housekeeping_status or "Clean"
	set_housekeeping_status(room, "Out of Order")
	frappe.db.set_value("Room", room, "notes", note)
	append_status_log(
		property=r.property, target_type="Room", room=r.name, room_number=r.room_number,
		from_status=prev, to_status="Out of Order (MAINTENANCE)",
		action_type="fo_mark_maintenance", reason=note,
	)
	return {"ok": True, "room": room, "housekeeping_status": "Out of Order", "physical_status": "MAINTENANCE"}


@frappe.whitelist(methods=["POST"])
@require_perm("Reservation", "handle_stays")
def fo_decide_hold(reservation: str, action: str, extend_hours: int = 24, reason: str | None = None):
	"""Manual FO decision on a Held / Pending Payment reservation:
	EXTEND (add hours), CONFIRM (confirm via canonical writer), or RELEASE (cancel with 0 fee)."""
	doc = frappe.get_doc("Reservation", reservation)
	assert_property_access(doc.property)
	if doc.status not in ("Held", "Pending Payment"):
		frappe.throw(_("Reservasi {0} bukan berstatus HOLD (status saat ini: {1}).").format(
			doc.name, doc.status))

	act = (action or "").strip().upper()
	if act not in ("EXTEND", "CONFIRM", "RELEASE"):
		frappe.throw(_("Aksi HOLD harus EXTEND, CONFIRM, atau RELEASE."))

	note = (reason or "").strip()
	from kamra.savings import log_action

	if act == "EXTEND":
		hrs = cint(extend_hours)
		if hrs < 1 or hrs > 720:
			frappe.throw(_("Perpanjangan HOLD harus antara 1 sampai 720 jam."))
		base = get_datetime(doc.hold_expires_on) if doc.hold_expires_on else now_datetime()
		if base < now_datetime():
			base = now_datetime()
		new_expiry = add_to_date(base, hours=hrs)
		frappe.db.set_value("Reservation", doc.name, "hold_expires_on", new_expiry)
		log_action(
			"hold_extended", "Reservation", doc.name, doc.property,
			rationale=f"FO extended HOLD by {hrs}h until {new_expiry}" + (f" · {note}" if note else ""),
		)
		return {"ok": True, "reservation": doc.name, "action": "EXTEND",
		        "hold_expires_on": str(new_expiry), "status": doc.status}

	if act == "CONFIRM":
		from kamra.api import confirm_pending_reservation
		res = confirm_pending_reservation(doc.name, reprice=0)
		log_action(
			"hold_confirmed", "Reservation", doc.name, doc.property,
			rationale=note or "FO manually confirmed HOLD reservation.",
		)
		return {"ok": True, "reservation": doc.name, "action": "CONFIRM", **res}

	# RELEASE
	from kamra.api import cancel_reservation
	res = cancel_reservation(doc.name, reason="Other", note=note or "HOLD dilepas manual oleh FO")
	log_action(
		"hold_released", "Reservation", doc.name, doc.property,
		rationale=note or "FO manually released HOLD reservation.",
	)
	return {"ok": True, "reservation": doc.name, "action": "RELEASE", **res}


@frappe.whitelist(methods=["POST"])
@require_perm("Public Area", "write")
def fo_update_area_status(
	public_area: str,
	action: str,
	reason: str | None = None,
	event_name: str | None = None,
	event_start: str | None = None,
	event_end: str | None = None,
):
	"""State machine for the 5 Public Areas (Taman, Auditorium, Kolam Renang,
	Area Bermain Anak, Rooftop) with FO-centric verification and immutable logging."""
	doc = frappe.get_doc("Public Area", public_area)
	assert_property_access(doc.property)

	act = (action or "").strip().lower()
	prev = doc.area_status or "Ready"
	note = (reason or "").strip()

	fo_only_actions = {"approve", "reject", "start_event", "end_event", "set_maintenance", "verify_maintenance", "mark_dirty"}
	if act in fo_only_actions and not is_fo_approver():
		frappe.throw(_("Aksi '{0}' pada area umum hanya boleh dilakukan oleh Front Office / Admin.").format(act),
		             frappe.PermissionError)

	if act == "submit_clean":
		doc.area_status = "Pending Verification"
		doc.pending_report_by = frappe.session.user
		doc.pending_report_on = now_datetime()
		doc.pending_note = note or "Housekeeping selesai membersihkan area."
	elif act == "mark_dirty":
		doc.area_status = "Needs Cleaning"
		doc.pending_note = note or "FO meminta pembersihan area."
	elif act == "approve":
		doc.area_status = "Ready"
		doc.last_verified_by = frappe.session.user
		doc.last_verified_on = now_datetime()
		doc.pending_note = ""
		doc.maintenance_reason = ""
	elif act == "reject":
		if not note:
			frappe.throw(_("Alasan penolakan wajib diisi."))
		doc.area_status = "Needs Cleaning"
		doc.pending_note = f"Ditolak FO: {note}"
	elif act == "start_event":
		if not cint(doc.supports_event):
			frappe.throw(_("Area {0} tidak dikonfigurasi untuk pemakaian acara.").format(doc.area_name))
		if doc.area_status != "Ready":
			frappe.throw(_("Area {0} harus berstatus SIAP PAKAI (Ready) sebelum memulai acara.").format(doc.area_name))
		ev = (event_name or "").strip()
		if not ev:
			frappe.throw(_("Nama acara wajib diisi."))
		doc.area_status = "In Event"
		doc.event_name = ev
		doc.event_start = event_start or now_datetime()
		doc.event_end = event_end or add_to_date(now_datetime(), hours=4)
	elif act == "end_event":
		if doc.area_status != "In Event":
			frappe.throw(_("Area {0} sedang tidak digunakan untuk acara.").format(doc.area_name))
		ev_prev = doc.event_name
		doc.area_status = "Needs Cleaning"
		doc.event_name = ""
		doc.event_start = None
		doc.event_end = None
		doc.pending_note = note or f"Acara '{ev_prev}' selesai — masuk antrean pembersihan HK."
	elif act == "set_maintenance":
		if not note:
			frappe.throw(_("Alasan maintenance area wajib diisi."))
		doc.area_status = "Maintenance"
		doc.maintenance_reason = note
	elif act == "verify_maintenance":
		next_state = "Ready" if note.upper() == "DIRECT_READY" else "Needs Cleaning"
		doc.area_status = next_state
		doc.maintenance_reason = ""
		if next_state == "Ready":
			doc.last_verified_by = frappe.session.user
			doc.last_verified_on = now_datetime()
		else:
			doc.pending_note = note or "Maintenance selesai — menunggu pembersihan HK."
	else:
		frappe.throw(_("Aksi area tidak dikenal: {0}").format(act))

	doc.save(ignore_permissions=True)
	append_status_log(
		property=doc.property,
		target_type="Public Area",
		public_area=doc.name,
		area_name=doc.area_name,
		from_status=prev,
		to_status=doc.area_status,
		action_type=f"area_{act}",
		reason=note or doc.event_name or doc.pending_note or doc.maintenance_reason,
		reference_doctype="Public Area",
		reference_name=doc.name,
	)
	return {"ok": True, "public_area": doc.name, "area_name": doc.area_name, "area_status": doc.area_status}


@frappe.whitelist(methods=["POST"])
@require_perm("Room", "create")
def fo_setup_hope_heritage(property: str | None = None):
	"""Configure The Hope Heritage operational profile (Indonesia, IDR, 14:00/12:00,
	Service Charge 10% + PB1 10% = 21%++, all 4 FO guards ON, 4 Room Types,
	78 clearly-labeled sample rooms, 5 Public Areas, and starter demo bookings)."""
	if property:
		assert_property_access(property)
		prop_doc = frappe.get_doc("Property", property)
	else:
		existing = frappe.db.exists("Property", "The Hope Heritage")
		if existing:
			assert_property_access("The Hope Heritage")
			prop_doc = frappe.get_doc("Property", "The Hope Heritage")
		else:
			first = frappe.get_all("Property", filters={"disabled": 0}, pluck="name", limit=1)
			if first:
				assert_property_access(first[0])
				prop_doc = frappe.get_doc("Property", first[0])
			else:
				prop_doc = frappe.get_doc({
					"doctype": "Property",
					"property_name": "The Hope Heritage",
					"short_code": "THH",
				}).insert(ignore_permissions=True)

	# 1. Configure Property for Indonesia 5-Star defaults + Flat 10% PB1 (no separate Service Charge)
	prop_updates = {
		"country": "Indonesia",
		"currency": "IDR",
		"timezone": "Asia/Jakarta",
		"checkin_time": "14:00:00",
		"checkout_time": "12:00:00",
		"room_levy_label": "",
		"room_levy_percent": 0,
		"room_levy_basis": "Percent of room rate",
		"room_levy_taxable": 0,
		"star_category": "5 Star",
		"booking_engine_enabled": 1,
	}
	for k, v in prop_updates.items():
		if prop_doc.meta.has_field(k):
			prop_doc.set(k, v)
	prop_doc.save(ignore_permissions=True)
	prop_name = prop_doc.name

	# 2. FO + Finance Policy settings:
	# - HOLD 24h manual (no auto-cancel), Lunas 100%/OTA Prepaid at check-in, FO-only Ready
	# - Active FO Shift for daily cash handover to Finance (use_cashier_tills=1)
	# - Void, manual discount (allowance), and refund require Finance or Owner (Hotel Admin)
	from kamra.settings import write_kv
	for key, val in (
		("desk_hold_hours", 24),
		("manual_hold_decision_only", 1),
		("require_fo_verified_ready_at_checkin", 1),
		("require_full_payment_at_checkin", 1),
		("fo_verification_required", 1),
		("use_cashier_tills", 1),
		("allowance_approval", "Off"),
		("allowance_approval_above", 0),
		("strict_finance_approval", 1),
	):
		write_kv(prop_name, key, val)
	clear_cache(prop_name)

	# 3. Turnover Profile: requires FO inspection before Ready
	from kamra.turnover import ensure_default_profile
	tp_name = ensure_default_profile(prop_name)
	if tp_name:
		frappe.db.set_value("Turnover Profile", tp_name, {
			"requires_inspection": 1,
			"ready_marked_by": "Front Desk",
		})

	# 4. Floors (Lantai 1, 2, 3)
	for fl in ("Lantai 1", "Lantai 2", "Lantai 3"):
		ensure_floor(prop_name, fl)

	# 5. 4 Official Room Types
	rt_created = 0
	rt_name_by_label: dict[str, str] = {}
	for spec in HOPE_ROOM_TYPES:
		existing_rt = frappe.db.get_value(
			"Room Type",
			{"property": prop_name, "room_type_name": spec["name"]},
			"name",
		)
		if not existing_rt:  # site still on the pre-2027 sample names
			existing_rt = frappe.db.get_value(
				"Room Type",
				{"property": prop_name, "room_type_name": spec["legacy"]},
				"name",
			)
		if existing_rt:
			rt_name_by_label[spec["name"]] = existing_rt
			continue
		rt_doc = frappe.get_doc({
			"doctype": "Room Type",
			"property": prop_name,
			"room_type_name": spec["name"],
			"room_type_code": spec["code"],
			"base_price": spec["base_price"],
			"adults_capacity": spec["adults_capacity"],
			"children_capacity": spec["children_capacity"],
			"tax_percent": spec["tax_percent"],
			"description": spec["description"],
			"disabled": 0,
		}).insert(ignore_permissions=True)
		rt_name_by_label[spec["name"]] = rt_doc.name
		rt_created += 1

	# 6. 78 Sample Rooms (Timur 38, Barat 40; clearly flagged is_sample_room_number=1)
	rooms_created = 0
	sample_rooms = generate_hope_78_sample_rooms()
	room_doc_by_num: dict[str, str] = {}
	for spec in sample_rooms:
		existing_room = frappe.db.get_value(
			"Room",
			{"property": prop_name, "room_number": spec["room_number"]},
			"name",
		)
		if existing_room:
			frappe.db.set_value("Room", existing_room, {
				"building": spec["building"],
				"floor": spec["floor"],
				"room_view": spec["room_view"],
			})
			room_doc_by_num[spec["room_number"]] = existing_room
			continue
		r_doc = frappe.get_doc({
			"doctype": "Room",
			"property": prop_name,
			"room_number": spec["room_number"],
			"room_type": rt_name_by_label[spec["room_type"]],
			"floor": spec["floor"],
			"building": spec["building"],
			"room_view": spec["room_view"],
			"is_sample_room_number": 1,
			"housekeeping_status": "Ready",
			"occupancy_status": "Vacant",
		}).insert(ignore_permissions=True)
		room_doc_by_num[spec["room_number"]] = r_doc.name
		rooms_created += 1

	# 7. 5 Public Areas (Taman, Auditorium, Kolam Renang, Area Bermain Anak, Rooftop)
	areas_created = 0
	if frappe.db.exists("DocType", "Public Area"):
		for idx, aspec in enumerate(HOPE_PUBLIC_AREAS):
			if frappe.db.exists("Public Area", {"property": prop_name, "area_name": aspec["area_name"]}):
				continue
			status = "Pending Verification" if idx == 2 else "Ready"  # Kolam Renang awaits FO ACC as demo
			pa = frappe.get_doc({
				"doctype": "Public Area",
				"property": prop_name,
				"area_name": aspec["area_name"],
				"area_code": aspec["area_code"],
				"category": aspec["category"],
				"supports_event": aspec["supports_event"],
				"area_status": status,
				"checklist_summary": aspec["checklist_summary"],
				"pending_note": "HK selesai cek pH air & deck kolam — menunggu verifikasi FO." if idx == 2 else "",
				"pending_report_by": frappe.session.user if idx == 2 else None,
				"pending_report_on": now_datetime() if idx == 2 else None,
			}).insert(ignore_permissions=True)
			append_status_log(
				property=prop_name, target_type="Public Area", public_area=pa.name,
				area_name=pa.area_name, from_status="-", to_status=pa.area_status,
				action_type="bootstrap_init", reason="Inisialisasi master 5 Area Umum The Hope Heritage.",
			)
			areas_created += 1

	# 8. Seed a few realistic FO scenarios if there are no active reservations yet
	demo_created = 0
	if not frappe.db.exists("Reservation", {"property": prop_name, "status": ("in", ["Confirmed", "Checked In", "Held"])}):
		from kamra.api import create_booking
		from kamra.business_date import get_business_date
		today = getdate(get_business_date(prop_name))

		# Set realistic sample room statuses on 4 vacant rooms for FO verification queue demo
		for rnum, hk_st, note in (
			("T105", "Dirty", "Kamar pasca check-out — menunggu pembersihan HK."),
			("T204", "Clean", "HK selesai deep clean — menunggu verifikasi FO."),
			("B106", "Clean", "HK selesai ganti linen & amenities — menunggu verifikasi FO."),
			("B308", "Out of Order", "Perbaikan kebocoran pipa AC oleh tim Maintenance."),
		):
			rname = room_doc_by_num.get(rnum)
			if rname:
				frappe.db.set_value("Room", rname, {"housekeeping_status": hk_st, "notes": note})
				append_status_log(
					property=prop_name, target_type="Room", room=rname, room_number=rnum,
					from_status="Ready", to_status=hk_st,
					action_type="demo_seed", reason=note,
				)

		# Scenario A: Traveloka OTA Prepaid arrival today (T101, Ready -> ready to Check-In!)
		try:
			res_ota = create_booking(
				property=prop_name,
				room_type=rt_name_by_label["Standar Reguler"],
				check_in_date=str(today),
				check_out_date=str(add_days(today, 2)),
				guest_name="Budi Santoso",
				phone="+62 812 8800 1001",
				room=room_doc_by_num.get("T101"),
				source="OTA",
				booked_via="Traveloka",
				ota_ref="TVL-2027-88412",
				stay_details={"special_requests": "High priority early welcome drink, non-smoking."},
			)
			if res_ota.get("reservation"):
				frappe.db.set_value("Reservation", res_ota["reservation"], "is_pay_at_hotel", 0)
				demo_created += 1
		except Exception:
			frappe.log_error(title="Hope Heritage demo booking A failed")

		# Scenario B: Direct Website arrival today (B201, Unpaid -> demonstrates Lunas-at-Check-In guard!)
		try:
			res_web = create_booking(
				property=prop_name,
				room_type=rt_name_by_label["Standar Reguler"],
				check_in_date=str(today),
				check_out_date=str(add_days(today, 1)),
				guest_name="Siti Rahmawati",
				phone="+62 813 7700 2002",
				room=room_doc_by_num.get("B201"),
				source="Website",
				stay_details={"special_requests": "Mohon bantal tambahan."},
			)
			if res_web.get("reservation"):
				demo_created += 1
		except Exception:
			frappe.log_error(title="Hope Heritage demo booking B failed")

		# Scenario C: WhatsApp HOLD 24h (B310 — manual FO EXTEND / CONFIRM / RELEASE)
		try:
			res_hold = create_booking(
				property=prop_name,
				room_type=rt_name_by_label["Luxury Exclusive"],
				check_in_date=str(add_days(today, 1)),
				check_out_date=str(add_days(today, 3)),
				guest_name="Hendra Wijaya (WA Rombongan)",
				phone="+62 811 9900 3003",
				room=room_doc_by_num.get("B310"),
				source="WhatsApp",
				status="Held",
				hold_hours=24,
				stay_details={"special_requests": "Konfirmasi transfer via WhatsApp FO."},
			)
			if res_hold.get("reservation"):
				demo_created += 1
		except Exception:
			frappe.log_error(title="Hope Heritage demo booking C failed")

	upgraded_owners = _grant_owner_full_control()

	return {
		"ok": True,
		"property": prop_name,
		"room_types_created": rt_created,
		"rooms_created": rooms_created,
		"areas_created": areas_created,
		"demo_bookings_created": demo_created,
		"owner_users_upgraded": upgraded_owners,
	}


@frappe.whitelist(methods=["POST"])
@require_perm("Room", "write")
def fo_import_official_rooms(property: str, rows):
	"""Replace sample room numbers (and optionally update building, floor, view,
	room_type) with official hotel room numbers. Clears `is_sample_room_number`."""
	assert_property_access(property)
	if isinstance(rows, str):
		rows = json.loads(rows)
	if not isinstance(rows, list) or not rows:
		frappe.throw(_("Daftar kamar resmi tidak boleh kosong."))

	rt_by_label = {
		r.room_type_name: r.name
		for r in frappe.get_all("Room Type", filters={"property": property}, fields=["name", "room_type_name"])
	}
	rt_by_label.update({v: v for v in list(rt_by_label.values())})

	seen_numbers: set[str] = set()
	cleaned = []
	for i, row in enumerate(rows, start=1):
		new_num = str(row.get("new_room_number") or row.get("room_number") or "").strip()
		if not new_num:
			frappe.throw(_("Baris {0}: nomor kamar baru wajib diisi.").format(i))
		if new_num in seen_numbers:
			frappe.throw(_("Nomor kamar duplikat terdeteksi: {0}").format(new_num))
		seen_numbers.add(new_num)
		bldg = str(row.get("building") or "").strip()
		if bldg and bldg not in ("Timur", "Barat"):
			frappe.throw(_("Baris {0}: Gedung harus Timur atau Barat.").format(i))
		view = str(row.get("room_view") or row.get("view") or "").strip()
		if view and view not in ("Pool", "Garden"):
			frappe.throw(_("Baris {0}: View harus Pool atau Garden.").format(i))
		cleaned.append({
			"room": str(row.get("room") or "").strip(),
			"old_room_number": str(row.get("old_room_number") or "").strip(),
			"new_room_number": new_num,
			"building": bldg,
			"floor": str(row.get("floor") or "").strip(),
			"room_view": view,
			"room_type": str(row.get("room_type") or "").strip(),
		})

	updated = 0
	for item in cleaned:
		target_name = item["room"]
		if not target_name and item["old_room_number"]:
			target_name = frappe.db.get_value(
				"Room", {"property": property, "room_number": item["old_room_number"]}, "name"
			)
		if not target_name:
			target_name = frappe.db.get_value(
				"Room", {"property": property, "room_number": item["new_room_number"]}, "name"
			)
		if not target_name:
			frappe.throw(_("Kamar asal '{0}' tidak ditemukan di properti {1}.").format(
				item["old_room_number"] or item["new_room_number"], property))
		if frappe.db.get_value("Room", target_name, "property") != property:
			frappe.throw(_("Kamar {0} bukan milik properti {1}.").format(target_name, property))

		updates: dict = {
			"room_number": item["new_room_number"],
			"is_sample_room_number": 0,
		}
		if item["building"]:
			updates["building"] = item["building"]
		if item["floor"]:
			ensure_floor(property, item["floor"])
			updates["floor"] = item["floor"]
		if item["room_view"]:
			updates["room_view"] = item["room_view"]
		if item["room_type"] and item["room_type"] in rt_by_label:
			updates["room_type"] = rt_by_label[item["room_type"]]

		frappe.db.set_value("Room", target_name, updates)
		updated += 1

	from kamra.savings import log_action
	log_action("official_rooms_imported", "Property", property, property,
	           rationale=f"Updated {updated} official room numbers.")
	return {"ok": True, "updated": updated}


def _grant_owner_full_control(target_user: str | None = None) -> list[str]:
	"""Ensure Owner accounts hold Hotel Admin (Full Control across all Kamra
	departments: Front Desk, Finance, Housekeeping, Operations, Revenue, F&B,
	Banquets, Reports, Owner View, and Settings) without mutating Kamra's core
	DocPerm baseline."""
	if target_user:
		users = [target_user]
	else:
		users = frappe.get_all(
			"Has Role",
			filters={"role": "Owner", "parenttype": "User"},
			pluck="parent",
		)
	upgraded: list[str] = []
	for email in sorted(set(users)):
		if not email or email in ("Guest", "Administrator"):
			continue
		if not frappe.db.exists("User", {"name": email, "enabled": 1}):
			continue
		u = frappe.get_doc("User", email)
		roles = {r.role for r in u.roles}
		if "Hotel Admin" not in roles:
			u.append("roles", {"role": "Hotel Admin"})
			u.save(ignore_permissions=True)
			frappe.clear_cache(user=email)
			upgraded.append(email)
	return upgraded


@frappe.whitelist(methods=["POST"])
@require_perm("Property", "configure")
def fo_grant_owner_full_access(user: str | None = None):
	"""Grant Full Control (Opsi A: Hotel Admin) to all active Owner accounts
	or to a specific user email."""
	upgraded = _grant_owner_full_control(target_user=user)
	return {"ok": True, "upgraded_users": upgraded, "count": len(upgraded)}

