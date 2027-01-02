"""The Hope Heritage - Check-In Gate "3 Lampu Hijau" (Single Write Path).

Powers the unified Check-In drawer on `/kamra/fo-hope`:
- Lampu Uang  : green when remaining <= 1 or OTA Prepaid; yellow when DP paid; red when unpaid.
- Lampu Kamar : green only when all required rooms are assigned & READY (not DIRTY/MAINTENANCE/OCCUPIED).
- Lampu Tamu  : green when ID type/number, WA phone (or no_phone_flag), terms consent, and digital
                signature are complete (ID photo saved to Frappe private bucket via `id_documents.py`).

Smart routing priority:
- Walk-In            : room -> money -> guest
- Reservasi Satuan   : money -> room -> guest  (OTA Prepaid auto-green & skipped)
- Rombongan / Multi  : money -> room -> guest  (1 master folio + multi-select N rooms + 1 lead guest)
"""

from __future__ import annotations

import json

import frappe
from frappe import _
from frappe.utils import cint, flt, now_datetime

from kamra.authz import assert_property_access, require_perm, verify_supervisor
from kamra.hope_ops import append_hope_audit


def compute_gate_lights(
	*,
	total: float,
	paid: float,
	remaining: float,
	ota_prepaid: bool,
	rooms_required: int,
	rooms_ready_assigned: int,
	rooms_assigned: int,
	has_id: bool,
	has_phone_or_flag: bool,
	terms_accepted: bool,
	has_signature: bool,
	mode: str = "single",
) -> dict:
	"""Pure deterministic status engine for the 3 Check-In lights + smart routing."""
	if ota_prepaid or (total > 0 and remaining <= 1):
		money = "green"
	elif paid > 0:
		money = "yellow"
	else:
		money = "red"

	req = max(1, int(rooms_required or 1))
	if rooms_ready_assigned >= req:
		room = "green"
	elif rooms_assigned > 0 or rooms_ready_assigned > 0:
		room = "yellow" if rooms_ready_assigned > 0 else "red"
	else:
		room = "red"

	guest_checks = [bool(has_id), bool(has_phone_or_flag), bool(terms_accepted), bool(has_signature)]
	if all(guest_checks):
		guest = "green"
	elif any(guest_checks):
		guest = "yellow"
	else:
		guest = "red"

	order = ["room", "money", "guest"] if mode == "walk_in" else ["money", "room", "guest"]
	states = {"money": money, "room": room, "guest": guest}
	first_pending = next((k for k in order if states[k] != "green"), None)

	return {
		"money": money,
		"room": room,
		"guest": guest,
		"order": order,
		"first_pending": first_pending or order[0],
		"all_green": money == "green" and room == "green" and guest == "green",
	}


def _is_room_ready(room_name: str | None, prop: str) -> tuple[bool, str]:
	if not room_name:
		return False, "UNASSIGNED"
	r = frappe.db.get_value(
		"Room", room_name,
		["housekeeping_status", "occupancy_status", "property"],
		as_dict=True,
	)
	if not r or r.property != prop:
		return False, "UNKNOWN"
	blk = frappe.db.exists(
		"Room Block",
		{"room": room_name, "reason": "Maintenance", "block_status": "Active"},
	)
	if blk or r.housekeeping_status == "Out of Order":
		return False, "MAINTENANCE"
	if r.occupancy_status == "Occupied":
		return False, "OCCUPIED"
	if r.housekeeping_status == "Ready":
		return True, "READY"
	return False, "DIRTY"


def _group_reservations(res_doc) -> list:
	gb = getattr(res_doc, "group_booking", None)
	if not gb:
		return [res_doc]
	names = frappe.get_all(
		"Reservation",
		filters={"group_booking": gb, "status": ("in", ["Confirmed", "Held", "Pending Payment", "Checked In"])},
		pluck="name",
		order_by="creation asc",
	)
	return [frappe.get_doc("Reservation", n) for n in (names or [res_doc.name])]


