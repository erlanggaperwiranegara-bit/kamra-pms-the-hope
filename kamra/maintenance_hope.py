# Copyright (c) 2027, HeyKoala and contributors
# For license information, please see license.txt

"""Maintenance module for The Hope Heritage (78 Rooms + 5 Public Areas).

Policies configured for The Hope Heritage:
- FO-Centric Lock & Verify (A1):
  * Technicians NEVER lock a room or Public Area into MAINTENANCE directly
    (preventing conflicts with arrivals/reservations/events).
  * Technicians flag a ticket with "Minta Kunci Kamar / Area" (`lock_requested=1`),
    and FO / Owner approves & locks via the canonical FO writers
    (`fo_mark_room_maintenance` / `fo_update_area_status`).
  * When a repair finishes, technicians mark the ticket `Resolved`
    ("Selesai -> Menunggu ACC FO"); FO / Owner verifies and returns the room/area
    to `Dirty` (HK queue) or directly `Ready`, or reopens the ticket.
- Optional Spareparts, Repair Cost & External Vendor (A2):
  * Every completed ticket or preventive execution can optionally record
    spareparts used, cost (IDR), and external vendor name for Finance & Owner oversight.
- Preventive Maintenance Schedule (A3):
  * Built-in recurring schedule covering all 5 Public Areas (Kolam Renang, Taman,
    Area Bermain Anak, Auditorium, Rooftop), Gedung Timur/Barat AC units, and
    main building utilities (Genset/Pompa) with 1-click completion and optional
    follow-up defect ticket creation.
"""

from __future__ import annotations

from datetime import date

import frappe
from frappe import _
from frappe.utils import add_days, cint, flt, getdate, now_datetime, nowdate

from kamra.authz import assert_property_access, require_perm
from kamra.front_office_hope import (
	append_status_log,
	fo_mark_room_maintenance,
	fo_update_area_status,
	fo_verify_room,
	is_fo_approver,
)

PRIORITY_RANK = {
	"Urgent": 1,
	"High": 2,
	"Medium": 3,
	"Low": 4,
}

STATUS_RANK = {
	"Open": 1,
	"In Progress": 2,
	"Resolved": 3,
	"Closed": 4,
	"Cancelled": 5,
}

DEFAULT_PREVENTIVE_SCHEDULES: list[dict] = [
	{
		"schedule_name": "Kolam Renang — Cek Pompa, Filter & Kadar pH/Klorin",
		"asset_category": "Kolam Renang & Pompa",
		"location_type": "Public Area",
		"area_match": "Kolam Renang",
		"frequency_days": 7,
		"offset_days": 1,
		"checklist_notes": "Backwash sand filter, cek tekanan pompa sirkulasi, ukur pH (7.2-7.6) & klorin, cek lampu underwater.",
	},
	{
		"schedule_name": "Area Bermain Anak — Inspeksi Keamanan Wahana & Matras",
		"asset_category": "Playground & Keselamatan",
		"location_type": "Public Area",
		"area_match": "Area Bermain Anak",
		"frequency_days": 7,
		"offset_days": 2,
		"checklist_notes": "Cek baut & sambungan perosotan/ayunan, pastikan matras empuk tidak sobek, tidak ada sudut tajam.",
	},
	{
		"schedule_name": "Taman — Cek Lampu Taman, Sprinkler & Drainase",
		"asset_category": "Taman & Irigasi",
		"location_type": "Public Area",
		"area_match": "Taman",
		"frequency_days": 14,
		"offset_days": 3,
		"checklist_notes": "Tes nyala seluruh lampu jalur & gazebo, cek tekanan sprinkler penyiraman, pastikan saluran air tidak tersumbat.",
	},
	{
		"schedule_name": "Auditorium — Cek Sound System, Proyektor, AC Sentral & Lighting",
		"asset_category": "Audio Visual & Auditorium",
		"location_type": "Public Area",
		"area_match": "Auditorium",
		"frequency_days": 30,
		"offset_days": 5,
		"checklist_notes": "Uji mikrofon wireless & mixer audio, cek proyektor/layar, bersihkan filter AC sentral & tes lampu panggung.",
	},
	{
		"schedule_name": "Rooftop — Cek Waterproofing, Railing, Lampu & Talang Air",
		"asset_category": "Rooftop & Waterproofing",
		"location_type": "Public Area",
		"area_match": "Rooftop",
		"frequency_days": 30,
		"offset_days": 7,
		"checklist_notes": "Periksa kebocoran/retak lantai dak, kekokohan railing pengaman, lampu hias & kelancaran pembuangan air hujan.",
	},
	{
		"schedule_name": "Cuci AC & Cek Filter — Gedung Timur (38 Kamar, Lt 1-3)",
		"asset_category": "AC & HVAC",
		"location_type": "Gedung / Lantai",
		"building": "Gedung Timur",
		"floor": "Lantai 1-3",
		"frequency_days": 90,
		"offset_days": 10,
		"checklist_notes": "Cuci unit indoor/outdoor AC bergilir per lantai, cek drainase kondensat & tekanan freon.",
	},
	{
		"schedule_name": "Cuci AC & Cek Filter — Gedung Barat (40 Kamar, Lt 1-3)",
		"asset_category": "AC & HVAC",
		"location_type": "Gedung / Lantai",
		"building": "Gedung Barat",
		"floor": "Lantai 1-3",
		"frequency_days": 90,
		"offset_days": 14,
		"checklist_notes": "Cuci unit indoor/outdoor AC bergilir per lantai, cek drainase kondensat & tekanan freon.",
	},
	{
		"schedule_name": "Genset, Panel Listrik Utama & Pompa Booster Air",
		"asset_category": "Listrik & Genset",
		"location_type": "Utilitas Umum",
		"building": "Semua Gedung",
		"frequency_days": 30,
		"offset_days": 4,
		"checklist_notes": "Pemanasan genset 15 menit, cek level solar & aki, cek suhu panel MDP/SDP, dan tekanan pompa booster air panas/dingin.",
	},
]


