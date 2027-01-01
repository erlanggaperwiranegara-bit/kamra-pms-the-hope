"""The Hope Heritage — Master Price List 2027.

Single source of truth for the brochure "Perbandingan Tarif Master Price List
(2026 vs 2027)":
- room rates (weekday Mon-Thu, weekend Fri-Sun) are written to Room Type
  (`base_price` = weekday) and a weekend Season per room type (Absolute price on
  fri,sat,sun starting 2026-01-01 so bookings work immediately in 2026 and 2027+);
- all 3 pool items are seeded as Recreation Facility records;
- all 3 venues (Ballroom, Meeting Room, Garden) are seeded as Venue records;
- photoshoot, venue packages, overtime & Loading H-1 are seeded as
  Banquet Service Item records (gst_rate=10, rates_include_tax=0);
- all 22 items (with 2026 comparison, 2027 weekday/weekend or hourly/3-hour
  package rates, change badges, notes, and terms) are served to the desk screen
  "Daftar Harga 2027".

All prices are BEFORE the flat 10% PB1, which the folio adds (tax_percent=10).
"""

from __future__ import annotations

import frappe

from kamra.authz import assert_property_access, require_perm

PRICE_LIST_YEAR = 2027
PB1_PERCENT = 10
WEEKEND_DAYS = "fri,sat,sun"
SEASON_PRIORITY = 50
SEASON_START = "2026-01-01"
SEASON_END = "2030-12-31"
WEEKEND_PREFIX = "Weekend 2027 · "

# legacy (sample) name -> new brochure tier
ROOM_TIERS = [
	{
		"legacy": "Standar Reguler", "name": "Standar Non-AC", "code": "SNA",
		"price_2026": 220000, "weekday": 200000, "weekend": 220000,
		"change": "Tetap / Rp200k Weekday",
		"adults": 2, "children": 0, "ac": "Non AC", "target_rooms": 58,
		"amenities": "Kamar standar, fan, air mineral, gratis kolam renang (maks. 2 orang).",
	},
	{
		"legacy": "Luxury Reguler", "name": "Superior Non-AC", "code": "SPN",
		"display_name": "Superior Non-AC (Dulu: Luxury Reguler)",
		"price_2026": 330000, "weekday": 300000, "weekend": 330000,
		"change": "Tetap / Rp300k Weekday",
		"adults": 3, "children": 0, "ac": "Non AC", "target_rooms": 4, "view": "Alam",
		"amenities": "Kamar luas, teras view alam, gratis kolam renang (maks. 3 orang).",
	},
	{
		"legacy": "Luxury Exclusive", "name": "Deluxe AC", "code": "DLX",
		"display_name": "Deluxe AC (8 Unit Kamar Besar)",
		"price_2026": 440000, "weekday": 420000, "weekend": 460000,
		"change": "+4,5% (Weekend)",
		"adults": 2, "children": 0, "ac": "AC", "target_rooms": 8,
		"amenities": "AC, TV, air panas, amenities, gratis kolam renang (maks. 2 orang).",
	},
	{
		"legacy": "Standar Exclusive", "name": "Family Suite AC", "code": "FST",
		"display_name": "Family Suite AC (Kamar Besar)",
		"price_2026": 660000, "weekday": 630000, "weekend": 700000,
		"change": "+6,1% (Weekend)",
		"adults": 4, "children": 0, "ac": "AC", "target_rooms": 8, "view": "Alam",
		"amenities": "AC, TV, air panas, teras view alam, gratis kolam renang (maks. 4 orang).",
	},
]