def _build_gate_payload(res_doc, mode_override: str | None = None) -> dict:
	from kamra.api import _deposit_state

	prop = res_doc.property
	group_docs = _group_reservations(res_doc)
	is_group = len(group_docs) > 1 or bool(getattr(res_doc, "group_booking", None))
	mode = mode_override or (
		"group" if is_group
		else "walk_in" if (res_doc.source or "").lower() == "walk-in"
		else "single"
	)

	# Single source of truth for money (master folio if group, else guest folio)
	if is_group and res_doc.group_booking:
		group_folio = frappe.db.get_value(
			"Folio",
			{"group_booking": res_doc.group_booking, "folio_type": "Group"},
			["name", "grand_total", "payments_total", "balance", "invoice_number"],
			as_dict=True,
		)
		total = sum(flt(d.amount_after_tax or 0) for d in group_docs)
		paid = sum(flt(d.advance_paid or 0) for d in group_docs)
		if group_folio:
			total = max(total, flt(group_folio.grand_total or 0))
			paid = max(paid, flt(group_folio.payments_total or 0))
		ota_prepaid = all(
			(d.source == "OTA" or bool(d.ota_ref)) and not cint(d.is_pay_at_hotel)
			for d in group_docs
		)
		remaining = 0.0 if ota_prepaid else max(0.0, round(total - paid))
		folio_name = group_folio.name if group_folio else frappe.db.get_value(
			"Folio", {"reservation": res_doc.name, "folio_type": "Guest"}, "name"
		)
		invoice_no = group_folio.invoice_number if group_folio else None
	else:
		dep = _deposit_state(res_doc)
		total = flt(dep.get("total") or res_doc.amount_after_tax or 0)
		paid = flt(dep.get("paid") or 0)
		remaining = flt(dep.get("remaining") or 0)
		ota_prepaid = bool(dep.get("ota_prepaid"))
		folio_row = frappe.db.get_value(
			"Folio", {"reservation": res_doc.name, "folio_type": "Guest"},
			["name", "invoice_number"], as_dict=True,
		) or {}
		folio_name = folio_row.get("name")
		invoice_no = folio_row.get("invoice_number")

	rooms_info = []
	ready_assigned = 0
	assigned_count = 0
	for d in group_docs:
		ok, phys = _is_room_ready(d.room, prop)
		if d.room:
			assigned_count += 1
		if ok:
			ready_assigned += 1
		rn = frappe.db.get_value("Room", d.room, "room_number") if d.room else ""
		rt_name = frappe.db.get_value("Room Type", d.room_type, "room_type_name") or d.room_type
		rooms_info.append({
			"reservation": d.name,
			"guest_name": d.guest_name,
			"room": d.room,
			"room_number": rn or "",
			"room_type": d.room_type,
			"room_type_name": rt_name,
			"physical_status": phys,
			"is_ready": ok,
			"status": d.status,
			"id_type": getattr(d, "id_type", "") or "",
			"id_number": getattr(d, "id_number", "") or "",
			"has_id_photo": bool(getattr(d, "id_document", None)),
		})

	guest_phone = ""
	guest_id_type = getattr(res_doc, "id_type", "") or ""
	guest_id_number = getattr(res_doc, "id_number", "") or ""
	if res_doc.guest:
		g = frappe.db.get_value("Guest", res_doc.guest, ["phone", "id_type", "id_number"], as_dict=True) or {}
		guest_phone = g.get("phone") or ""
		guest_id_type = guest_id_type or (g.get("id_type") or "")
		guest_id_number = guest_id_number or (g.get("id_number") or "")

	no_phone = bool(cint(getattr(res_doc, "no_phone_flag", 0) or 0))
	phone_digits = "".join(ch for ch in guest_phone if ch.isdigit())
	has_phone_or_flag = no_phone or len(phone_digits) >= 9
	has_id = bool(guest_id_type and guest_id_number.strip())
	terms_ok = bool(cint(getattr(res_doc, "terms_accepted", 0) or 0) or cint(getattr(res_doc, "precheckin_consent", 0) or 0))
	sig_data = getattr(res_doc, "precheckin_signature", "") or ""
	has_sig = bool(sig_data.strip())

	lights = compute_gate_lights(
		total=total,
		paid=paid,
		remaining=remaining,
		ota_prepaid=ota_prepaid,
		rooms_required=len(group_docs),
		rooms_ready_assigned=ready_assigned,
		rooms_assigned=assigned_count,
		has_id=has_id,
		has_phone_or_flag=has_phone_or_flag,
		terms_accepted=terms_ok,
		has_signature=has_sig,
		mode=mode,
	)

	payments = []
	if folio_name:
		payments = frappe.get_all(
			"Folio Payment",
			filters={"parent": folio_name, "parenttype": "Folio", "is_voided": 0},
			fields=["name", "invoice_no", "posting_date", "mode", "payment_kind", "amount",
			        "cash_received", "change_given", "target_account", "reference"],
			order_by="idx asc",
		)

	return {
		"reservation": res_doc.name,
		"group_booking": getattr(res_doc, "group_booking", None),
		"property": prop,
		"mode": mode,
		"is_group": is_group,
		"status": res_doc.status,
		"source": res_doc.source or "Manual",
		"channel": res_doc.channel or res_doc.source or "Direct",
		"ota_ref": res_doc.ota_ref,
		"guest_name": res_doc.guest_name,
		"check_in_date": str(res_doc.check_in_date),
		"check_out_date": str(res_doc.check_out_date),
		"nights": cint(res_doc.nights or 1),
		"adults": cint(res_doc.adults or 1),
		"children": cint(res_doc.children or 0),
		"breakfast_included": bool(cint(getattr(res_doc, "breakfast_included", 0) or 0)),
		"money": {
			"folio": folio_name,
			"invoice_no": invoice_no,
			"total": round(total),
			"paid": round(paid),
			"remaining": round(remaining),
			"ota_prepaid": ota_prepaid,
			"payments": payments,
		},
		"rooms": rooms_info,
		"rooms_required": len(group_docs),
		"guest": {
			"id_type": guest_id_type,
			"id_number": guest_id_number,
			"has_id_photo": bool(getattr(res_doc, "id_document", None)),
			"id_document": getattr(res_doc, "id_document", None),
			"phone": guest_phone,
			"no_phone_flag": no_phone,
			"terms_accepted": terms_ok,
			"terms_accepted_on": str(getattr(res_doc, "terms_accepted_on", "") or "")[:16],
			"has_signature": has_sig,
			"signature": sig_data,
			"signature_source": getattr(res_doc, "signature_source", "") or "",
		},
		"lights": lights,
	}