def compute_preventive_due_status(next_due: date | str | None, today: date | str | None = None) -> tuple[str, int]:
	"""Return (status_code, days_delta) for a preventive maintenance schedule.

	status_code is one of:
	- 'OVERDUE'  (days_delta < 0)
	- 'DUE_SOON' (0 <= days_delta <= 3)
	- 'SCHEDULED' (days_delta > 3)
	"""
	if not next_due:
		return "SCHEDULED", 999
	d_due = getdate(next_due) if isinstance(next_due, str) else next_due
	d_today = getdate(today) if isinstance(today, str) else (today or getdate(nowdate()))
	delta = (d_due - d_today).days
	if delta < 0:
		return "OVERDUE", delta
	if delta <= 3:
		return "DUE_SOON", delta
	return "SCHEDULED", delta


def ticket_sort_key(ticket: dict) -> tuple:
	"""Sort active tickets with FO lock requests & urgent items at top, then waiting FO verify, then closed."""
	st = ticket.get("status") or "Open"
	lock_req = 0 if (st in ("Open", "In Progress") and cint(ticket.get("lock_requested"))) else 1
	st_rank = STATUS_RANK.get(st, 9)
	pr_rank = PRIORITY_RANK.get(ticket.get("priority") or "Medium", 9)
	return (st_rank, lock_req, pr_rank, str(ticket.get("creation") or ""))


def validate_repair_cost(amount) -> float:
	"""Ensure repair cost is numeric and non-negative."""
	val = flt(amount or 0)
	if val < 0:
		raise ValueError("Biaya perbaikan tidak boleh negatif.")
	return round(val, 2)


def _has_ticket_ext_cols() -> bool:
	return bool(frappe.db.has_column("Service Ticket", "lock_requested"))


def _seed_default_schedules_if_empty(property: str) -> int:
	if not frappe.db.exists("DocType", "Maintenance Schedule"):
		return 0
	if frappe.db.count("Maintenance Schedule", {"property": property}) > 0:
		return 0

	area_by_name: dict[str, str] = {}
	if frappe.db.exists("DocType", "Public Area"):
		for pa in frappe.get_all(
			"Public Area",
			filters={"property": property},
			fields=["name", "area_name", "category"],
		):
			area_by_name[(pa.area_name or "").strip().lower()] = pa.name
			if pa.category:
				area_by_name[pa.category.strip().lower()] = pa.name

	today = getdate(nowdate())
	created = 0
	for tpl in DEFAULT_PREVENTIVE_SCHEDULES:
		pa_link = None
		if tpl.get("area_match"):
			pa_link = area_by_name.get(tpl["area_match"].strip().lower())
		doc = frappe.get_doc({
			"doctype": "Maintenance Schedule",
			"property": property,
			"schedule_name": tpl["schedule_name"],
			"asset_category": tpl["asset_category"],
			"location_type": tpl["location_type"],
			"public_area": pa_link,
			"building": tpl.get("building") or "",
			"floor": tpl.get("floor") or "",
			"frequency_days": tpl["frequency_days"],
			"next_due_date": add_days(today, tpl.get("offset_days", 7)),
			"checklist_notes": tpl.get("checklist_notes") or "",
			"active": 1,
		})
		doc.insert(ignore_permissions=True)
		created += 1
	return created