TERMS_2027 = [
	"Kamar: Weekday (Senin-Kamis), Weekend (Jumat-Minggu & Hari Libur Nasional). Check-in 14.00, Check-out 12.00 WIB. Harga belum termasuk PB1 10%.",
	"Kolam Renang: Jam operasional 07.00-17.00 WIB. Gratis untuk tamu menginap (sesuai kuota kamar). Sewa pelampung maks. 2 jam per sesi.",
	"Photoshoot: Paket 3 Jam berlaku hemat. Jam ke-4 dst dikenakan Overtime (Rp50.000 - Rp100.000/jam).",
	"Venue: DP minimal 30% pengunci tanggal. Security Deposit Wedding/Event Rp1.000.000 (dikembalikan H+1). Overtime Venue: Ballroom Rp650.000/jam, Meeting Room Rp355.000/jam. Aturan Loading H-1 (Rp500.000) berlaku khusus akses malam (18.00-22.00) dan bersifat subject to availability.",
	"Kontak Reservasi: Front Office / Marketing +62 812-3456-7890 | Linggo Asri, Kajen, Kabupaten Pekalongan | www.thehopeheritage.com",
]


def _item(
	no: int,
	group: str,
	name: str,
	weekday: int,
	weekend: int | None = None,
	unit: str = "",
	note: str = "",
	*,
	price_2026: int | None = None,
	package_3h: int | None = None,
	change: str = "",
	room_type_name: str | None = None,
) -> dict:
	return {
		"no": no,
		"group": group,
		"name": name,
		"room_type_name": room_type_name or name,
		"price_2026": price_2026,
		"weekday": weekday,
		"weekend": weekday if weekend is None else weekend,
		"package_3h": package_3h,
		"change": change,
		"unit": unit,
		"note": note,
	}


