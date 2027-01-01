# Copyright (c) 2026, HeyKoala and contributors
# For license information, please see license.txt

"""Housekeeping module for The Hope Heritage (78 Rooms + 5 Public Areas).

Policies configured for The Hope Heritage:
- Mandatory 5-star checklist: HK must tick EVERY required item on a room or
  public area before submitting "Selesai -> Menunggu Verifikasi FO".
- Priority queue only (no SLA countdown timers):
    1. URGENT_BACK_TO_BACK (Dirty room with arrival today)
    2. FO_REJECTED (Dirty room rejected by FO, showing FO rejection reason)
    3. DIRTY_REGULER (Standard checkout / room-move dirty room)
    4. PENDING_FO_VERIFY (Clean, waiting for FO ACC)
    5. READY / OCCUPIED / MAINTENANCE
- HK NEVER marks a room Ready or a Public Area Ready directly; FO verifies.
- Direct Maintenance defect reporting: HK creates Maintenance Service Tickets
  directly from any Room or Public Area, immediately visible to FO & Maintenance.
"""

from __future__ import annotations

import json

import frappe
from frappe import _
from frappe.utils import cint, getdate, now_datetime, nowdate

from kamra.authz import ADMIN, assert_property_access, require_perm
from kamra.front_office_hope import append_status_log, fo_update_area_status

ROOM_CHECKLIST_ITEMS: list[dict] = [
	{"key": "linen", "label": "Ganti linen, sarung bantal & duvet bersih"},
	{"key": "bathroom", "label": "Sanitasi kamar mandi, kloset, cermin & lantai kering"},
	{"key": "amenities", "label": "Lengkapi handuk, sabun, dental kit & air mineral"},
	{"key": "floor_dust", "label": "Vacuum, pel lantai & bersihkan debu furnitur/balkon"},
	{"key": "electronics", "label": "Cek AC, TV, lampu, saklar & kunci pintu berfungsi normal"},
	{"key": "minibar_lost", "label": "Cek minibar, aset kamar & pastikan tidak ada barang tertinggal"},
]

AREA_CHECKLIST_ITEMS: dict[str, list[dict]] = {
	"Taman": [
		{"key": "paths", "label": "Sapu jalur setapak & bersihkan daun/sampah di area rumput"},
		{"key": "plants", "label": "Cek penyiraman & kerapian tanaman hias"},
		{"key": "benches", "label": "Lap bangku taman & cek kebersihan lampu taman"},
		{"key": "bins", "label": "Kosongkan & ganti plastik tempat sampah taman"},
	],
	"Auditorium": [
		{"key": "carpet", "label": "Vacuum karpet utama & bersihkan area panggung"},
		{"key": "seating", "label": "Rapikan barisan kursi, meja & podium"},
		{"key": "glass_ac", "label": "Lap pintu kaca & pastikan AC/ventilasi bersih dan segar"},
		{"key": "av_check", "label": "Rapikan kabel & area meja operator audio-visual"},
		{"key": "restroom", "label": "Sanitasi toilet tamu auditorium & isi ulang tisu/sabun"},
	],
	"Kolam Renang": [
		{"key": "water_ph", "label": "Cek kejernihan air kolam, bersihkan daun & catat kadar pH"},
		{"key": "deck", "label": "Sikat & bilas deck anti-slip sekeliling kolam"},
		{"key": "loungers", "label": "Lap & rapikan kursi jemur, meja samping & payung"},
		{"key": "towels", "label": "Isi ulang stok handuk pool bersih & kumpulkan handuk kotor"},
		{"key": "shower", "label": "Bersihkan area pancuran bilas & ruang ganti kolam"},
	],
	"Area Bermain Anak": [
		{"key": "toys", "label": "Sanitasi mainan anak & perosotan dengan cairan aman anak"},
		{"key": "mats", "label": "Bersihkan & lap matras lembut / lantai bermain"},
		{"key": "safety", "label": "Periksa pengaman sudut & pastikan tidak ada bagian tajam/lepas"},
		{"key": "air_bins", "label": "Cek sirkulasi udara & kosongkan tempat sampah"},
	],
	"Rooftop": [
		{"key": "deck_glass", "label": "Pel lantai deck & bersihkan railing kaca rooftop"},
		{"key": "lounge", "label": "Lap & rapikan meja, sofa lounge & area duduk"},
		{"key": "lighting", "label": "Cek kebersihan lampu dekorasi & pencahayaan malam"},
		{"key": "pantry", "label": "Bersihkan area pantry/bar rooftop & toilet tamu"},
	],
}