@frappe.whitelist(methods=["GET"])
@require_perm("Service Ticket", "work_requests")
def maint_command_center(property: str):
	"""Return the complete Maintenance Command Center snapshot for The Hope Heritage:
	active & resolved tickets, FO lock requests, locked rooms/areas, optional
	spareparts/cost/vendor totals, Preventive Maintenance schedules, and history."""
	assert_property_access(property)
	today = getdate(nowdate())
	month_prefix = str(today)[:7]  # YYYY-MM

	# Auto-seed default preventive schedules on first open
	_seed_default_schedules_if_empty(property)

	# Rooms & Public Areas lookup
	room_fields = ["name", "room_number", "floor", "housekeeping_status", "occupancy_status", "notes"]
	if frappe.db.has_column("Room", "building"):
		room_fields.append("building")
	rooms = frappe.get_all(
		"Room",
		filters={"property": property},
		fields=room_fields,
		order_by="room_number asc",
	)
	room_map = {r.name: r for r in rooms}

	areas = []
	area_map = {}
	if frappe.db.exists("DocType", "Public Area"):
		areas = frappe.get_all(
			"Public Area",
			filters={"property": property},
			fields=["name", "area_name", "area_code", "category", "area_status", "maintenance_reason", "pending_note"],
			order_by="area_code asc, area_name asc",
		)
		area_map = {a.name: a for a in areas}

	# Fetch Maintenance tickets
	has_ext = _has_ticket_ext_cols()
	tk_fields = [
		"name", "subject", "priority", "status", "source", "room",
		"description", "resolution_note", "assigned_to_user",
		"creation", "first_response_at", "resolved_on", "resolved_by", "reopened_count",
	]
	if has_ext:
		tk_fields.extend([
			"public_area", "lock_requested", "lock_requested_by", "lock_requested_on",
			"spareparts_used", "repair_cost", "vendor_name",
			"fo_verified_by", "fo_verified_on", "fo_verification_outcome",
		])

	raw_tickets = frappe.get_all(
		"Service Ticket",
		filters={"property": property, "category": "Maintenance"},
		fields=tk_fields,
		order_by="creation desc",
		limit=200,
	)

	# Resolve user full names cleanly
	user_ids = set()
	for tk in raw_tickets:
		for fld in ("assigned_to_user", "resolved_by", "lock_requested_by", "fo_verified_by"):
			if tk.get(fld):
				user_ids.add(tk.get(fld))

	# Preventive schedules
	raw_schedules = []
	if frappe.db.exists("DocType", "Maintenance Schedule"):
		raw_schedules = frappe.get_all(
			"Maintenance Schedule",
			filters={"property": property, "active": 1},
			fields=[
				"name", "schedule_name", "asset_category", "location_type",
				"public_area", "building", "floor", "frequency_days",
				"next_due_date", "last_done_date", "last_done_by",
				"last_cost", "last_vendor", "checklist_notes", "last_notes",
			],
			order_by="next_due_date asc, schedule_name asc",
		)
		for sc in raw_schedules:
			if sc.last_done_by:
				user_ids.add(sc.last_done_by)

	user_names: dict[str, str] = {}
	if user_ids:
		for u in frappe.get_all("User", filters={"name": ("in", list(user_ids))}, fields=["name", "full_name"]):
			user_names[u.name] = u.full_name or u.name

	counts = {
		"open": 0,
		"in_progress": 0,
		"waiting_fo_verify": 0,
		"lock_requests_pending": 0,
		"closed_this_month": 0,
		"total_cost_this_month": 0.0,
		"rooms_in_maintenance": sum(1 for r in rooms if r.housekeeping_status == "Out of Order"),
		"areas_in_maintenance": sum(1 for a in areas if a.area_status == "Maintenance"),
		"preventive_total": len(raw_schedules),
		"preventive_overdue": 0,
		"preventive_due_soon": 0,
	}

	cost_by_loc: dict[str, dict] = {}
	tickets = []
	for tk in raw_tickets:
		rm = room_map.get(tk.room) if tk.room else None
		pa_id = tk.get("public_area") if has_ext else None
		pa = area_map.get(pa_id) if pa_id else None
		# Infer public area from description/subject if ticket was created before migration
		if not pa and not rm and areas:
			subj_low = (tk.subject or "").lower()
			for a in areas:
				if f"[area {a.area_name.lower()}]" in subj_low:
					pa = a
					pa_id = a.name
					break

		cost = flt(tk.get("repair_cost") or 0) if has_ext else 0.0
		lock_req = bool(cint(tk.get("lock_requested"))) if has_ext else False
		is_locked = bool(
			(rm and rm.housekeeping_status == "Out of Order")
			or (pa and pa.area_status == "Maintenance")
		)
		if tk.status == "Open":
			counts["open"] += 1
		elif tk.status == "In Progress":
			counts["in_progress"] += 1
		elif tk.status == "Resolved":
			counts["waiting_fo_verify"] += 1
		elif tk.status == "Closed":
			closed_ref = str(tk.get("fo_verified_on") or tk.resolved_on or tk.creation or "")
			if closed_ref.startswith(month_prefix):
				counts["closed_this_month"] += 1

		if tk.status in ("Open", "In Progress") and lock_req and not is_locked:
			counts["lock_requests_pending"] += 1

		# Track monthly spend & cumulative cost by location
		ref_date = str(tk.resolved_on or tk.creation or "")
		if cost > 0 and ref_date.startswith(month_prefix):
			counts["total_cost_this_month"] = round(counts["total_cost_this_month"] + cost, 2)
		if cost > 0:
			loc_label = (
				f"Kamar {rm.room_number}" if rm
				else (f"Area {pa.area_name}" if pa else "Fasilitas Umum")
			)
			entry = cost_by_loc.setdefault(loc_label, {"location": loc_label, "tickets": 0, "total_cost": 0.0})
			entry["tickets"] += 1
			entry["total_cost"] = round(entry["total_cost"] + cost, 2)

		tickets.append({
			"name": tk.name,
			"subject": tk.subject,
			"priority": tk.priority or "Medium",
			"status": tk.status or "Open",
			"source": tk.source or "Manual",
			"room": tk.room,
			"room_number": rm.room_number if rm else None,
			"building": (rm.get("building") or "") if rm else "",
			"floor": (rm.floor or "") if rm else "",
			"room_hk_status": rm.housekeeping_status if rm else None,
			"room_occupancy": rm.occupancy_status if rm else None,
			"public_area": pa_id,
			"area_name": pa.area_name if pa else None,
			"area_status": pa.area_status if pa else None,
			"is_locked": is_locked,
			"lock_requested": lock_req and not is_locked and tk.status in ("Open", "In Progress"),
			"lock_requested_by_name": user_names.get(tk.get("lock_requested_by"), tk.get("lock_requested_by")) if has_ext and tk.get("lock_requested_by") else None,
			"description": tk.description or "",
			"resolution_note": tk.resolution_note or "",
			"spareparts_used": (tk.get("spareparts_used") or "") if has_ext else "",
			"repair_cost": cost,
			"vendor_name": (tk.get("vendor_name") or "") if has_ext else "",
			"resolved_by_name": user_names.get(tk.resolved_by, tk.resolved_by) if tk.resolved_by else None,
			"resolved_on": str(tk.resolved_on)[:16] if tk.resolved_on else None,
			"fo_verified_by_name": user_names.get(tk.get("fo_verified_by"), tk.get("fo_verified_by")) if has_ext and tk.get("fo_verified_by") else None,
			"fo_verified_on": str(tk.get("fo_verified_on"))[:16] if has_ext and tk.get("fo_verified_on") else None,
			"fo_verification_outcome": (tk.get("fo_verification_outcome") or "") if has_ext else "",
			"reopened_count": cint(tk.reopened_count),
			"awaiting_fo_verify": tk.status == "Resolved",
			"creation": str(tk.creation)[:16],
		})

	tickets.sort(key=ticket_sort_key)

	# Build Preventive Schedule rows
	schedules = []
	for sc in raw_schedules:
		due_status, days_delta = compute_preventive_due_status(sc.next_due_date, today)
		if due_status == "OVERDUE":
			counts["preventive_overdue"] += 1
		elif due_status == "DUE_SOON":
			counts["preventive_due_soon"] += 1

		pa = area_map.get(sc.public_area) if sc.public_area else None
		if flt(sc.last_cost) > 0 and str(sc.last_done_date or "").startswith(month_prefix):
			counts["total_cost_this_month"] = round(counts["total_cost_this_month"] + flt(sc.last_cost), 2)

		schedules.append({
			"name": sc.name,
			"schedule_name": sc.schedule_name,
			"asset_category": sc.asset_category,
			"location_type": sc.location_type,
			"public_area": sc.public_area,
			"area_name": pa.area_name if pa else None,
			"building": sc.building or "",
			"floor": sc.floor or "",
			"frequency_days": cint(sc.frequency_days) or 30,
			"next_due_date": str(sc.next_due_date) if sc.next_due_date else "",
			"due_status": due_status,
			"days_delta": days_delta,
			"last_done_date": str(sc.last_done_date) if sc.last_done_date else None,
			"last_done_by_name": user_names.get(sc.last_done_by, sc.last_done_by) if sc.last_done_by else None,
			"last_cost": flt(sc.last_cost or 0),
			"last_vendor": sc.last_vendor or "",
			"checklist_notes": sc.checklist_notes or "",
			"last_notes": sc.last_notes or "",
		})

	locked_rooms = [
		{
			"name": r.name,
			"room_number": r.room_number,
			"building": r.get("building") or "",
			"floor": r.floor or "",
			"notes": r.notes or "",
		}
		for r in rooms
		if r.housekeeping_status == "Out of Order"
	]
	locked_areas = [
		{
			"name": a.name,
			"area_name": a.area_name,
			"area_status": a.area_status,
			"maintenance_reason": a.maintenance_reason or "",
		}
		for a in areas
		if a.area_status == "Maintenance"
	]

	cost_summary = sorted(cost_by_loc.values(), key=lambda x: x["total_cost"], reverse=True)[:10]

	recent_logs = []
	if frappe.db.exists("DocType", "Room Status Log"):
		raw_logs = frappe.get_all(
			"Room Status Log",
			filters={
				"property": property,
				"action_type": ("in", [
					"hk_report_defect", "maint_create_ticket", "maint_request_lock",
					"fo_mark_maintenance", "maint_report_done", "fo_verify_maintenance",
					"maint_fo_reject", "area_set_maintenance", "area_verify_maintenance",
					"preventive_done",
				]),
			},
			fields=[
				"name", "target_type", "room_number", "area_name",
				"from_status", "to_status", "action_type", "reason", "changed_by", "changed_on",
			],
			order_by="changed_on desc",
			limit=25,
		)
		missing_log_users = {lg.changed_by for lg in raw_logs if lg.changed_by and lg.changed_by not in user_names}
		if missing_log_users:
			for u in frappe.get_all("User", filters={"name": ("in", list(missing_log_users))}, fields=["name", "full_name"]):
				user_names[u.name] = u.full_name or u.name
		for lg in raw_logs:
			recent_logs.append({
				"name": lg.name,
				"target_type": lg.target_type,
				"room_number": lg.room_number,
				"area_name": lg.area_name,
				"from_status": lg.from_status,
				"to_status": lg.to_status,
				"action_type": lg.action_type,
				"reason": lg.reason or "",
				"actor_name": user_names.get(lg.changed_by, lg.changed_by or "-"),
				"logged_on": str(lg.changed_on)[:16] if lg.changed_on else "",
			})

	return {
		"date": str(today),
		"property": property,
		"policies": {
			"fo_only_lock_and_verify": True,
			"track_spareparts_cost_vendor": True,
			"preventive_enabled": True,
		},
		"can": {
			"is_fo_approver": is_fo_approver(),
			"work_tickets": bool(frappe.has_permission("Service Ticket", "work_requests")),
			"manage_schedules": bool(
				frappe.db.exists("DocType", "Maintenance Schedule")
				and frappe.has_permission("Maintenance Schedule", "write")
			),
		},
		"counts": counts,
		"tickets": tickets,
		"locked_rooms": locked_rooms,
		"locked_areas": locked_areas,
		"preventive_schedules": schedules,
		"cost_summary": cost_summary,
		"rooms_lookup": [
			{
				"name": r.name,
				"room_number": r.room_number,
				"building": r.get("building") or "",
				"floor": r.floor or "",
				"housekeeping_status": r.housekeeping_status,
				"occupancy_status": r.occupancy_status,
			}
			for r in rooms
		],
		"areas_lookup": [
			{"name": a.name, "area_name": a.area_name, "area_status": a.area_status}
			for a in areas
		],
		"recent_logs": recent_logs,
	}


