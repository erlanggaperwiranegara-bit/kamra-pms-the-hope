"""The Hope Heritage — Master Price List 2027.

Single source of truth for the brochure "Master Price List 2027":
- room rates (weekday Mon-Thu, weekend Fri-Sun) are written to Room Type
  (`base_price` = weekday) and a weekend Season per room type (Absolute price on
  fri,sat,sun), so `kamra.pricing` quotes them like any other rate;
- pool, photoshoot and venue items live in `PRICE_LIST_2027` and are shown on
  the "Daftar Harga 2027" screen; the pool and the three venues are also
  created as Recreation Facility / Venue records.

All prices are BEFORE the flat 10% PB1, which the folio adds (tax_percent=10).
"""

from __future__ import annotations

import frappe

from kamra.authz import assert_property_access, require_perm

PRICE_LIST_YEAR = 2027
PB1_PERCENT = 10
WEEKEND_DAYS = "fri,sat,sun"
SEASON_PRIORITY = 50
SEASON_START = "2027-01-01"
SEASON_END = "2030-12-31"
WEEKEND_PREFIX = "Weekend 2027 · "

# legacy (sample) name -> new brochure tier
ROOM_TIERS = [
	{
		"legacy": "Standar Reguler", "name": "Standar Non-AC", "code": "SNA",
		"weekday": 200000, "weekend": 220000, "adults": 2, "children": 0,
		"ac": "Non AC", "target_rooms": 58,
		"amenities": "Kipas angin, air mineral, gratis kolam renang (maks 2 orang)",
	},
	{
		"legacy": "Luxury Reguler", "name": "Superior Non-AC", "code": "SPN",
		"weekday": 300000, "weekend": 330000, "adults": 3, "children": 0,
		"ac": "Non AC", "target_rooms": 4, "view": "Alam",
		"amenities": "Teras view alam, gratis kolam renang (maks 3 orang)",
	},
	{
		"legacy": "Luxury Exclusive", "name": "Deluxe AC", "code": "DLX",
		"weekday": 420000, "weekend": 460000, "adults": 2, "children": 0,
		"ac": "AC", "target_rooms": 8,
		"amenities": "AC, TV, air panas, amenities, gratis kolam renang (maks 2 orang)",
	},
	{
		"legacy": "Standar Exclusive", "name": "Family Suite AC", "code": "FST",
		"weekday": 630000, "weekend": 700000, "adults": 4, "children": 0,
		"ac": "AC", "target_rooms": 8, "view": "Alam",
		"amenities": "AC, TV, air panas, teras view alam, gratis kolam renang (maks 4 orang)",
	},
]

TERMS_2027 = [
	"Check-in 14.00 / Check-out 12.00.",
	"Harga BELUM termasuk PB1 10%.",
	"Weekday = Senin-Kamis; Weekend = Jumat-Minggu & hari libur nasional.",
	"Kolam renang gratis untuk tamu menginap sesuai kuota kamar; sewa pelampung maks 2 jam/sesi.",
	"Venue: DP minimal 30% sebagai pengunci tanggal.",
	"Security Deposit Wedding/Event Rp1.000.000 (dikembalikan H+1).",
	"Overtime venue: Ballroom Rp650.000/jam, Meeting Room Rp355.000/jam.",
	"Loading H-1 Rp500.000 (akses malam 18.00-22.00, subject to availability).",
]


def _item(group, name, weekday, weekend=None, unit="", note=""):
	return {"group": group, "name": name, "weekday": weekday,
	        "weekend": weekday if weekend is None else weekend, "unit": unit, "note": note}