DEFAULT_AREA_CHECKLIST: list[dict] = [
	{"key": "floor", "label": "Sapu, pel & pastikan lantai area bersih dan kering"},
	{"key": "furniture", "label": "Lap & rapikan seluruh furnitur dan fasilitas area"},
	{"key": "bins", "label": "Kosongkan tempat sampah & pastikan area bebas bau"},
]


def checklist_for_area(category_or_name: str | None) -> list[dict]:
	return AREA_CHECKLIST_ITEMS.get(category_or_name or "", DEFAULT_AREA_CHECKLIST)


def validate_mandatory_checklist(required_items: list[dict], checked_keys) -> list[str]:
	"""Ensure every mandatory checklist item is ticked before submission.
	Returns missing item labels (empty list means all items are satisfied)."""
	if isinstance(checked_keys, str):
		try:
			checked_keys = json.loads(checked_keys)
		except (ValueError, TypeError):
			checked_keys = [x.strip() for x in checked_keys.split(",") if x.strip()]
	checked_set = {str(k).strip() for k in (checked_keys or []) if str(k).strip()}
	return [item["label"] for item in required_items if item["key"] not in checked_set]


def room_priority_bucket(
	*,
	occupancy_status: str | None,
	housekeeping_status: str | None,
	has_arrival_today: bool,
	was_fo_rejected: bool,
) -> tuple[int, str, str]:
	"""Return (sort_rank, bucket_code, Indonesian_label) without SLA timers."""
	if occupancy_status == "Occupied":
		return 6, "OCCUPIED", "Terisi Tamu"
	if housekeeping_status == "Out of Order":
		return 7, "MAINTENANCE", "Maintenance"
	if housekeeping_status == "Ready":
		return 5, "READY", "READY (ACC FO)"
	if housekeeping_status == "Clean":
		return 4, "PENDING_FO_VERIFY", "Menunggu ACC FO"
	# Dirty room priorities
	if has_arrival_today:
		return 1, "URGENT_BACK_TO_BACK", "PRIORITAS 1 · Back-to-Back (Tiba Hari Ini)"
	if was_fo_rejected:
		return 2, "FO_REJECTED", "PRIORITAS 2 · Ditolak FO (Perlu Ulang)"
	return 3, "DIRTY_REGULER", "PRIORITAS 3 · Kamar Kotor (Dirty)"


def _can_assign_hk() -> bool:
	if frappe.session.user == "Administrator":
		return True
	allowed = {"Housekeeping Supervisor", "Front Desk", *ADMIN}
	return bool(set(frappe.get_roles()) & allowed)