@frappe.whitelist(methods=["POST"])
@require_perm("Service Ticket", "work_requests")
def maint_create_ticket(
	property: str,
	subject: str,
	description: str,
	priority: str = "High",
	room: str | None = None,
	public_area: str | None = None,
	request_lock: int = 0,
):
	"""Create a Maintenance ticket for a Room, Public Area, or General Facility.
	If request_lock=1, flags the ticket for FO/Owner lock approval (never locks directly)."""
	assert_property_access(property)
	subj = (subject or "").strip()
	desc = (description or "").strip()
	if not subj:
		frappe.throw(_("Judul kerusakan wajib diisi."))
	if not desc:
		frappe.throw(_("Deskripsi kerusakan wajib diisi."))
	prio = priority if priority in ("Low", "Medium", "High", "Urgent") else "High"

	prefix = ""
	room_number = None
	area_name = None
	if room:
		r = frappe.db.get_value("Room", room, ["property", "room_number"], as_dict=True)
		if not r or r.property != property:
			frappe.throw(_("Kamar tidak ditemukan di properti ini."))
		room_number = r.room_number
		prefix = f"[Kamar {room_number}] "
	elif public_area:
		pa = frappe.db.get_value("Public Area", public_area, ["property", "area_name"], as_dict=True)
		if not pa or pa.property != property:
			frappe.throw(_("Area umum tidak ditemukan di properti ini."))
		area_name = pa.area_name
		prefix = f"[Area {area_name}] "

	full_subject = f"{prefix}{subj}"[:140]
	payload = {
		"doctype": "Service Ticket",
		"property": property,
		"subject": full_subject,
		"category": "Maintenance",
		"priority": prio,
		"status": "Open",
		"source": "Manual",
		"room": room or None,
		"description": desc,
	}
	if _has_ticket_ext_cols():
		if public_area:
			payload["public_area"] = public_area
		if cint(request_lock) and (room or public_area):
			payload["lock_requested"] = 1
			payload["lock_requested_by"] = frappe.session.user
			payload["lock_requested_on"] = now_datetime()

	ticket = frappe.get_doc(payload).insert(ignore_permissions=True)

	from kamra.savings import log_action
	log_action("maint_create_ticket", "Service Ticket", ticket.name, property, rationale=full_subject)

	if room or public_area:
		append_status_log(
			property=property,
			target_type="Room" if room else "Public Area",
			room=room,
			room_number=room_number,
			public_area=public_area,
			area_name=area_name,
			from_status="Laporan Kerusakan",
			to_status="Minta Kunci FO" if cint(request_lock) else f"Tiket {ticket.name} (Open)",
			action_type="maint_request_lock" if cint(request_lock) else "maint_create_ticket",
			reason=f"{subj}: {desc}",
			reference_doctype="Service Ticket",
			reference_name=ticket.name,
		)

	return {
		"ok": True,
		"ticket": ticket.name,
		"subject": full_subject,
		"lock_requested": bool(cint(request_lock) and (room or public_area)),
	}