@frappe.whitelist()
@require_perm("Reservation", "read")
def hope_checkin_gate_state(reservation: str, mode: str | None = None):
	"""Read model for the 3 Lampu Hijau Check-In drawer."""
	res_doc = frappe.get_doc("Reservation", reservation)
	assert_property_access(res_doc.property)
	return _build_gate_payload(res_doc, mode_override=mode)


@frappe.whitelist(methods=["POST"])
@require_perm("Reservation", "handle_stays")
def hope_save_guest_registration(
	reservation: str,
	id_type: str = "KTP",
	id_number: str = "",
	phone: str = "",
	no_phone_flag: int = 0,
	terms_accepted: int = 0,
	signature_data: str | None = None,
	signature_source: str = "Desk Canvas",
	id_photo_data: str | None = None,
	extra_room_ids: str | None = None,
):
	"""Save Lampu Tamu registration data (ID type/number, private-bucket ID photo,
	WA phone or no_phone_flag, terms consent, digital signature, optional group IDs)."""
	res_doc = frappe.get_doc("Reservation", reservation)
	assert_property_access(res_doc.property)

	id_t = (id_type or "KTP").strip()
	if id_t not in ("KTP", "SIM", "Paspor"):
		id_t = "KTP"
	id_num = (id_number or "").strip()
	no_hp = 1 if cint(no_phone_flag) else 0
	hp = (phone or "").strip()
	if not no_hp and hp and len("".join(ch for ch in hp if ch.isdigit())) < 9:
		frappe.throw(_("Nomor WhatsApp minimal 9-10 digit (atau centang 'Tamu tanpa WA')."))

	updates: dict = {
		"id_type": id_t,
		"id_number": id_num,
		"no_phone_flag": no_hp,
	}
	if cint(terms_accepted):
		updates["terms_accepted"] = 1
		updates["precheckin_consent"] = 1
		if not getattr(res_doc, "terms_accepted_on", None):
			updates["terms_accepted_on"] = now_datetime()
	else:
		updates["terms_accepted"] = 0

	if signature_data and signature_data.strip().startswith("data:image/"):
		updates["precheckin_signature"] = signature_data.strip()
		updates["signature_source"] = "QR Mobile" if signature_source == "QR Mobile" else "Desk Canvas"

	for k, v in updates.items():
		if res_doc.meta.has_field(k):
			frappe.db.set_value("Reservation", res_doc.name, k, v)

	# Sync Guest master record for future stays
	if res_doc.guest:
		g_upd = {"id_type": id_t, "id_number": id_num}
		if hp:
			g_upd["phone"] = hp
		frappe.db.set_value("Guest", res_doc.guest, g_upd)

	# Store ID photo in Frappe private bucket via Kamra's canonical sanitizer
	if id_photo_data and id_photo_data.strip().startswith("data:image/"):
		from kamra.id_documents import store_id_document
		store_id_document(res_doc, id_photo_data.strip(), "desk")

	# Optional per-room IDs for Rombongan
	if extra_room_ids:
		try:
			parsed = json.loads(extra_room_ids) if isinstance(extra_room_ids, str) else extra_room_ids
			if isinstance(parsed, list):
				for item in parsed:
					rname = item.get("reservation")
					if rname and frappe.db.exists("Reservation", {"name": rname, "property": res_doc.property}):
						frappe.db.set_value("Reservation", rname, {
							"id_type": item.get("id_type") or "KTP",
							"id_number": (item.get("id_number") or "").strip(),
						})
		except Exception:
			frappe.log_error(title="extra_room_ids parse error")

	append_hope_audit(
		res_doc.property, "guest_registration_saved",
		f"Registrasi tamu {res_doc.guest_name} ({id_t})",
		target_doctype="Reservation", target_name=res_doc.name,
		payload={"id_type": id_t, "has_id_number": bool(id_num), "no_phone_flag": bool(no_hp),
		         "terms_accepted": bool(cint(terms_accepted)), "has_signature": bool(signature_data)},
	)
	res_doc.reload()
	return _build_gate_payload(res_doc)