@frappe.whitelist()
@require_perm("Housekeeping Task", "do_housekeeping")
def hk_command_center(property: str):
	"""Unified Housekeeping workspace for The Hope Heritage:
	Prioritized 78 rooms (no SLA countdown), 5 Public Areas with mandatory
	checklists, open Maintenance defect tickets, Lost & Found, and HK staff list."""
	assert_property_access(property)
	from kamra.business_date import get_business_date

	today = getdate(get_business_date(property))

	room_fields = [
		"name", "room_number", "room_type", "floor",
		"housekeeping_status", "occupancy_status", "notes",
	]
	for extra in ("building", "room_view"):
		if frappe.db.has_column("Room", extra):
			room_fields.append(extra)

	rooms = frappe.get_all(
		"Room", filters={"property": property},
		fields=room_fields, order_by="room_number asc",
	)
	rt_map = dict(
		frappe.get_all("Room Type", filters={"property": property},
		               fields=["name", "room_type_name"], as_list=True)
	)

	# Arrivals today (for Back-to-Back Priority 1 detection)
	arrivals_by_room: dict[str, dict] = {}
	for a in frappe.get_all(
		"Reservation",
		filters={"property": property, "status": "Confirmed", "check_in_date": today, "room": ("is", "set")},
		fields=["name", "room", "guest_name", "eta"],
		order_by="creation asc",
	):
		arrivals_by_room.setdefault(a.room, a)

	# Latest rejection reason per room from immutable Room Status Log
	last_log_by_room: dict[str, dict] = {}
	if frappe.db.exists("DocType", "Room Status Log"):
		for log in frappe.get_all(
			"Room Status Log",
			filters={"property": property, "target_type": "Room"},
			fields=["room", "action_type", "reason", "changed_by", "changed_on"],
			order_by="changed_on desc, creation desc",
			limit=300,
		):
			if log.room and log.room not in last_log_by_room:
				last_log_by_room[log.room] = log

	# Open HK tasks (cleaning & room check)
	open_tasks = frappe.get_all(
		"Housekeeping Task",
		filters={"property": property, "status": ("in", ["Pending", "In Progress"])},
		fields=["name", "room", "task_type", "status", "priority", "assigned_to_user", "notes", "reservation"],
		order_by="creation desc",
	)
	task_by_room: dict[str, dict] = {}
	room_checks: list[dict] = []
	room_num_map = {r.name: r.room_number for r in rooms}
	for t in open_tasks:
		if t.task_type == "Room Check":
			room_checks.append({
				"name": t.name,
				"room": t.room,
				"room_number": room_num_map.get(t.room, t.room),
				"reservation": t.reservation,
				"status": t.status,
				"assigned_to_user": t.assigned_to_user,
				"notes": t.notes or "",
			})
		elif t.room and t.room not in task_by_room:
			task_by_room[t.room] = t

	# HK Staff assignable list
	hk_role_users = frappe.get_all(
		"Has Role",
		filters={"role": ("in", ["Housekeeping", "Housekeeping Supervisor"]), "parenttype": "User"},
		pluck="parent",
	)
	hk_staff = []
	if hk_role_users:
		hk_staff = frappe.get_all(
			"User",
			filters={"name": ("in", list(set(hk_role_users))), "enabled": 1},
			fields=["name", "full_name"],
			order_by="full_name asc",
		)
	user_name_map = {u.name: (u.full_name or u.name) for u in hk_staff}

	# Open Maintenance tickets linked to rooms or public areas
	open_tickets = frappe.get_all(
		"Service Ticket",
		filters={
			"property": property,
			"category": "Maintenance",
			"status": ("in", ["Open", "In Progress"]),
		},
		fields=["name", "subject", "priority", "status", "room", "description", "creation"],
		order_by="creation desc",
		limit=100,
	)
	tickets_by_room: dict[str, list[dict]] = {}
	for tk in open_tickets:
		if tk.room:
			tickets_by_room.setdefault(tk.room, []).append({
				"name": tk.name, "subject": tk.subject, "priority": tk.priority, "status": tk.status,
			})

	# Build prioritized room cards
	room_cards = []
	counts = {
		"total": len(rooms),
		"urgent_back_to_back": 0,
		"fo_rejected": 0,
		"dirty_total": 0,
		"pending_fo_verify": 0,
		"ready": 0,
		"occupied": 0,
		"maintenance": 0,
	}

	for r in rooms:
		arr = arrivals_by_room.get(r.name)
		last_log = last_log_by_room.get(r.name)
		was_rejected = bool(
			r.housekeeping_status == "Dirty"
			and last_log
			and last_log.action_type == "fo_verify_reject"
		)
		rank, bucket, label = room_priority_bucket(
			occupancy_status=r.occupancy_status,
			housekeeping_status=r.housekeeping_status,
			has_arrival_today=bool(arr),
			was_fo_rejected=was_rejected,
		)
		if bucket == "URGENT_BACK_TO_BACK":
			counts["urgent_back_to_back"] += 1
			counts["dirty_total"] += 1
		elif bucket == "FO_REJECTED":
			counts["fo_rejected"] += 1
			counts["dirty_total"] += 1
		elif bucket == "DIRTY_REGULER":
			counts["dirty_total"] += 1
		elif bucket == "PENDING_FO_VERIFY":
			counts["pending_fo_verify"] += 1
		elif bucket == "READY":
			counts["ready"] += 1
		elif bucket == "OCCUPIED":
			counts["occupied"] += 1
		elif bucket == "MAINTENANCE":
			counts["maintenance"] += 1

		tk = task_by_room.get(r.name)
		assignee = tk.assigned_to_user if tk else None
		room_cards.append({
			"name": r.name,
			"room_number": r.room_number,
			"building": r.get("building") or "",
			"floor": r.get("floor") or "",
			"room_view": r.get("room_view") or "",
			"room_type_name": rt_map.get(r.room_type, r.room_type),
			"housekeeping_status": r.housekeeping_status or "Dirty",
			"occupancy_status": r.occupancy_status or "Vacant",
			"priority_rank": rank,
			"priority_bucket": bucket,
			"priority_label": label,
			"rejection_reason": last_log.reason if was_rejected else None,
			"arrival_today": {
				"reservation": arr.name,
				"guest_name": arr.guest_name,
				"eta": str(arr.eta)[:5] if arr.eta else None,
			} if arr else None,
			"assignee": assignee,
			"assignee_name": user_name_map.get(assignee, assignee) if assignee else None,
			"task_name": tk.name if tk else None,
			"open_maintenance_tickets": tickets_by_room.get(r.name, []),
			"notes": r.notes or "",
		})

	room_cards.sort(key=lambda x: (x["priority_rank"], x["building"], x["floor"], x["room_number"]))

	# 5 Public Areas with mandatory checklists
	areas = []
	area_needs_clean = 0
	area_pending_fo = 0
	if frappe.db.exists("DocType", "Public Area"):
		raw_areas = frappe.get_all(
			"Public Area",
			filters={"property": property},
			fields=[
				"name", "area_name", "area_code", "category", "area_status",
				"supports_event", "event_name", "pending_note",
				"maintenance_reason", "checklist_summary", "last_verified_on",
			],
			order_by="area_code asc, area_name asc",
		)
		area_rank_map = {
			"Needs Cleaning": 1,
			"Pending Verification": 2,
			"In Event": 3,
			"Maintenance": 4,
			"Ready": 5,
		}
		for a in raw_areas:
			if a.area_status == "Needs Cleaning":
				area_needs_clean += 1
			elif a.area_status == "Pending Verification":
				area_pending_fo += 1
			areas.append({
				**a,
				"supports_event": bool(cint(a.supports_event)),
				"last_verified_on": str(a.last_verified_on) if a.last_verified_on else None,
				"priority_rank": area_rank_map.get(a.area_status, 9),
				"checklist": checklist_for_area(a.category or a.area_name),
			})
		areas.sort(key=lambda x: (x["priority_rank"], x["area_name"]))

	# Lost & Found recent items
	lost_items = []
	if frappe.db.exists("DocType", "Lost And Found Item"):
		for lf in frappe.get_all(
			"Lost And Found Item",
			filters={"property": property},
			fields=["name", "item_description", "condition", "found_in_room", "found_on", "found_by", "status", "notes"],
			order_by="found_on desc, creation desc",
			limit=30,
		):
			lost_items.append({
				**lf,
				"room_number": room_num_map.get(lf.found_in_room, lf.found_in_room or "-"),
				"found_on": str(lf.found_on or ""),
			})

	return {
		"date": str(today),
		"property": property,
		"can": {
			"assign_staff": _can_assign_hk(),
			"report_defect": bool(frappe.has_permission("Service Ticket", "work_requests")),
		},
		"policies": {
			"mandatory_checklist": True,
			"use_sla_timers": False,
			"direct_maintenance_reporting": True,
			"fo_only_ready_verification": True,
		},
		"counts": {
			**counts,
			"area_total": len(areas),
			"area_needs_clean": area_needs_clean,
			"area_pending_fo": area_pending_fo,
			"open_maintenance_tickets": len(open_tickets),
			"room_checks_open": len(room_checks),
		},
		"room_checklist": ROOM_CHECKLIST_ITEMS,
		"rooms": room_cards,
		"public_areas": areas,
		"room_checks": room_checks,
		"maintenance_tickets": [
			{
				"name": t.name,
				"subject": t.subject,
				"priority": t.priority,
				"status": t.status,
				"room": t.room,
				"room_number": room_num_map.get(t.room, "") if t.room else "",
				"description": t.description or "",
				"creation": str(t.creation)[:16],
			}
			for t in open_tickets
		],
		"lost_and_found": lost_items,
		"hk_staff": [{"user": u.name, "full_name": u.full_name or u.name} for u in hk_staff],
	}