@frappe.whitelist(methods=["POST"])
@require_perm("Service Ticket", "work_requests")
def maint_start_ticket(ticket: str, note: str | None = None):
	"""Technician starts working on an Open Maintenance ticket (Open -> In Progress)."""
	doc = frappe.get_doc("Service Ticket", ticket)
	assert_property_access(doc.property)
	if doc.category != "Maintenance":
		frappe.throw(_("Tiket {0} bukan kategori Maintenance.").format(ticket))
	if doc.status not in ("Open", "In Progress"):
		frappe.throw(_("Tiket {0} berstatus {1} dan tidak bisa dimulai.").format(ticket, doc.status))

	doc.status = "In Progress"
	if not doc.first_response_at:
		doc.first_response_at = now_datetime()
	if not doc.assigned_to_user:
		doc.assigned_to_user = frappe.session.user
	if (note or "").strip():
		extra = f"\n[Mulai dikerjakan] {(note or '').strip()}"
		doc.description = ((doc.description or "") + extra).strip()
	doc.save(ignore_permissions=True)
	return {"ok": True, "ticket": doc.name, "status": doc.status}


@frappe.whitelist(methods=["POST"])
@require_perm("Service Ticket", "work_requests")
def maint_request_lock(ticket: str, reason: str | None = None):
	"""Technician requests FO/Owner to lock the linked Room or Public Area into MAINTENANCE.
	Enforces A1: technician NEVER sets Room Out of Order or Area Maintenance directly."""
	doc = frappe.get_doc("Service Ticket", ticket)
	assert_property_access(doc.property)
	if doc.category != "Maintenance":
		frappe.throw(_("Tiket {0} bukan kategori Maintenance.").format(ticket))
	if doc.status not in ("Open", "In Progress"):
		frappe.throw(_("Hanya tiket aktif yang bisa mengajukan kunci kamar/area."))
	pa_id = doc.get("public_area") if _has_ticket_ext_cols() else None
	if not doc.room and not pa_id:
		frappe.throw(_("Tiket ini tidak terhubung ke kamar atau area umum."))

	if _has_ticket_ext_cols():
		doc.lock_requested = 1
		doc.lock_requested_by = frappe.session.user
		doc.lock_requested_on = now_datetime()
		doc.save(ignore_permissions=True)

	room_number = frappe.db.get_value("Room", doc.room, "room_number") if doc.room else None
	area_name = frappe.db.get_value("Public Area", pa_id, "area_name") if pa_id else None
	append_status_log(
		property=doc.property,
		target_type="Room" if doc.room else "Public Area",
		room=doc.room,
		room_number=room_number,
		public_area=pa_id,
		area_name=area_name,
		from_status="Permintaan Teknisi",
		to_status="Minta FO Kunci ke MAINTENANCE",
		action_type="maint_request_lock",
		reason=(reason or "").strip() or doc.subject,
		reference_doctype="Service Ticket",
		reference_name=doc.name,
	)
	return {"ok": True, "ticket": doc.name, "lock_requested": True}