def _catalog() -> list[dict]:
	items: list[dict] = []
	for idx, t in enumerate(ROOM_TIERS, start=1):
		items.append(
			_item(
				idx,
				"Rooms (Kamar)",
				t.get("display_name", t["name"]),
				t["weekday"],
				t["weekend"],
				"Malam",
				t["amenities"],
				price_2026=t["price_2026"],
				change=t["change"],
				room_type_name=t["name"],
			)
		)
	items += [
		_item(
			5, "Kolam Renang", "Tiket Masuk Kolam Renang", 20000, 25000, "Orang",
			"Jam operasional 07.00-17.00 WIB. Gratis untuk tamu menginap (maksimal sesuai kuota kamar).",
			price_2026=20000, change="+25,0% (Weekend)",
		),
		_item(
			6, "Kolam Renang", "Sewa Pelampung Anak", 15000, None, "Unit / 2 Jam",
			"Maksimal 2 jam per sesi pemakaian, berlaku untuk umum.",
			price_2026=15000, change="Tetap (Maks. 2 Jam)",
		),
		_item(
			7, "Kolam Renang", "Sewa Pelampung Besar (Floaties)", 25000, 30000, "Unit / 2 Jam",
			"Maksimal 2 jam per sesi pemakaian, berlaku untuk umum.",
			price_2026=25000, change="+20,0% (Weekend)",
		),
		_item(
			8, "Layanan Photoshoot", "Foto Konten / Produk - Reguler", 60000, None, "Jam / Paket",
			"Maks. 3 orang, non-lighting. Overtime jam ke-4+: Rp50.000/jam.",
			price_2026=50000, package_3h=150000, change="Paket Tetap",
		),
		_item(
			9, "Layanan Photoshoot", "Foto Produk / Katalog - Komersial", 120000, None, "Jam / Paket",
			"Maks. 5 orang, include lighting. Overtime: Rp100.000/jam.",
			price_2026=100000, package_3h=325000, change="+8,3% Paket",
		),
		_item(
			10, "Layanan Photoshoot", "Foto Prewedding (Outdoor & Area Publik)", 120000, None, "Jam / Paket",
			"Maks. 5 orang, akses area publik & taman. Overtime: Rp100.000/jam.",
			price_2026=100000, package_3h=325000, change="+8,3% Paket",
		),
		_item(
			11, "Layanan Photoshoot", "Foto Wisuda / Keluarga", 60000, None, "Jam / Paket",
			"Maks. 6 orang. Overtime jam ke-4+: Rp50.000/jam.",
			price_2026=50000, package_3h=150000, change="Paket Tetap",
		),
		_item(
			12, "Layanan Photoshoot", "Foto Yearbook (Sekolah / Kelas)", 75000, None, "Jam / Paket",
			"Per rombongan kelas. Wajib min. order cafe Rp25.000-Rp30.000/siswa.",
			price_2026=50000, package_3h=175000, change="+16,7% Paket",
		),
		_item(
			13, "Penyewaan Venue", "Ballroom - Per Jam (Corporate & Meeting)", 725000, None, "Jam",
			"Minimal sewa 2 jam. Termasuk sound system & AC standar.",
			price_2026=625000, change="+16,0%",
		),
		_item(
			14, "Penyewaan Venue", "Ballroom - Half-Day (Pagi / Siang)", 2700000, None, "Paket 4 Jam",
			"Durasi 4 jam (08.00-12.00 / 13.00-17.00). Jeda reset 1 jam.",
			price_2026=None, change="Paket Baru",
		),
		_item(
			15, "Penyewaan Venue", "Ballroom - Evening / Gala Dinner", 2900000, None, "Paket 4 Jam",
			"Durasi 4 jam (18.00-22.00). Termasuk AC & pencahayaan malam.",
			price_2026=None, change="Paket Baru",
		),
		_item(
			16, "Penyewaan Venue", "Ballroom - Full-Day (Corporate)", 5000000, None, "Paket 8 Jam",
			"Durasi 8 jam (08.00-16.00 / 09.00-17.00).",
			price_2026=None, change="Paket Baru",
		),
		_item(
			17, "Penyewaan Venue", "Ballroom - Wedding (Hari H)", 8500000, None, "Hari",
			"Durasi maks. 10 jam acara. 1 Hari khusus untuk 1 acara Wedding besar.",
			price_2026=7000000, change="+21,4%",
		),
		_item(
			18, "Penyewaan Venue", "Meeting Room - Half-Day (Corporate)", 1350000, None, "Paket 4 Jam",
			"Durasi 4 jam. Kapasitas kecil, sound, TV/proyektor.",
			price_2026=None, change="Paket Baru",
		),
		_item(
			19, "Penyewaan Venue", "Meeting Room - Full-Day (Corporate)", 2450000, None, "Paket 8 Jam",
			"Durasi 8 jam. Kapasitas kecil, sound, TV/proyektor.",
			price_2026=None, change="Paket Baru",
		),
		_item(
			20, "Penyewaan Venue", "Garden - Komunitas (Senam, Pilates, dll.)", 55000, None, "Orang",
			"Minimum 10 orang (Rp550.000/sesi), maks. 3 jam.",
			price_2026=50000, change="+10,0%",
		),
		_item(
			21, "Penyewaan Venue", "Garden - Wedding & Private Party", 9500000, None, "Hari",
			"Durasi maks. 10 jam acara. 1 Hari khusus untuk 1 acara besar.",
			price_2026=8000000, change="+18,8%",
		),
		_item(
			22, "Penyewaan Venue", "Add-on Loading H-1 (Ballroom / Garden)", 500000, None, "Paket (H-1)",
			"Akses malam H-1 (18.00-22.00). Subject to availability.",
			price_2026=0, change="Aturan Baru",
		),
	]
	return items


PRICE_LIST_2027 = _catalog()

POOL_FACILITIES = [
	{
		"legacy": "Kolam Renang",
		"facility_name": "Tiket Masuk Kolam Renang",
		"category": "Pool",
		"capacity": 50,
		"access": "Both",
		"price": 20000,
		"status": "Open",
		"opens": "07:00:00",
		"closes": "17:00:00",
		"slot_minutes": 0,
	},
	{
		"facility_name": "Sewa Pelampung Anak",
		"category": "Pool",
		"capacity": 20,
		"access": "Paid",
		"price": 15000,
		"status": "Open",
		"opens": "07:00:00",
		"closes": "17:00:00",
		"slot_minutes": 120,
	},
	{
		"facility_name": "Sewa Pelampung Besar (Floaties)",
		"category": "Pool",
		"capacity": 15,
		"access": "Paid",
		"price": 25000,
		"status": "Open",
		"opens": "07:00:00",
		"closes": "17:00:00",
		"slot_minutes": 120,
	},
]