@frappe.whitelist(methods=["POST"])
@require_perm("Room", "update_rooms")
def hk_submit_room_clean(room: str, checked_items, note: str | None = None):
	"""HK submits a cleaned room to the FO verification queue after completing
	100% of mandatory room checklist items. Never sets Ready directly."""
	missing = validate_mandatory_checklist(ROOM_CHECKLIST_ITEMS, checked_items)
	if missing:
		frappe.throw(
			_("Checklist belum lengkap! Wajib centang semua poin sebelum lapor ke FO. Belum dicentang: {0}").format(
				"; ".join(missing[:3]) + (f" (+{len(missing) - 3} lainnya)" if len(missing) > 3 else "")
			)
		)

	r = frappe.db.get_value(
		"Room", room,
		["name", "property", "room_number", "housekeeping_status", "occupancy_status"],
		as_dict=True,
	)
	if not r:
		frappe.throw(_("Kamar {0} tidak ditemukan.").format(room), frappe.DoesNotExistError)
	assert_property_access(r.property)
	if r.occupancy_status == "Occupied":
		frappe.throw(_("Kamar {0} masih OCCUPIED.").format(r.room_number))
	if r.housekeeping_status == "Out of Order":
		frappe.throw(_("Kamar {0} sedang MAINTENANCE. Tunggu verifikasi selesai dari FO terlebih dahulu.").format(r.room_number))

	from kamra.api import set_housekeeping_status

	prev = r.housekeeping_status or "Dirty"
	set_housekeeping_status(room, "Clean")

	# Close any open cleaning task for this room
	for tk_name in frappe.get_all(
		"Housekeeping Task",
		filters={
			"room": room,
			"task_type": ("not in", ["Inspection", "Room Check"]),
			"status": ("in", ["Pending", "In Progress"]),
		},
		pluck="name",
	):
		tk_doc = frappe.get_doc("Housekeeping Task", tk_name)
		tk_doc.status = "Done"
		tk_doc.notes = (note or "").strip() or "Checklist 6/6 kamar bintang 5 selesai."
		tk_doc.save(ignore_permissions=True)

	detail = "Checklist kamar 6/6 lengkap." + (f" Catatan: {(note or '').strip()}" if (note or "").strip() else "")
	frappe.db.set_value("Room", room, "notes", detail)
	append_status_log(
		property=r.property,
		target_type="Room",
		room=r.name,
		room_number=r.room_number,
		from_status=prev,
		to_status="Clean (Menunggu ACC FO)",
		action_type="hk_submit_clean",
		reason=detail,
	)
	return {"ok": True, "room": room, "room_number": r.room_number, "housekeeping_status": "Clean"}