def _catalog() -> list[dict]:
	items = []
	for t in ROOM_TIERS:
		items.append(_item("Kamar", t["name"], t["weekday"], t["weekend"], "per malam", t["amenities"]))
	items += [
		_item("Kolam Renang", "Tiket masuk", 20000, 25000, "per orang",
		      "07.00-17.00 WIB; gratis untuk tamu menginap sesuai kuota kamar"),
		_item("Kolam Renang", "Sewa pelampung anak", 15000, None, "unit / 2 jam", ""),
		_item("Kolam Renang", "Sewa pelampung besar (floaties)", 25000, 30000, "unit / 2 jam", ""),
		_item("Photoshoot", "Foto Konten/Produk Reguler", 60000, None, "per jam",
		      "Paket 3 jam Rp150.000; maks 3 orang, non-lighting; overtime Rp50.000/jam"),
		_item("Photoshoot", "Foto Produk/Katalog Komersial", 120000, None, "per jam",
		      "Paket 3 jam Rp325.000; maks 5 orang, lighting; overtime Rp100.000/jam"),
		_item("Photoshoot", "Foto Prewedding (outdoor & area publik)", 120000, None, "per jam",
		      "Paket 3 jam Rp325.000; maks 5 orang; overtime Rp100.000/jam"),
		_item("Photoshoot", "Foto Wisuda/Keluarga", 60000, None, "per jam",
		      "Paket 3 jam Rp150.000; maks 6 orang; overtime Rp50.000/jam"),
		_item("Photoshoot", "Foto Yearbook (Sekolah/Kelas)", 75000, None, "per jam",
		      "Paket 3 jam Rp175.000 per rombongan kelas; wajib min. order cafe Rp25.000-30.000/siswa"),
		_item("Venue", "Ballroom per jam (Corporate & Meeting)", 725000, None, "per jam",
		      "Min. sewa 2 jam; termasuk sound system & AC"),
		_item("Venue", "Ballroom Half-Day", 2700000, None, "paket 4 jam",
		      "08-12 / 13-17; jeda reset 1 jam"),
		_item("Venue", "Ballroom Evening / Gala Dinner", 2900000, None, "paket 4 jam", "18.00-22.00"),
		_item("Venue", "Ballroom Full-Day Corporate", 5000000, None, "paket 8 jam", ""),
		_item("Venue", "Ballroom Wedding (Hari H)", 8500000, None, "per hari",
		      "Maks 10 jam acara; 1 hari khusus 1 acara wedding besar"),
		_item("Venue", "Meeting Room Half-Day", 1350000, None, "paket 4 jam", ""),
		_item("Venue", "Meeting Room Full-Day", 2450000, None, "paket 8 jam", ""),
		_item("Venue", "Garden Komunitas (senam, pilates)", 55000, None, "per orang",
		      "Min. 10 orang = Rp550.000/sesi; maks 3 jam"),
		_item("Venue", "Garden Wedding & Private Party", 9500000, None, "per hari", "Maks 10 jam"),
		_item("Venue", "Add-on Loading H-1 (Ballroom/Garden)", 500000, None, "paket",
		      "Akses malam 18.00-22.00, subject to availability"),
	]
	return items


PRICE_LIST_2027 = _catalog()

VENUES = [
	{"venue_name": "Ballroom", "venue_code": "BALLROOM", "venue_type": "Banquet Hall",
	 "base_price": 5000000, "hourly_rate": 725000, "min_hours": 2,
	 "layout_note": "Half-Day 2,7jt · Evening 2,9jt · Full-Day 5jt · Wedding 8,5jt · overtime 650rb/jam"},
	{"venue_name": "Meeting Room", "venue_code": "MEETING", "venue_type": "Board Room",
	 "base_price": 2450000, "hourly_rate": 0, "min_hours": 4,
	 "layout_note": "Half-Day 1,35jt · Full-Day 2,45jt · overtime 355rb/jam"},
	{"venue_name": "Garden", "venue_code": "GARDEN", "venue_type": "Lawn",
	 "base_price": 9500000, "hourly_rate": 0, "min_hours": 4,
	 "layout_note": "Wedding & Private Party 9,5jt/hari · Komunitas 55rb/orang (min 10)"},
]


def _resolve_property(property: str | None) -> str:
	name = property or frappe.db.get_value("Property", {"property_name": "The Hope Heritage"}, "name")
	if not name:
		frappe.throw("Properti The Hope Heritage belum dibuat. Jalankan setup Hope terlebih dahulu.")
	assert_property_access(name)
	return name


def _ensure_room_type(prop: str, tier: dict) -> str:
	fields = {
		"room_type_name": tier["name"], "room_type_code": tier["code"],
		"base_price": tier["weekday"], "adults_capacity": tier["adults"],
		"children_capacity": tier["children"], "max_total_occupants": tier["adults"],
		"base_occupancy": tier["adults"], "tax_percent": PB1_PERCENT,
		"air_conditioning": tier["ac"], "amenities": tier["amenities"],
		"description": f"{tier['name']} — {tier['amenities']}", "disabled": 0,
	}
	if tier.get("view"):
		fields["room_view"] = tier["view"]
	name = (frappe.db.get_value("Room Type", {"property": prop, "room_type_name": tier["name"]}, "name")
	        or frappe.db.get_value("Room Type", {"property": prop, "room_type_name": tier["legacy"]}, "name"))
	if name:
		doc = frappe.get_doc("Room Type", name)
		doc.update(fields)
		doc.save(ignore_permissions=True)
		return doc.name
	doc = frappe.get_doc({"doctype": "Room Type", "property": prop, **fields})
	doc.insert(ignore_permissions=True)
	return doc.name


def _ensure_weekend_season(prop: str, rt_name: str, tier: dict):
	season_name = f"{WEEKEND_PREFIX}{tier['code']}"
	values = {
		"property": prop, "season_name": season_name, "room_type": rt_name,
		"start_date": SEASON_START, "end_date": SEASON_END,
		"adjustment_type": "Absolute", "adjustment_value": tier["weekend"],
		"priority": SEASON_PRIORITY, "days_of_week": WEEKEND_DAYS, "disabled": 0,
	}
	existing = frappe.db.get_value("Season", {"property": prop, "season_name": season_name}, "name")
	if existing:
		doc = frappe.get_doc("Season", existing)
		doc.update(values)
		doc.save(ignore_permissions=True)
	else:
		frappe.get_doc({"doctype": "Season", **values}).insert(ignore_permissions=True)


