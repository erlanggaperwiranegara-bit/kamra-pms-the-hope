"""The Hope Heritage — Interactive Floorplan (2D primary + optional 3D view).

Models the exact architectural footprint from `LAS_20200115.pdf`:
- 85 architectural unit slots across 4 levels:
  - B1: 3 units  (Gedung Timur: 2 B + 1 A)
  - L1: 22 units (Gedung Barat: 9 A | Gedung Timur: 4 B + 1 A + 8 A)
  - L2: 34 units (Gedung Barat: 17 A | Gedung Timur: 17 A) + connecting bridge
  - L3: 26 units (Gedung Barat: 1 A + 4 C + 8 A | Gedung Timur: 4 C + 1 A + 8 A)
- Orientation confirmed by management:
  - Sayap Kiri (Grid 1-5)  = Gedung Barat (39 slots)
  - Sayap Kanan (Grid 6-10) = Gedung Timur (46 slots, shifted +3.2m North)
- Live operational single source of truth:
  - 78 sellable rooms stay in Kamra's `Room` DocType (live status, Room Type,
    AC/Non-AC from Room Type, Weekday/Weekend Price List 2027).
  - The remaining 7 slots default to Non-Kamar (kantor/gudang/staf) and can be
    reassigned anytime from the floorplan UI.
  - Per-slot custom overrides (room link, non-room flag/label, custom AC label,
    operational note) are stored compactly in `Property Setting` under
    `hope_floorplan_overrides` via `kamra.settings.write_kv` (no schema change).
"""

from __future__ import annotations

import json

import frappe

from kamra.authz import ADMIN, assert_property_access, require_perm
from kamra.settings import clear_cache, write_kv

OVERRIDES_KEY = "hope_floorplan_overrides"
EDIT_ROLES = {"Front Desk", *ADMIN}

# Exact metric geometry from LAS_20200115.pdf
LEFT_X = 0.0
RIGHT_X = 31.0
LEFT_Y = 0.0
RIGHT_Y = 3.2
ROW_D = 6.0
CORR_D = 2.2
NORTH_Y = ROW_D + CORR_D  # 8.2

UNIT_SIZE_LABEL = {
	"A": "3 x 6 m (18 m²)",
	"B": "6 x 6 m (36 m²)",
	"C": "6 x 6 m (36 m² Suite)",
}

FLOOR_ORDER = ["L3", "L2", "L1", "B1"]
FLOOR_DB_LABEL = {
	"B1": "B1",
	"L1": "Lantai 1",
	"L2": "Lantai 2",
	"L3": "Lantai 3",
}


def _slot(
	slot_id: str,
	floor: str,
	building: str,
	row: str,
	x0: float,
	x1: float,
	y0: float,
	y1: float,
	unit_type: str,
	grid_label: str,
	code: str,
) -> dict:
	return {
		"slot_id": slot_id,
		"floor": floor,
		"building": building,
		"row": row,  # "N" (Grid C-D) or "S" (Grid A-B)
		"x0": x0,
		"x1": x1,
		"y0": y0,
		"y1": y1,
		"unit_type": unit_type,
		"size_label": UNIT_SIZE_LABEL[unit_type],
		"grid_label": grid_label,
		"code": code,
	}