VENUES = [
	{
		"venue_name": "Ballroom", "venue_code": "BALLROOM", "venue_type": "Banquet Hall",
		"base_price": 5000000, "hourly_rate": 725000, "min_hours": 2,
		"layout_note": "Per Jam 725rb (min 2 jam) · Half-Day 2,7jt · Evening 2,9jt · Full-Day 5jt · Wedding 8,5jt · Overtime 650rb/jam",
	},
	{
		"venue_name": "Meeting Room", "venue_code": "MEETING", "venue_type": "Board Room",
		"base_price": 2450000, "hourly_rate": 355000, "min_hours": 4,
		"layout_note": "Half-Day 1,35jt (4 jam) · Full-Day 2,45jt (8 jam) · Kapasitas kecil, sound, TV/proyektor · Overtime 355rb/jam",
	},
	{
		"venue_name": "Garden", "venue_code": "GARDEN", "venue_type": "Lawn",
		"base_price": 9500000, "hourly_rate": 0, "min_hours": 3,
		"layout_note": "Komunitas 55rb/orang (min 10 org = 550rb/sesi, maks 3 jam) · Wedding & Private Party 9,5jt/hari (maks 10 jam)",
	},
]

BANQUET_SERVICE_ITEMS = [
	# Photoshoot (Jam & Paket 3 Jam)
	{"item_name": "Photoshoot Reguler (Per Jam)", "category": "Entertainment", "uom": "Per Hour",
	 "rate": 60000, "description": "Foto Konten/Produk Reguler. Maks. 3 orang, non-lighting. Overtime jam ke-4+: Rp50.000/jam."},
	{"item_name": "Photoshoot Reguler (Paket 3 Jam)", "category": "Entertainment", "uom": "Per Event",
	 "rate": 150000, "description": "Foto Konten/Produk Reguler Paket 3 Jam. Maks. 3 orang, non-lighting. Overtime jam ke-4+: Rp50.000/jam."},
	{"item_name": "Photoshoot Komersial (Per Jam)", "category": "Entertainment", "uom": "Per Hour",
	 "rate": 120000, "description": "Foto Produk/Katalog Komersial. Maks. 5 orang, include lighting. Overtime: Rp100.000/jam."},
	{"item_name": "Photoshoot Komersial (Paket 3 Jam)", "category": "Entertainment", "uom": "Per Event",
	 "rate": 325000, "description": "Foto Produk/Katalog Komersial Paket 3 Jam. Maks. 5 orang, include lighting. Overtime: Rp100.000/jam."},
	{"item_name": "Photoshoot Prewedding (Per Jam)", "category": "Entertainment", "uom": "Per Hour",
	 "rate": 120000, "description": "Foto Prewedding Outdoor & Area Publik. Maks. 5 orang, akses area publik & taman. Overtime: Rp100.000/jam."},
	{"item_name": "Photoshoot Prewedding (Paket 3 Jam)", "category": "Entertainment", "uom": "Per Event",
	 "rate": 325000, "description": "Foto Prewedding Paket 3 Jam. Maks. 5 orang, akses area publik & taman. Overtime: Rp100.000/jam."},
	{"item_name": "Photoshoot Wisuda / Keluarga (Per Jam)", "category": "Entertainment", "uom": "Per Hour",
	 "rate": 60000, "description": "Foto Wisuda / Keluarga. Maks. 6 orang. Overtime jam ke-4+: Rp50.000/jam."},
	{"item_name": "Photoshoot Wisuda / Keluarga (Paket 3 Jam)", "category": "Entertainment", "uom": "Per Event",
	 "rate": 150000, "description": "Foto Wisuda / Keluarga Paket 3 Jam. Maks. 6 orang. Overtime jam ke-4+: Rp50.000/jam."},
	{"item_name": "Photoshoot Yearbook Sekolah (Per Jam)", "category": "Entertainment", "uom": "Per Hour",
	 "rate": 75000, "description": "Per rombongan kelas. Wajib min. order cafe Rp25.000-Rp30.000/siswa."},
	{"item_name": "Photoshoot Yearbook Sekolah (Paket 3 Jam)", "category": "Entertainment", "uom": "Per Event",
	 "rate": 175000, "description": "Paket 3 Jam per rombongan kelas. Wajib min. order cafe Rp25.000-Rp30.000/siswa."},
	# Venue Packages & Add-ons
	{"item_name": "Ballroom - Half-Day (Pagi / Siang)", "category": "Other", "uom": "Per Event",
	 "rate": 2700000, "description": "Paket 4 jam (08.00-12.00 / 13.00-17.00). Jeda reset 1 jam."},
	{"item_name": "Ballroom - Evening / Gala Dinner", "category": "Other", "uom": "Per Event",
	 "rate": 2900000, "description": "Paket 4 jam (18.00-22.00). Termasuk AC & pencahayaan malam."},
	{"item_name": "Ballroom - Full-Day (Corporate)", "category": "Other", "uom": "Per Event",
	 "rate": 5000000, "description": "Paket 8 jam (08.00-16.00 / 09.00-17.00)."},
	{"item_name": "Ballroom - Wedding (Hari H)", "category": "Other", "uom": "Per Day",
	 "rate": 8500000, "description": "Durasi maks. 10 jam acara. 1 Hari khusus untuk 1 acara Wedding besar."},
	{"item_name": "Meeting Room - Half-Day (Corporate)", "category": "Other", "uom": "Per Event",
	 "rate": 1350000, "description": "Paket 4 jam. Kapasitas kecil, sound, TV/proyektor."},
	{"item_name": "Meeting Room - Full-Day (Corporate)", "category": "Other", "uom": "Per Event",
	 "rate": 2450000, "description": "Paket 8 jam. Kapasitas kecil, sound, TV/proyektor."},
	{"item_name": "Garden - Komunitas (Senam, Pilates, dll.)", "category": "Other", "uom": "Per Pax",
	 "rate": 55000, "description": "Minimum 10 orang (Rp550.000/sesi), maks. 3 jam."},
	{"item_name": "Garden - Wedding & Private Party", "category": "Other", "uom": "Per Day",
	 "rate": 9500000, "description": "Durasi maks. 10 jam acara. 1 Hari khusus untuk 1 acara besar."},
	{"item_name": "Add-on Loading H-1 (Ballroom / Garden)", "category": "Furniture & Setup", "uom": "Per Event",
	 "rate": 500000, "description": "Akses malam H-1 (18.00-22.00). Subject to availability."},
	{"item_name": "Overtime Ballroom", "category": "Other", "uom": "Per Hour",
	 "rate": 650000, "description": "Biaya overtime Ballroom per jam."},
	{"item_name": "Overtime Meeting Room", "category": "Other", "uom": "Per Hour",
	 "rate": 355000, "description": "Biaya overtime Meeting Room per jam."},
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
		"description": f"{tier['name']} - {tier['amenities']}", "disabled": 0,
	}
	if tier.get("view"):
		fields["room_view"] = tier["view"]
	name = (
		frappe.db.get_value("Room Type", {"property": prop, "room_type_name": tier["name"]}, "name")
		or frappe.db.get_value("Room Type", {"property": prop, "room_type_name": tier["legacy"]}, "name")
	)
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