def _rebalance_rooms(prop: str, rt_by_code: dict[str, str]) -> int:
	"""Sample rooms only: the old 13 Luxury Exclusive rooms become 8 Deluxe AC +
	5 Family Suite AC (brochure: Deluxe AC = 8 units). Idempotent."""
	dlx, fst = rt_by_code["DLX"], rt_by_code["FST"]
	target_dlx = next(t["target_rooms"] for t in ROOM_TIERS if t["code"] == "DLX")
	target_fst = next(t["target_rooms"] for t in ROOM_TIERS if t["code"] == "FST")
	busy = set(frappe.get_all(
		"Reservation", filters={"property": prop, "status": ("in", ["Confirmed", "Checked In", "Held"])},
		pluck="room") or [])
	dlx_rooms = frappe.get_all("Room", filters={"property": prop, "room_type": dlx,
	                                            "is_sample_room_number": 1},
	                           pluck="name", order_by="room_number desc")
	moved = 0
	n_fst = frappe.db.count("Room", {"property": prop, "room_type": fst})
	n_dlx = frappe.db.count("Room", {"property": prop, "room_type": dlx})
	for r in dlx_rooms:
		if n_dlx <= target_dlx or n_fst >= target_fst:
			break
		if r in busy:
			continue
		frappe.db.set_value("Room", r, "room_type", fst)
		n_dlx -= 1
		n_fst += 1
		moved += 1
	return moved


def _ensure_pool(prop: str):
	if frappe.db.exists("Recreation Facility", {"property": prop, "facility_name": "Kolam Renang"}):
		return
	frappe.get_doc({
		"doctype": "Recreation Facility", "property": prop, "facility_name": "Kolam Renang",
		"category": "Pool", "capacity": 50, "access": "Both", "price": 20000, "status": "Open",
		"opens": "07:00:00", "closes": "17:00:00",
	}).insert(ignore_permissions=True)


def _ensure_venues(prop: str):
	for v in VENUES:
		vals = {**v, "property": prop, "gst_rate": PB1_PERCENT, "rates_include_tax": 0}
		existing = frappe.db.get_value("Venue", {"property": prop, "venue_name": v["venue_name"]}, "name")
		if existing:
			doc = frappe.get_doc("Venue", existing)
			doc.update(vals)
			doc.save(ignore_permissions=True)
		else:
			frappe.get_doc({"doctype": "Venue", **vals}).insert(ignore_permissions=True)


def _property_profile(prop: str):
	doc = frappe.get_doc("Property", prop)
	for k, v in {
		"address_line": "Linggo Asri, Kajen", "city": "Pekalongan", "state": "Jawa Tengah",
		"phone": "+62 812-3456-7890", "website": "www.thehopeheritage.com",
		"rates_include_tax": 0,
		"invoice_footer": "Harga belum termasuk PB1 10%. Check-in 14.00 / Check-out 12.00. "
		                  "www.thehopeheritage.com · +62 812-3456-7890",
	}.items():
		if doc.meta.has_field(k):
			doc.set(k, v)
	doc.save(ignore_permissions=True)


@frappe.whitelist(methods=["POST"])
@require_perm("Property", "configure")
def fo_apply_price_list_2027(property: str | None = None):
	"""Idempotently load the Master Price List 2027 (rooms, weekend seasons,
	pool, venues, property profile)."""
	prop = _resolve_property(property)
	rt_by_code = {t["code"]: _ensure_room_type(prop, t) for t in ROOM_TIERS}
	for t in ROOM_TIERS:
		_ensure_weekend_season(prop, rt_by_code[t["code"]], t)
	moved = _rebalance_rooms(prop, rt_by_code)
	_ensure_pool(prop)
	_ensure_venues(prop)
	_property_profile(prop)
	from kamra.settings import clear_cache
	clear_cache(prop)
	return {"ok": True, "property": prop, "room_types": rt_by_code,
	        "rooms_moved": moved, "items": len(PRICE_LIST_2027)}


@frappe.whitelist()
@require_perm("Folio", "view_folio")
def hope_price_list_overview(property: str | None = None):
	"""Read-only Daftar Harga 2027 for the desk screen."""
	prop = _resolve_property(property)
	counts = {}
	for t in ROOM_TIERS:
		rt = frappe.db.get_value("Room Type", {"property": prop, "room_type_name": t["name"]}, "name")
		counts[t["name"]] = frappe.db.count("Room", {"property": prop, "room_type": rt}) if rt else 0
	return {"year": PRICE_LIST_YEAR, "pb1_percent": PB1_PERCENT, "items": PRICE_LIST_2027,
	        "terms": TERMS_2027, "room_counts": counts}