@frappe.whitelist(methods=["POST"])
@require_perm("Room", "update_rooms")
def maint_fo_approve_lock(ticket: str, reason: str | None = None):
	"""FO / Owner approves a technician's lock request and locks the Room or Public Area
	into MAINTENANCE via the canonical FO writers."""
	if not is_fo_approver():
		frappe.throw(
			_("Hanya Front Office / Owner (Hotel Admin) yang berwenang mengunci kamar atau area ke MAINTENANCE."),
			frappe.PermissionError,
		)
	doc = frappe.get_doc("Service Ticket", ticket)
	assert_property_access(doc.property)
	pa_id = doc.get("public_area") if _has_ticket_ext_cols() else None
	if not doc.room and not pa_id:
		frappe.throw(_("Tiket ini tidak terhubung ke kamar atau area umum."))

	lock_reason = (reason or "").strip() or f"Tiket {doc.name}: {doc.subject}"
	if doc.room:
		res = fo_mark_room_maintenance(room=doc.room, reason=lock_reason)
	else:
		res = fo_update_area_status(public_area=pa_id, action="set_maintenance", reason=lock_reason)

	if _has_ticket_ext_cols():
		doc.lock_requested = 0
		doc.save(ignore_permissions=True)
	return {"ok": True, "ticket": doc.name, "locked": res}