def _ensure_pool(prop: str) -> int:
	count = 0
	for spec in POOL_FACILITIES:
		vals = {k: v for k, v in spec.items() if k != "legacy"}
		existing = frappe.db.get_value(
			"Recreation Facility",
			{"property": prop, "facility_name": spec["facility_name"]},
			"name",
		)
		if not existing and spec.get("legacy"):
			existing = frappe.db.get_value(
				"Recreation Facility",
				{"property": prop, "facility_name": spec["legacy"]},
				"name",
			)
		if existing:
			doc = frappe.get_doc("Recreation Facility", existing)
			doc.update(vals)
			doc.save(ignore_permissions=True)
		else:
			frappe.get_doc({"doctype": "Recreation Facility", "property": prop, **vals}).insert(ignore_permissions=True)
		count += 1
	return count


def _ensure_venues(prop: str) -> int:
	for v in VENUES:
		vals = {**v, "property": prop, "gst_rate": PB1_PERCENT, "rates_include_tax": 0}
		existing = frappe.db.get_value("Venue", {"property": prop, "venue_name": v["venue_name"]}, "name")
		if existing:
			doc = frappe.get_doc("Venue", existing)
			doc.update(vals)
			doc.save(ignore_permissions=True)
		else:
			frappe.get_doc({"doctype": "Venue", **vals}).insert(ignore_permissions=True)
	return len(VENUES)