@frappe.whitelist(methods=["POST"])
@require_perm("Reservation", "handle_stays")
def hope_assign_rooms_atomic(
	reservation: str,
	rooms,
	allow_type_change: int = 0,
):
	"""Assign 1 (single/walk-in) or N (group) READY rooms atomically from the 2D Floorplan."""
	res_doc = frappe.get_doc("Reservation", reservation)
	assert_property_access(res_doc.property)
	prop = res_doc.property

	room_list = json.loads(rooms) if isinstance(rooms, str) else list(rooms or [])
	room_list = [r for r in room_list if r]
	if not room_list:
		frappe.throw(_("Pilih minimal 1 kamar READY di Denah 2D."))
	if len(set(room_list)) != len(room_list):
		frappe.throw(_("Tidak boleh memilih nomor kamar yang sama dua kali."))

	group_docs = _group_reservations(res_doc)
	if len(room_list) != len(group_docs):
		frappe.throw(
			_("Pilih tepat {0} kamar READY sesuai jumlah kamar reservasi.").format(len(group_docs))
		)

	# Validate every selected room is READY and belongs to this property
	for rname in room_list:
		ok, phys = _is_room_ready(rname, prop)
		if not ok:
			rn = frappe.db.get_value("Room", rname, "room_number") or rname
			frappe.throw(
				_("Kamar {0} tidak bisa dipilih karena berstatus {1}. Hanya kamar READY yang boleh dipilih.").format(rn, phys)
			)

	price_delta = 0.0
	for doc, rname in zip(group_docs, room_list, strict=True):
		r_row = frappe.db.get_value("Room", rname, ["room_number", "room_type"], as_dict=True)
		if r_row.room_type != doc.room_type:
			if not cint(allow_type_change):
				frappe.throw(
					_("Kamar {0} berbeda tipe dari booking. Aktifkan opsi ganti/upgrade tipe untuk melanjutkan.").format(r_row.room_number)
				)
			old_price = flt(frappe.db.get_value("Room Type", doc.room_type, "base_price") or 0)
			new_price = flt(frappe.db.get_value("Room Type", r_row.room_type, "base_price") or 0)
			nights = max(1, cint(doc.nights or 1))
			delta = (new_price - old_price) * nights * 1.1  # includes 10% PB1
			price_delta += delta
			frappe.db.set_value("Reservation", doc.name, {
				"room": rname,
				"room_type": r_row.room_type,
				"amount_after_tax": max(0.0, round(flt(doc.amount_after_tax or 0) + delta)),
				"room_assigned_by": frappe.session.user,
				"room_assigned_at": now_datetime(),
			})
		else:
			frappe.db.set_value("Reservation", doc.name, {
				"room": rname,
				"room_assigned_by": frappe.session.user,
				"room_assigned_at": now_datetime(),
			})

	append_hope_audit(
		prop, "checkin_gate_rooms_assigned",
		f"Plot {len(room_list)} kamar READY dari Denah 2D",
		target_doctype="Reservation", target_name=res_doc.name,
		payload={"rooms": room_list, "price_delta": round(price_delta)},
	)
	res_doc.reload()
	return _build_gate_payload(res_doc)