@frappe.whitelist(methods=["POST"])
@require_perm("Service Ticket", "work_requests")
def maint_complete_ticket(
	ticket: str,
	resolution_note: str,
	spareparts_used: str | None = None,
	repair_cost: float = 0,
	vendor_name: str | None = None,
):
	"""Technician reports a repair finished (status -> Resolved = Menunggu ACC FO) with
	optional spareparts, repair cost (IDR), and external vendor. NEVER unlocks the room directly."""
	doc = frappe.get_doc("Service Ticket", ticket)
	assert_property_access(doc.property)
	if doc.category != "Maintenance":
		frappe.throw(_("Tiket {0} bukan kategori Maintenance.").format(ticket))
	if doc.status not in ("Open", "In Progress"):
		frappe.throw(_("Tiket {0} sudah berstatus {1}.").format(ticket, doc.status))

	note = (resolution_note or "").strip()
	if not note:
		frappe.throw(_("Catatan hasil perbaikan wajib diisi sebelum lapor selesai ke FO."))
	try:
		cost = validate_repair_cost(repair_cost)
	except ValueError as err:
		frappe.throw(_(str(err)))

	parts = (spareparts_used or "").strip()
	vendor = (vendor_name or "").strip()

	doc.status = "Resolved"
	doc.resolved_on = now_datetime()
	doc.resolved_by = frappe.session.user
	doc.resolution_note = note
	if _has_ticket_ext_cols():
		doc.spareparts_used = parts
		doc.repair_cost = cost
		doc.vendor_name = vendor
		doc.lock_requested = 0
	doc.save(ignore_permissions=True)

	pa_id = doc.get("public_area") if _has_ticket_ext_cols() else None
	room_number = frappe.db.get_value("Room", doc.room, "room_number") if doc.room else None
	area_name = frappe.db.get_value("Public Area", pa_id, "area_name") if pa_id else None

	cost_detail = f" · Biaya Rp {int(cost):,}" if cost > 0 else ""
	vendor_detail = f" · Vendor: {vendor}" if vendor else ""
	summary = f"{note}{cost_detail}{vendor_detail}"

	if doc.room or pa_id:
		append_status_log(
			property=doc.property,
			target_type="Room" if doc.room else "Public Area",
			room=doc.room,
			room_number=room_number,
			public_area=pa_id,
			area_name=area_name,
			from_status="Sedang Diperbaiki",
			to_status="Selesai Perbaikan (Menunggu ACC FO)",
			action_type="maint_report_done",
			reason=summary,
			reference_doctype="Service Ticket",
			reference_name=doc.name,
		)

	return {
		"ok": True,
		"ticket": doc.name,
		"status": "Resolved",
		"repair_cost": cost,
		"awaiting_fo_verify": True,
	}


@frappe.whitelist(methods=["POST"])
@require_perm("Room", "update_rooms")
def maint_fo_verify_ticket(ticket: str, outcome: str = "Dirty", note: str | None = None):
	"""FO / Owner verifies a completed Maintenance ticket:
	- 'Dirty': close ticket & send locked Room/Area to HK cleaning queue.
	- 'Ready': close ticket & mark locked Room/Area directly Ready.
	- 'Reopened': reject repair & reopen ticket back to Maintenance with mandatory note."""
	if not is_fo_approver():
		frappe.throw(
			_("Hanya Front Office / Owner (Hotel Admin) yang berwenang memverifikasi hasil perbaikan."),
			frappe.PermissionError,
		)
	doc = frappe.get_doc("Service Ticket", ticket)
	assert_property_access(doc.property)
	if doc.status != "Resolved":
		frappe.throw(_("Tiket {0} belum dilaporkan selesai oleh Maintenance (status: {1}).").format(
			ticket, doc.status))

	out = (outcome or "Dirty").strip()
	if out not in ("Dirty", "Ready", "Reopened"):
		frappe.throw(_("Hasil verifikasi harus Dirty, Ready, atau Reopened."))

	pa_id = doc.get("public_area") if _has_ticket_ext_cols() else None
	reason = (note or "").strip()

	if out == "Reopened":
		if not reason:
			frappe.throw(_("Alasan penolakan wajib diisi saat mengembalikan tiket ke Maintenance."))
		doc.status = "Open"
		doc.resolution_note = ((doc.resolution_note or "") + f"\n[Ditolak FO] {reason}").strip()
		if _has_ticket_ext_cols():
			doc.fo_verification_outcome = "Reopened"
			doc.fo_verified_by = frappe.session.user
			doc.fo_verified_on = now_datetime()
		doc.save(ignore_permissions=True)

		room_number = frappe.db.get_value("Room", doc.room, "room_number") if doc.room else None
		area_name = frappe.db.get_value("Public Area", pa_id, "area_name") if pa_id else None
		if doc.room or pa_id:
			append_status_log(
				property=doc.property,
				target_type="Room" if doc.room else "Public Area",
				room=doc.room,
				room_number=room_number,
				public_area=pa_id,
				area_name=area_name,
				from_status="Menunggu ACC FO",
				to_status="Dikembalikan ke Maintenance (Reopened)",
				action_type="maint_fo_reject",
				reason=reason,
				reference_doctype="Service Ticket",
				reference_name=doc.name,
			)
		return {"ok": True, "ticket": doc.name, "status": "Open", "outcome": "Reopened"}

	# Close ticket & transition locked Room / Public Area via canonical FO writers
	doc.status = "Closed"
	if _has_ticket_ext_cols():
		doc.fo_verified_by = frappe.session.user
		doc.fo_verified_on = now_datetime()
		doc.fo_verification_outcome = out
	doc.save(ignore_permissions=True)

	target_result = None
	if doc.room:
		cur_hk = frappe.db.get_value("Room", doc.room, "housekeeping_status")
		if cur_hk == "Out of Order":
			target_result = fo_verify_room(
				room=doc.room,
				decision="approve",
				reason=reason or f"FO ACC perbaikan tiket {doc.name} -> {out}.",
				target_after_maintenance=out,
			)
	elif pa_id:
		cur_area = frappe.db.get_value("Public Area", pa_id, "area_status")
		if cur_area == "Maintenance":
			target_result = fo_update_area_status(
				public_area=pa_id,
				action="verify_maintenance",
				reason="DIRECT_READY" if out == "Ready" else (reason or f"FO ACC perbaikan {doc.name} -> HK"),
			)

	return {
		"ok": True,
		"ticket": doc.name,
		"status": "Closed",
		"outcome": out,
		"target_result": target_result,
	}