def _ensure_banquet_services(prop: str) -> int:
	if not frappe.db.exists("DocType", "Banquet Service Item"):
		return 0
	for spec in BANQUET_SERVICE_ITEMS:
		vals = {
			**spec,
			"property": prop,
			"gst_rate": PB1_PERCENT,
			"rates_include_tax": 0,
			"chargeable": 1,
			"disabled": 0,
		}
		existing = frappe.db.get_value(
			"Banquet Service Item",
			{"property": prop, "item_name": spec["item_name"]},
			"name",
		)
		if existing:
			doc = frappe.get_doc("Banquet Service Item", existing)
			doc.update(vals)
			doc.save(ignore_permissions=True)
		else:
			frappe.get_doc({"doctype": "Banquet Service Item", **vals}).insert(ignore_permissions=True)
	return len(BANQUET_SERVICE_ITEMS)


def _property_profile(prop: str):
	doc = frappe.get_doc("Property", prop)
	for k, v in {
		"address_line": "Linggo Asri, Kajen",
		"city": "Kabupaten Pekalongan",
		"state": "Jawa Tengah",
		"phone": "+62 812-3456-7890",
		"website": "www.thehopeheritage.com",
		"rates_include_tax": 0,
		"invoice_footer": (
			"Harga belum termasuk PB1 10%. Check-in 14.00 / Check-out 12.00 WIB. "
			"Front Office / Marketing: +62 812-3456-7890 | www.thehopeheritage.com"
		),
	}.items():
		if doc.meta.has_field(k):
			doc.set(k, v)
	doc.save(ignore_permissions=True)


@frappe.whitelist(methods=["POST"])
@require_perm("Property", "configure")
def fo_apply_price_list_2027(property: str | None = None):
	"""Idempotently load the Master Price List 2027 (rooms, weekend seasons,
	pool facilities, venues, banquet/photoshoot service items, property profile)."""
	prop = _resolve_property(property)
	rt_by_code = {t["code"]: _ensure_room_type(prop, t) for t in ROOM_TIERS}
	for t in ROOM_TIERS:
		_ensure_weekend_season(prop, rt_by_code[t["code"]], t)
	moved = _rebalance_rooms(prop, rt_by_code)
	pool_count = _ensure_pool(prop)
	venue_count = _ensure_venues(prop)
	service_count = _ensure_banquet_services(prop)
	_property_profile(prop)
	from kamra.settings import clear_cache
	clear_cache(prop)
	return {
		"ok": True,
		"property": prop,
		"room_types": rt_by_code,
		"rooms_moved": moved,
		"pool_facilities": pool_count,
		"venues": venue_count,
		"service_items": service_count,
		"items": len(PRICE_LIST_2027),
	}


@frappe.whitelist()
@require_perm("Folio", "view_folio")
def hope_price_list_overview(property: str | None = None):
	"""Read-only Daftar Harga 2027 for the desk screen."""
	prop = _resolve_property(property)
	counts = {}
	for t in ROOM_TIERS:
		rt = frappe.db.get_value("Room Type", {"property": prop, "room_type_name": t["name"]}, "name")
		counts[t["name"]] = frappe.db.count("Room", {"property": prop, "room_type": rt}) if rt else 0
	return {
		"year": PRICE_LIST_YEAR,
		"pb1_percent": PB1_PERCENT,
		"hotel": {
			"name": "The Hope Heritage",
			"address": "Linggo Asri, Kajen, Kabupaten Pekalongan",
			"phone": "+62 812-3456-7890",
			"website": "www.thehopeheritage.com",
		},
		"items": PRICE_LIST_2027,
		"terms": TERMS_2027,
		"room_counts": counts,
	}