@frappe.whitelist(methods=["POST"])
@require_perm("Reservation", "handle_stays")
def hope_complete_checkin_gate(
	reservation: str,
	supervisor: str | None = None,
	pin: str | None = None,
	override_reason: str | None = None,
):
	"""Final atomic Check-In gate. Requires all 3 lights GREEN unless a valid
	Supervisor PIN + written reason override is provided (logged immutably)."""
	from kamra.api import check_in as canonical_check_in

	res_doc = frappe.get_doc("Reservation", reservation)
	assert_property_access(res_doc.property)
	payload = _build_gate_payload(res_doc)
	lights = payload["lights"]

	approved_by = None
	if not lights["all_green"]:
		note = (override_reason or "").strip()
		if not supervisor or not pin or len(note) < 5:
			missing = [k.upper() for k in ("money", "room", "guest") if lights[k] != "green"]
			frappe.throw(
				_("Check-In terkunci — lampu belum hijau: {0}. Selesaikan semua lampu atau gunakan Override PIN Supervisor + alasan.").format(", ".join(missing))
			)
		approved_by = verify_supervisor(res_doc.property, supervisor, pin)
		append_hope_audit(
			res_doc.property, "override_checkin_gate", note,
			supervisor_user=approved_by,
			target_doctype="Reservation", target_name=res_doc.name,
			payload={"lights": lights},
		)

	# Atomic check-in across single or multi-room group booking
	checked_in_rooms = []
	frappe.db.savepoint("hope_gate_checkin")
	try:
		for r_info in payload["rooms"]:
			if r_info["status"] == "Checked In":
				checked_in_rooms.append(r_info["room_number"])
				continue
			canonical_check_in(r_info["reservation"], room=r_info["room"])
			checked_in_rooms.append(r_info["room_number"] or r_info["room"])
	except Exception:
		frappe.db.rollback(save_point="hope_gate_checkin")
		raise

	append_hope_audit(
		res_doc.property, "checkin_gate_completed",
		f"Check-In 3 Lampu Hijau selesai: kamar {', '.join(str(x) for x in checked_in_rooms)}",
		supervisor_user=approved_by,
		target_doctype="Reservation", target_name=res_doc.name,
		payload={"rooms": checked_in_rooms, "mode": payload["mode"], "override": bool(approved_by)},
	)

	res_doc.reload()
	updated = _build_gate_payload(res_doc)
	return {
		"ok": True,
		"checked_in_rooms": checked_in_rooms,
		"override_by": approved_by,
		"gate": updated,
	}