@frappe.whitelist(methods=["POST"])
@require_perm("Maintenance Schedule", "write")
def maint_complete_preventive(
	schedule: str,
	notes: str | None = None,
	repair_cost: float = 0,
	vendor_name: str | None = None,
	create_defect_ticket: int = 0,
	defect_subject: str | None = None,
):
	"""Log completion of a Preventive Maintenance schedule, roll next_due_date forward
	by frequency_days, and optionally spawn a follow-up defect ticket."""
	doc = frappe.get_doc("Maintenance Schedule", schedule)
	assert_property_access(doc.property)
	try:
		cost = validate_repair_cost(repair_cost)
	except ValueError as err:
		frappe.throw(_(str(err)))

	today = getdate(nowdate())
	freq = max(1, cint(doc.frequency_days) or 30)
	doc.last_done_date = today
	doc.last_done_by = frappe.session.user
	doc.last_cost = cost
	doc.last_vendor = (vendor_name or "").strip()
	doc.last_notes = (notes or "").strip() or "Perawatan berkala selesai sesuai checklist."
	doc.next_due_date = add_days(today, freq)
	doc.save(ignore_permissions=True)

	area_name = frappe.db.get_value("Public Area", doc.public_area, "area_name") if doc.public_area else None
	append_status_log(
		property=doc.property,
		target_type="Public Area" if doc.public_area else "Room",
		public_area=doc.public_area,
		area_name=area_name or doc.schedule_name,
		from_status="Jadwal Preventive",
		to_status=f"Selesai · Jadwal Berikutnya {doc.next_due_date}",
		action_type="preventive_done",
		reason=doc.last_notes + (f" · Biaya Rp {int(cost):,}" if cost > 0 else ""),
		reference_doctype="Maintenance Schedule",
		reference_name=doc.name,
	)

	spawned_ticket = None
	if cint(create_defect_ticket):
		d_subj = (defect_subject or "").strip() or f"Temuan Preventive: {doc.schedule_name}"
		d_desc = doc.last_notes
		t_res = maint_create_ticket(
			property=doc.property,
			subject=d_subj,
			description=d_desc,
			priority="High",
			public_area=doc.public_area,
			request_lock=0,
		)
		spawned_ticket = t_res["ticket"]

	return {
		"ok": True,
		"schedule": doc.name,
		"next_due_date": str(doc.next_due_date),
		"last_cost": cost,
		"spawned_ticket": spawned_ticket,
	}


@frappe.whitelist(methods=["POST"])
@require_perm("Maintenance Schedule", "create")
def maint_save_preventive_schedule(
	property: str,
	schedule_name: str,
	asset_category: str = "AC & HVAC",
	location_type: str = "Public Area",
	frequency_days: int = 30,
	next_due_date: str | None = None,
	public_area: str | None = None,
	building: str | None = None,
	floor: str | None = None,
	checklist_notes: str | None = None,
):
	"""Add a new recurring Preventive Maintenance schedule for the property."""
	assert_property_access(property)
	sname = (schedule_name or "").strip()
	if not sname:
		frappe.throw(_("Nama jadwal perawatan wajib diisi."))
	freq = cint(frequency_days)
	if freq < 1 or freq > 365:
		frappe.throw(_("Frekuensi perawatan harus antara 1 sampai 365 hari."))

	doc = frappe.get_doc({
		"doctype": "Maintenance Schedule",
		"property": property,
		"schedule_name": sname,
		"asset_category": asset_category or "Lainnya",
		"location_type": location_type or "Public Area",
		"public_area": public_area or None,
		"building": building or "",
		"floor": (floor or "").strip(),
		"frequency_days": freq,
		"next_due_date": next_due_date or add_days(getdate(nowdate()), freq),
		"checklist_notes": (checklist_notes or "").strip(),
		"active": 1,
	}).insert(ignore_permissions=True)

	return {"ok": True, "schedule": doc.name, "next_due_date": str(doc.next_due_date)}