def _build_slots() -> list[dict]:
	slots: list[dict] = []

	def add_row_a(floor: str, building: str, row: str, base_x: float, base_y: float,
	              row_y: float, start_slot: int, count: int, seq_start: int):
		prefix = "B" if building == "Barat" else "T"
		for i in range(count):
			s = start_slot + i
			x0 = base_x + s * 3.0
			if building == "Barat":
				g = max(1, (s + 1) // 2)
				grid = "< 1" if s == 0 else f"Grid {min(5, g)}{'+' if s % 2 == 1 else '-'}"
			else:
				g = 6 + (s // 2)
				grid = "> 10" if s == 8 else f"Grid {g}-{g + 1}"
			idx = seq_start + i
			slots.append(_slot(
				f"{prefix}-{floor}-{row}-A{idx}", floor, building, row,
				x0, x0 + 3.0, base_y + row_y, base_y + row_y + ROW_D,
				"A", grid, f"A{idx}",
			))

	def add_barat_south(floor: str):
		add_row_a(floor, "Barat", "S", LEFT_X, LEFT_Y, 0.0, 0, 4, 10)
		add_row_a(floor, "Barat", "S", LEFT_X, LEFT_Y, 0.0, 5, 4, 14)

	def add_timur_south(floor: str):
		add_row_a(floor, "Timur", "S", RIGHT_X, RIGHT_Y, 0.0, 0, 4, 10)
		add_row_a(floor, "Timur", "S", RIGHT_X, RIGHT_Y, 0.0, 5, 4, 14)

	# B1: 3 units (Timur only: 2 B + 1 A)
	slots.append(_slot("T-B1-N-B1", "B1", "Timur", "N", RIGHT_X + 12, RIGHT_X + 18,
	                   RIGHT_Y + NORTH_Y, RIGHT_Y + NORTH_Y + ROW_D, "B", "Grid 8-9", "B1"))
	slots.append(_slot("T-B1-N-B2", "B1", "Timur", "N", RIGHT_X + 18, RIGHT_X + 24,
	                   RIGHT_Y + NORTH_Y, RIGHT_Y + NORTH_Y + ROW_D, "B", "Grid 9-10", "B2"))
	slots.append(_slot("T-B1-N-A1", "B1", "Timur", "N", RIGHT_X + 24, RIGHT_X + 27,
	                   RIGHT_Y + NORTH_Y, RIGHT_Y + NORTH_Y + ROW_D, "A", "> 10", "A1"))

	# L1: 22 units (Barat: 5A + 4A | Timur: 4B + 1A + 8A)
	add_row_a("L1", "Barat", "N", LEFT_X, LEFT_Y, NORTH_Y, 0, 5, 1)
	add_row_a("L1", "Barat", "S", LEFT_X, LEFT_Y, 0.0, 0, 4, 6)
	for i in range(4):
		slots.append(_slot(f"T-L1-N-B{i + 1}", "L1", "Timur", "N",
		                   RIGHT_X + i * 6, RIGHT_X + (i + 1) * 6,
		                   RIGHT_Y + NORTH_Y, RIGHT_Y + NORTH_Y + ROW_D,
		                   "B", f"Grid {6 + i}-{7 + i}", f"B{i + 1}"))
	slots.append(_slot("T-L1-N-A1", "L1", "Timur", "N", RIGHT_X + 24, RIGHT_X + 27,
	                   RIGHT_Y + NORTH_Y, RIGHT_Y + NORTH_Y + ROW_D, "A", "> 10", "A1"))
	add_timur_south("L1")

	# L2: 34 units (Barat: 9A + 8A | Timur: 9A + 8A)
	add_row_a("L2", "Barat", "N", LEFT_X, LEFT_Y, NORTH_Y, 0, 9, 1)
	add_barat_south("L2")
	add_row_a("L2", "Timur", "N", RIGHT_X, RIGHT_Y, NORTH_Y, 0, 9, 1)
	add_timur_south("L2")

	# L3: 26 units (Barat: 1A + 4C + 8A | Timur: 4C + 1A + 8A)
	slots.append(_slot("B-L3-N-A1", "L3", "Barat", "N", LEFT_X, LEFT_X + 3,
	                   LEFT_Y + NORTH_Y, LEFT_Y + NORTH_Y + ROW_D, "A", "< 1", "A1"))
	for i in range(4):
		slots.append(_slot(f"B-L3-N-C{i + 1}", "L3", "Barat", "N",
		                   LEFT_X + 3 + i * 6, LEFT_X + 9 + i * 6,
		                   LEFT_Y + NORTH_Y, LEFT_Y + NORTH_Y + ROW_D,
		                   "C", f"Grid {1 + i}-{2 + i}", f"C{i + 1}"))
	add_barat_south("L3")
	for i in range(4):
		slots.append(_slot(f"T-L3-N-C{i + 1}", "L3", "Timur", "N",
		                   RIGHT_X + i * 6, RIGHT_X + (i + 1) * 6,
		                   RIGHT_Y + NORTH_Y, RIGHT_Y + NORTH_Y + ROW_D,
		                   "C", f"Grid {6 + i}-{7 + i}", f"C{i + 1}"))
	slots.append(_slot("T-L3-N-A1", "L3", "Timur", "N", RIGHT_X + 24, RIGHT_X + 27,
	                   RIGHT_Y + NORTH_Y, RIGHT_Y + NORTH_Y + ROW_D, "A", "> 10", "A1"))
	add_timur_south("L3")

	# Normalize sequential display codes per floor & type (A1..An, B1..Bn, C1..Cn)
	for fl in ("B1", "L1", "L2", "L3"):
		counts = {"A": 0, "B": 0, "C": 0}
		for s in slots:
			if s["floor"] == fl:
				t = s["unit_type"]
				counts[t] += 1
				s["code"] = f"{t}{counts[t]}"

	return slots


ARCHITECTURAL_SLOTS: list[dict] = _build_slots()
SLOT_BY_ID: dict[str, dict] = {s["slot_id"]: s for s in ARCHITECTURAL_SLOTS}

ARCHITECTURAL_EXTRAS: list[dict] = [
	# B1 non-unit areas
	{"id": "B1-UTL", "floor": "B1", "building": "Barat", "kind": "SHELL",
	 "x0": LEFT_X, "x1": LEFT_X + 6, "y0": LEFT_Y, "y1": LEFT_Y + NORTH_Y + ROW_D,
	 "label": "Area Servis / Gudang B1"},
	{"id": "B1-TG-T", "floor": "B1", "building": "Timur", "kind": "STAIR",
	 "x0": RIGHT_X + 12, "x1": RIGHT_X + 15, "y0": RIGHT_Y, "y1": RIGHT_Y + ROW_D,
	 "label": "Tangga Timur"},
	{"id": "B1-HALL-T", "floor": "B1", "building": "Timur", "kind": "SHELL",
	 "x0": RIGHT_X + 15, "x1": RIGHT_X + 27, "y0": RIGHT_Y, "y1": RIGHT_Y + ROW_D,
	 "label": "Hall / Area Bawah Timur"},
	# L1 facilities & stairs
	{"id": "L1-GYM", "floor": "L1", "building": "Barat", "kind": "FACILITY",
	 "x0": LEFT_X + 15, "x1": LEFT_X + 27, "y0": LEFT_Y + NORTH_Y, "y1": LEFT_Y + NORTH_Y + ROW_D,
	 "label": "GYM / FACILITY"},
	{"id": "L1-FAC", "floor": "L1", "building": "Barat", "kind": "FACILITY",
	 "x0": LEFT_X + 15, "x1": LEFT_X + 27, "y0": LEFT_Y, "y1": LEFT_Y + ROW_D,
	 "label": "FACILITY"},
	{"id": "L1-TG-B", "floor": "L1", "building": "Barat", "kind": "STAIR",
	 "x0": LEFT_X + 12, "x1": LEFT_X + 15, "y0": LEFT_Y, "y1": LEFT_Y + ROW_D,
	 "label": "Tangga Barat"},
	{"id": "L1-TG-T", "floor": "L1", "building": "Timur", "kind": "STAIR",
	 "x0": RIGHT_X + 12, "x1": RIGHT_X + 15, "y0": RIGHT_Y, "y1": RIGHT_Y + ROW_D,
	 "label": "Tangga Timur"},
	# L2 bridge & stairs
	{"id": "L2-BRIDGE", "floor": "L2", "building": "Bridge", "kind": "BRIDGE",
	 "x0": 27.0, "x1": 31.0, "y0": LEFT_Y, "y1": RIGHT_Y + NORTH_Y + ROW_D,
	 "label": "Jembatan / Teras L2"},
	{"id": "L2-TG-B", "floor": "L2", "building": "Barat", "kind": "STAIR",
	 "x0": LEFT_X + 12, "x1": LEFT_X + 15, "y0": LEFT_Y, "y1": LEFT_Y + ROW_D,
	 "label": "Tangga Barat"},
	{"id": "L2-TG-T", "floor": "L2", "building": "Timur", "kind": "STAIR",
	 "x0": RIGHT_X + 12, "x1": RIGHT_X + 15, "y0": RIGHT_Y, "y1": RIGHT_Y + ROW_D,
	 "label": "Tangga Timur"},
	# L3 stairs
	{"id": "L3-TG-B", "floor": "L3", "building": "Barat", "kind": "STAIR",
	 "x0": LEFT_X + 12, "x1": LEFT_X + 15, "y0": LEFT_Y, "y1": LEFT_Y + ROW_D,
	 "label": "Tangga Barat"},
	{"id": "L3-TG-T", "floor": "L3", "building": "Timur", "kind": "STAIR",
	 "x0": RIGHT_X + 12, "x1": RIGHT_X + 15, "y0": RIGHT_Y, "y1": RIGHT_Y + ROW_D,
	 "label": "Tangga Timur"},
]


def _resolve_property(property: str | None) -> str:
	name = property or frappe.db.get_value("Property", {"property_name": "The Hope Heritage"}, "name")
	if not name:
		frappe.throw("Properti The Hope Heritage belum dibuat. Jalankan setup Hope terlebih dahulu.")
	assert_property_access(name)
	return name


def _can_edit() -> bool:
	if frappe.session.user == "Administrator":
		return True
	return bool(set(frappe.get_roles()) & EDIT_ROLES) and bool(frappe.has_permission("Room", "write"))


def _read_overrides(prop: str) -> dict[str, dict]:
	raw = frappe.db.get_value(
		"Property Setting", {"property": prop, "setting_key": OVERRIDES_KEY}, "value"
	)
	if not raw:
		return {}
	try:
		parsed = json.loads(raw)
		return parsed if isinstance(parsed, dict) else {}
	except Exception:
		return {}


def _display_status(occ: str | None, hk: str | None) -> str:
	if hk == "Out of Order":
		return "Maintenance"
	if occ == "Occupied":
		return "Occupied"
	if hk == "Ready":
		return "Ready"
	if hk in ("Clean", "Inspected"):
		return "Pending FO"
	return "Dirty"


def _compute_default_slot_rooms(slots: list[dict], rooms: list[dict]) -> dict[str, dict | None]:
	"""Deterministically attach the 78 live Room records to 85 architectural slots.

	Pass 1 matches exact (building, floor); pass 2 places any leftover room
	into the next open slot (preferring L1/L2/L3 before B1). Remaining slots
	default to Non-Kamar.
	"""
	used_rooms: set[str] = set()
	assigned: dict[str, dict | None] = {s["slot_id"]: None for s in slots}

	by_bf: dict[tuple[str, str], list[dict]] = {}
	for r in rooms:
		key = (r.get("building") or "", r.get("floor") or "")
		by_bf.setdefault(key, []).append(r)

	# Prefer putting rooms into matching building & floor first
	for s in slots:
		key = (s["building"], FLOOR_DB_LABEL.get(s["floor"], s["floor"]))
		bucket = by_bf.get(key) or []
		while bucket and bucket[0]["name"] in used_rooms:
			bucket.pop(0)
		if bucket:
			rm = bucket.pop(0)
			assigned[s["slot_id"]] = rm
			used_rooms.add(rm["name"])

	# Pass 2: place leftover rooms in non-B1 open slots first
	leftovers = [r for r in rooms if r["name"] not in used_rooms]
	open_slots = [s for s in slots if assigned[s["slot_id"]] is None]
	open_slots.sort(key=lambda s: (1 if s["floor"] == "B1" else 0, s["building"], s["floor"], s["slot_id"]))
	for s, rm in zip(open_slots, leftovers, strict=False):
		assigned[s["slot_id"]] = rm
		used_rooms.add(rm["name"])

	return assigned


def _room_types_with_rates(prop: str) -> list[dict]:
	rts = frappe.get_all(
		"Room Type",
		filters={"property": prop, "disabled": 0},
		fields=[
			"name", "room_type_name", "room_type_code", "base_price",
			"air_conditioning", "adults_capacity", "tax_percent",
		],
		order_by="base_price asc",
	)
	seasons = frappe.get_all(
		"Season",
		filters={"property": prop, "disabled": 0, "adjustment_type": "Absolute"},
		fields=["room_type", "days_of_week", "adjustment_value"],
	)
	weekend_by_rt: dict[str, float] = {}
	for sn in seasons:
		dow = (sn.get("days_of_week") or "").lower()
		if sn.get("room_type") and ("fri" in dow or "sat" in dow or "sun" in dow):
			weekend_by_rt[sn["room_type"]] = float(sn.get("adjustment_value") or 0)
	for rt in rts:
		rt["weekday_price"] = float(rt.get("base_price") or 0)
		rt["weekend_price"] = weekend_by_rt.get(rt["name"], float(rt.get("base_price") or 0))
	return rts


@frappe.whitelist()
@require_perm("Room", "read")
def floorplan_hope_overview(property: str | None = None):
	"""Return all 85 architectural slots enriched with live Room status,
	Room Type (AC/Non-AC & 2027 weekday/weekend price), and user overrides."""
	prop = _resolve_property(property)
	rooms = frappe.get_all(
		"Room",
		filters={"property": prop},
		fields=[
			"name", "room_number", "room_type", "floor", "building",
			"room_view", "housekeeping_status", "occupancy_status",
			"is_sample_room_number", "notes",
		],
		order_by="building asc, floor asc, room_number asc",
	)
	room_by_name = {r["name"]: r for r in rooms}
	room_by_number = {r["room_number"]: r for r in rooms}

	rts = _room_types_with_rates(prop)
	rt_by_name = {rt["name"]: rt for rt in rts}
	overrides = _read_overrides(prop)

	# Build slot -> Room mapping honoring explicit overrides first
	assigned: dict[str, dict | None] = {}
	explicit_rooms: set[str] = set()
	for s in ARCHITECTURAL_SLOTS:
		ov = overrides.get(s["slot_id"]) or {}
		if ov.get("nr"):
			assigned[s["slot_id"]] = None
			continue
		rn = ov.get("rn")
		if rn and (rn in room_by_name or rn in room_by_number):
			rm = room_by_name.get(rn) or room_by_number[rn]
			if rm["name"] not in explicit_rooms:
				assigned[s["slot_id"]] = rm
				explicit_rooms.add(rm["name"])

	remaining_slots = [
		s for s in ARCHITECTURAL_SLOTS
		if s["slot_id"] not in assigned and not (overrides.get(s["slot_id"]) or {}).get("nr")
	]
	remaining_rooms = [r for r in rooms if r["name"] not in explicit_rooms]
	default_map = _compute_default_slot_rooms(remaining_slots, remaining_rooms)
	assigned.update(default_map)

	enriched: list[dict] = []
	counts = {
		"total_slots": len(ARCHITECTURAL_SLOTS),
		"active_rooms": 0,
		"non_room": 0,
		"ac": 0,
		"non_ac": 0,
		"ready": 0,
		"occupied": 0,
		"dirty": 0,
		"pending_fo": 0,
		"maintenance": 0,
	}

	for s in ARCHITECTURAL_SLOTS:
		ov = overrides.get(s["slot_id"]) or {}
		rm = assigned.get(s["slot_id"])
		is_non_room = bool(ov.get("nr")) or rm is None
		rt = rt_by_name.get(rm["room_type"]) if rm else None
		ac_custom = (ov.get("ac") or "").strip()
		if ac_custom:
			ac_flag = "AC" if ac_custom.lower().startswith("ac") else "Non AC"
		elif rt:
			ac_flag = rt.get("air_conditioning") or "Non AC"
		else:
			ac_flag = ""

		if is_non_room:
			status = "Non-Kamar"
			counts["non_room"] += 1
		else:
			status = _display_status(rm.get("occupancy_status"), rm.get("housekeeping_status"))
			counts["active_rooms"] += 1
			if ac_flag == "AC":
				counts["ac"] += 1
			else:
				counts["non_ac"] += 1
			sk = status.lower().replace(" ", "_")
			if sk in counts:
				counts[sk] += 1

		default_nr_label = (
			"Area Bawah (B1) — Non-Kamar" if s["floor"] == "B1" else "Non-Kamar (Kantor / Gudang / Staf)"
		)
		enriched.append({
			**s,
			"is_non_room": is_non_room,
			"non_room_label": (ov.get("lbl") or default_nr_label) if is_non_room else "",
			"room": rm["name"] if rm else None,
			"room_number": rm["room_number"] if rm else None,
			"is_sample_room_number": int(rm.get("is_sample_room_number") or 0) if rm else 0,
			"room_view": rm.get("room_view") if rm else "",
			"room_type": rm.get("room_type") if rm else None,
			"room_type_name": rt.get("room_type_name") if rt else "",
			"room_type_code": rt.get("room_type_code") if rt else "",
			"weekday_price": rt.get("weekday_price", 0) if rt else 0,
			"weekend_price": rt.get("weekend_price", 0) if rt else 0,
			"air_conditioning": ac_flag,
			"ac_custom": ac_custom,
			"status": status,
			"note": ov.get("nt") or (rm.get("notes") if rm else "") or "",
		})

	return {
		"property": prop,
		"can_edit": _can_edit(),
		"floors": FLOOR_ORDER,
		"slots": enriched,
		"extras": ARCHITECTURAL_EXTRAS,
		"room_types": rts,
		"counts": counts,
		"unassigned_rooms": [
			{"name": r["name"], "room_number": r["room_number"], "room_type": r["room_type"]}
			for r in rooms
			if r["name"] not in {e["room"] for e in enriched if e["room"]}
		],
	}


@frappe.whitelist(methods=["POST"])
@require_perm("Room", "write")
def floorplan_update_slot(
	slot_id: str,
	property: str | None = None,
	is_non_room: int | bool = 0,
	non_room_label: str | None = None,
	room_type: str | None = None,
	room_number: str | None = None,
	ac_custom: str | None = None,
	note: str | None = None,
	room_view: str | None = None,
	assign_room: str | None = None,
):
	"""Customize any architectural slot: assign/edit Room Type (AC/Non-AC & 2027
	price), rename official room number, add custom AC/facility note, or mark
	the slot as Non-Kamar (Kantor / Gudang / Staf)."""
	prop = _resolve_property(property)
	if not _can_edit():
		frappe.throw("Hanya Front Desk, Hotel Admin, atau Owner yang dapat mengubah pemetaan denah kamar.")
	if slot_id not in SLOT_BY_ID:
		frappe.throw(f"Slot denah tidak dikenal: {slot_id}")

	data = floorplan_hope_overview(prop)
	current = next(s for s in data["slots"] if s["slot_id"] == slot_id)
	overrides = _read_overrides(prop)
	ov = dict(overrides.get(slot_id) or {})

	target_non_room = bool(int(is_non_room)) if str(is_non_room).isdigit() else bool(is_non_room)
	room_name = assign_room or current.get("room")
	if assign_room and not frappe.db.exists("Room", {"name": assign_room, "property": prop}):
		frappe.throw("Kamar yang dipilih tidak ditemukan untuk properti ini.")

	if target_non_room:
		if room_name:
			active_res = frappe.db.exists(
				"Reservation",
				{"property": prop, "room": room_name, "status": ("in", ["Checked In", "Confirmed", "Held"])},
			)
			if active_res:
				frappe.throw(
					f"Kamar {current['room_number']} masih memiliki reservasi aktif ({active_res}). "
					"Pindahkan tamu terlebih dahulu sebelum mengubah menjadi Non-Kamar."
				)
		ov["nr"] = 1
		ov["lbl"] = (non_room_label or "Non-Kamar (Kantor / Gudang / Staf)").strip()[:80]
		ov.pop("rn", None)
	else:
		ov.pop("nr", None)
		ov.pop("lbl", None)
		if room_name and frappe.db.exists("Room", room_name):
			rm_doc = frappe.get_doc("Room", room_name)
			changed = False
			if room_type and room_type != rm_doc.room_type:
				if not frappe.db.exists("Room Type", {"name": room_type, "property": prop, "disabled": 0}):
					frappe.throw("Tipe kamar tidak valid untuk properti ini.")
				rm_doc.room_type = room_type
				changed = True
			if room_view in ("Pool", "Garden") and room_view != rm_doc.room_view:
				rm_doc.room_view = room_view
				changed = True
			if note is not None and (note or "").strip() != (rm_doc.notes or ""):
				rm_doc.notes = (note or "").strip()
				changed = True
			if changed:
				rm_doc.save(ignore_permissions=True)

			new_num = (room_number or "").strip()
			if new_num and new_num != rm_doc.room_number:
				new_name = f"{prop}-{new_num}"
				if frappe.db.exists("Room", new_name) and new_name != room_name:
					frappe.throw(f"Nomor kamar {new_num} sudah dipakai.")
				frappe.rename_doc("Room", room_name, new_name, force=True)
				frappe.db.set_value("Room", new_name, {
					"room_number": new_num,
					"is_sample_room_number": 0,
				})
				room_name = new_name
			ov["rn"] = room_name

	if ac_custom is not None:
		val = ac_custom.strip()[:60]
		if val:
			ov["ac"] = val
		else:
			ov.pop("ac", None)

	if note is not None:
		nval = note.strip()[:120]
		if nval:
			ov["nt"] = nval
		else:
			ov.pop("nt", None)

	if ov:
		overrides[slot_id] = ov
	else:
		overrides.pop(slot_id, None)

	write_kv(prop, OVERRIDES_KEY, overrides)
	clear_cache(prop)
	return {"ok": True, "slot_id": slot_id, "room": room_name, "is_non_room": target_non_room}