@frappe.whitelist(methods=["POST"])
@require_perm("Public Area", "write")
def hk_submit_area_clean(public_area: str, checked_items, note: str | None = None):
	"""HK submits a cleaned Public Area to the FO verification queue after ticking
	100% of that area's mandatory checklist items."""
	doc = frappe.get_doc("Public Area", public_area)
	assert_property_access(doc.property)
	req_items = checklist_for_area(doc.category or doc.area_name)
	missing = validate_mandatory_checklist(req_items, checked_items)
	if missing:
		frappe.throw(
			_("Checklist area {0} belum lengkap! Wajib centang semua poin. Belum dicentang: {1}").format(
				doc.area_name,
				"; ".join(missing[:3]) + (f" (+{len(missing) - 3} lainnya)" if len(missing) > 3 else ""),
			)
		)
	if doc.area_status in ("In Event", "Maintenance"):
		frappe.throw(_("Area {0} sedang berstatus {1} dan belum bisa dilaporkan bersih.").format(
			doc.area_name, doc.area_status))

	detail = f"Checklist area {len(req_items)}/{len(req_items)} lengkap." + (
		f" Catatan: {(note or '').strip()}" if (note or "").strip() else ""
	)
	return fo_update_area_status(public_area=public_area, action="submit_clean", reason=detail)


@frappe.whitelist(methods=["POST"])
@require_perm("Service Ticket", "work_requests")
def hk_report_defect(
	property: str,
	subject: str,
	description: str,
	priority: str = "High",
	room: str | None = None,
	public_area: str | None = None,
):
	"""Allow HK to directly create a Maintenance Service Ticket for a Room or
	one of the 5 Public Areas so both FO and Maintenance see it immediately."""
	assert_property_access(property)
	subj = (subject or "").strip()
	desc = (description or "").strip()
	if not subj:
		frappe.throw(_("Judul kerusakan wajib diisi."))
	if not desc:
		frappe.throw(_("Deskripsi kerusakan wajib diisi."))
	prio = priority if priority in ("Low", "Medium", "High", "Urgent") else "High"

	location_prefix = ""
	room_number = None
	area_name = None
	if room:
		r = frappe.db.get_value("Room", room, ["property", "room_number"], as_dict=True)
		if not r or r.property != property:
			frappe.throw(_("Kamar tidak ditemukan di properti ini."))
		room_number = r.room_number
		location_prefix = f"[Kamar {room_number}] "
	elif public_area:
		pa = frappe.db.get_value("Public Area", public_area, ["property", "area_name"], as_dict=True)
		if not pa or pa.property != property:
			frappe.throw(_("Area umum tidak ditemukan di properti ini."))
		area_name = pa.area_name
		location_prefix = f"[Area {area_name}] "

	full_subject = f"{location_prefix}{subj}"[:140]
	reporter = frappe.db.get_value("User", frappe.session.user, "full_name") or frappe.session.user
	full_desc = f"Dilaporkan dari lapangan (HK: {reporter}):\n{desc}"
	if area_name:
		full_desc = f"Lokasi Area Umum: {area_name} ({public_area})\n" + full_desc

	ticket_payload = {
		"doctype": "Service Ticket",
		"property": property,
		"subject": full_subject,
		"category": "Maintenance",
		"priority": prio,
		"status": "Open",
		"source": "Manual",
		"room": room or None,
		"description": full_desc,
	}
	if public_area and frappe.db.has_column("Service Ticket", "public_area"):
		ticket_payload["public_area"] = public_area
	ticket = frappe.get_doc(ticket_payload).insert(ignore_permissions=True)

	from kamra.savings import log_action
	log_action(
		"hk_report_maintenance", "Service Ticket", ticket.name, property,
		rationale=full_subject,
	)
	if room:
		append_status_log(
			property=property, target_type="Room", room=room, room_number=room_number,
			from_status="Lapor Kerusakan", to_status=f"Tiket {ticket.name} (Open)",
			action_type="hk_report_defect", reason=f"{subj}: {desc}",
			reference_doctype="Service Ticket", reference_name=ticket.name,
		)
	elif public_area:
		append_status_log(
			property=property, target_type="Public Area", public_area=public_area, area_name=area_name,
			from_status="Lapor Kerusakan", to_status=f"Tiket {ticket.name} (Open)",
			action_type="hk_report_defect", reason=f"{subj}: {desc}",
			reference_doctype="Service Ticket", reference_name=ticket.name,
		)
	return {"ok": True, "ticket": ticket.name, "subject": full_subject, "priority": prio}


@frappe.whitelist(methods=["POST"])
@require_perm("Housekeeping Task", "do_housekeeping")
def hk_assign_room_staff(property: str, room: str, assignee: str):
	"""Assign (or create) an open cleaning task for a room to a specific HK attendant."""
	assert_property_access(property)
	if not _can_assign_hk():
		frappe.throw(_("Hanya Supervisor HK, FO, atau Admin yang dapat membagi tugas petugas."),
		             frappe.PermissionError)
	if frappe.db.get_value("Room", room, "property") != property:
		frappe.throw(_("Kamar bukan milik properti ini."))
	if not frappe.db.exists("User", {"name": assignee, "enabled": 1}):
		frappe.throw(_("Petugas HK tidak ditemukan atau tidak aktif."))

	existing = frappe.db.get_value(
		"Housekeeping Task",
		{"room": room, "task_type": ("not in", ["Inspection", "Room Check"]), "status": ("in", ["Pending", "In Progress"])},
		"name",
	)
	if existing:
		doc = frappe.get_doc("Housekeeping Task", existing)
		doc.assigned_to_user = assignee
		doc.assignment_status = "Assigned"
		doc.save(ignore_permissions=True)
		task_name = doc.name
	else:
		doc = frappe.get_doc({
			"doctype": "Housekeeping Task",
			"property": property,
			"room": room,
			"task_type": "Checkout Clean",
			"priority": "Medium",
			"status": "Pending",
			"assigned_to_user": assignee,
			"assignment_status": "Assigned",
		}).insert(ignore_permissions=True)
		task_name = doc.name
	return {"ok": True, "task": task_name, "room": room, "assignee": assignee}


@frappe.whitelist(methods=["POST"])
@require_perm("Housekeeping Task", "do_housekeeping")
def hk_log_lost_and_found(
	property: str,
	item_description: str,
	condition: str = "Found",
	room: str | None = None,
	notes: str | None = None,
):
	"""Log a Lost & Found item (Found / Missing / Damaged) from a room or public area."""
	assert_property_access(property)
	desc = (item_description or "").strip()
	if not desc:
		frappe.throw(_("Deskripsi barang wajib diisi."))
	cond = condition if condition in ("Found", "Missing", "Damaged") else "Found"
	reporter = frappe.db.get_value("User", frappe.session.user, "full_name") or frappe.session.user
	doc = frappe.get_doc({
		"doctype": "Lost And Found Item",
		"property": property,
		"item_description": desc,
		"condition": cond,
		"found_in_room": room or None,
		"found_on": nowdate(),
		"found_by": reporter,
		"status": "In Storage",
		"notes": (notes or "").strip(),
	}).insert(ignore_permissions=True)
	return {"ok": True, "item": doc.name, "status": doc.status}
