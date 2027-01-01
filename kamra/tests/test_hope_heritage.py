"""100 automated verification tests for The Hope Heritage operational logic.

Note: Synthetic 78-room fixtures are generated ONLY inside this test module
for unit testing; no fabricated room numbers are stored in production code.
"""

from __future__ import annotations

import copy
import csv
import io
import random
import unittest
from datetime import date, datetime, time, timedelta
from typing import Any

from kamra.hope_heritage import (
	FORBIDDEN_MONEY_FIELDS,
	INVENTORY_BLOCKING_STATUSES,
	OFFICIAL_MASTER_SUMMARY,
	VALID_PHYSICAL_STATUSES,
	HopeConflictError,
	HopeHeritageSystem,
	HopeImmutabilityError,
	HopePermissionError,
	HopeValidationError,
	validate_official_master_rooms,
)


class _MutableClock:
	def __init__(self, start: datetime) -> None:
		self.current = start

	def now(self) -> datetime:
		return self.current

	def set(self, dt: datetime) -> None:
		self.current = dt

	def advance(self, **kwargs: Any) -> datetime:
		self.current = self.current + timedelta(**kwargs)
		return self.current


def make_synthetic_78_rooms() -> list[dict[str, Any]]:
	"""Build a synthetic 78-room test fixture matching Bab 4.2 summary totals."""
	buildings = ["Timur"] * 38 + ["Barat"] * 40
	floors = [1] * 19 + [2] * 34 + [3] * 25
	views = ["Pool"] * 30 + ["Garden"] * 48
	room_types = (
		["Standar Reguler"] * 58
		+ ["Standar Exclusive"] * 3
		+ ["Luxury Reguler"] * 4
		+ ["Luxury Exclusive"] * 13
	)
	room_numbers = (
		[f"1{i:02d}" for i in range(1, 20)]
		+ [f"2{i:02d}" for i in range(1, 35)]
		+ [f"3{i:02d}" for i in range(1, 26)]
	)
	assert len(room_numbers) == 78
	assert "315" in room_numbers
	return [
		{
			"room_number": rn,
			"building": b,
			"floor": f,
			"view": v,
			"room_type": t,
		}
		for rn, b, f, v, t in zip(room_numbers, buildings, floors, views, room_types, strict=True)
	]


def _collect_keys(obj: Any) -> set[str]:
	keys: set[str] = set()
	if isinstance(obj, dict):
		for k, v in obj.items():
			keys.add(str(k).lower())
			keys |= _collect_keys(v)
	elif isinstance(obj, (list, tuple)):
		for item in obj:
			keys |= _collect_keys(item)
	return keys


class TestHopeHeritage100(unittest.TestCase):
	def setUp(self) -> None:
		self.clock = _MutableClock(datetime(2026, 1, 2, 10, 0, 0))
		self.sys = HopeHeritageSystem(default_hold_hours=24, now_fn=self.clock.now)
		self.sys.register_user("fo1", "Siti Front Office", "FRONT_OFFICE")
		self.sys.register_user("fo2", "Budi Front Office", "FRONT_OFFICE")
		self.sys.register_user("hk1", "Andi Housekeeping", "HOUSEKEEPING")
		self.sys.register_user("mt1", "Joko Maintenance", "MAINTENANCE")
		self.sys.register_user("owner1", "Ibu Owner", "OWNER")
		self.fixture_rooms = make_synthetic_78_rooms()
		self.sys.load_official_master_rooms("fo1", self.fixture_rooms, official_update=True)

	def _book(self, **overrides: Any):
		params: dict[str, Any] = {
			"actor": "fo1",
			"guest_name": "Rina Wijaya",
			"guest_phone": "081234567890",
			"check_in_date": date(2026, 1, 3),
			"check_out_date": date(2026, 1, 5),
			"room_numbers": ["201"],
		}
		params.update(overrides)
		return self.sys.create_reservation(**params)

	def _assert_no_money_keys(self, payload: Any) -> None:
		found = _collect_keys(payload) & FORBIDDEN_MONEY_FIELDS
		self.assertEqual(found, set(), f"Forbidden money keys found: {found}")

	# ===================================================================
	# GROUP 1: Master Data 78 Rooms & Schema Validation (test_001 - test_015)
	# ===================================================================

	def test_001_master_total_78_rooms_loaded(self):
		self.assertEqual(len(self.sys.rooms), OFFICIAL_MASTER_SUMMARY["total"])

	def test_002_master_building_distribution(self):
		rooms = self.sys.list_rooms("fo1")
		self.assertEqual(sum(1 for r in rooms if r.building == "Timur"), 38)
		self.assertEqual(sum(1 for r in rooms if r.building == "Barat"), 40)

	def test_003_master_room_type_distribution(self):
		rooms = self.sys.list_rooms("fo1")
		for rtype, expected in OFFICIAL_MASTER_SUMMARY["room_types"].items():
			self.assertEqual(sum(1 for r in rooms if r.room_type == rtype), expected)

	def test_004_master_view_and_floor_distribution(self):
		rooms = self.sys.list_rooms("fo1")
		self.assertEqual(sum(1 for r in rooms if r.view == "Pool"), 30)
		self.assertEqual(sum(1 for r in rooms if r.view == "Garden"), 48)
		for fl, expected in OFFICIAL_MASTER_SUMMARY["floors"].items():
			self.assertEqual(sum(1 for r in rooms if r.floor == fl), expected)

	def test_005_master_reject_wrong_total_77_and_79(self):
		with self.assertRaises(HopeValidationError):
			validate_official_master_rooms(self.fixture_rooms[:-1])
		extra = copy.deepcopy(self.fixture_rooms)
		extra.append({"room_number": "999", "building": "Timur", "floor": 1, "view": "Pool", "room_type": "Standar Reguler"})
		with self.assertRaises(HopeValidationError):
			validate_official_master_rooms(extra)

	def test_006_master_reject_duplicate_room_number(self):
		bad = copy.deepcopy(self.fixture_rooms)
		bad[1]["room_number"] = bad[0]["room_number"]
		with self.assertRaises(HopeValidationError):
			validate_official_master_rooms(bad)

	def test_007_master_reject_forbidden_room_id_field(self):
		bad = copy.deepcopy(self.fixture_rooms)
		bad[0]["room_id"] = "RM-001"
		with self.assertRaises(HopeValidationError):
			validate_official_master_rooms(bad)
		bad2 = copy.deepcopy(self.fixture_rooms)
		bad2[0]["id_kamar"] = "K01"
		with self.assertRaises(HopeValidationError):
			validate_official_master_rooms(bad2)

	def test_008_master_reject_forbidden_price_field(self):
		for key in ("price", "harga_kamar", "rate"):
			bad = copy.deepcopy(self.fixture_rooms)
			bad[0][key] = 500000
			with self.assertRaises(HopeValidationError):
				validate_official_master_rooms(bad)

	def test_009_master_reject_forbidden_active_inactive_field(self):
		for key in ("is_active", "status_aktif", "active", "disabled"):
			bad = copy.deepcopy(self.fixture_rooms)
			bad[0][key] = True
			with self.assertRaises(HopeValidationError):
				validate_official_master_rooms(bad)

	def test_010_master_reject_invalid_building_floor_view_type(self):
		for field, val in (
			("building", "Selatan"),
			("floor", 4),
			("floor", True),
			("view", "City"),
			("room_type", "Presidential Suite"),
		):
			bad = copy.deepcopy(self.fixture_rooms)
			bad[0][field] = val
			with self.assertRaises(HopeValidationError):
				validate_official_master_rooms(bad)

	def test_011_master_reject_missing_required_or_empty_room_number(self):
		bad = copy.deepcopy(self.fixture_rooms)
		bad[0]["room_number"] = "   "
		with self.assertRaises(HopeValidationError):
			validate_official_master_rooms(bad)
		bad2 = copy.deepcopy(self.fixture_rooms)
		del bad2[0]["view"]
		with self.assertRaises(HopeValidationError):
			validate_official_master_rooms(bad2)

	def test_012_master_reject_wrong_distribution_counts(self):
		bad = copy.deepcopy(self.fixture_rooms)
		# Swap one Timur -> Barat (total still 78, distribution wrong).
		bad[0]["building"] = "Barat"
		with self.assertRaises(HopeValidationError):
			validate_official_master_rooms(bad)

	def test_013_master_reject_load_without_official_update_flag(self):
		with self.assertRaises(HopeValidationError):
			self.sys.load_official_master_rooms("fo1", self.fixture_rooms, official_update=False)

	def test_014_master_reject_add_or_modify_without_official_update(self):
		with self.assertRaises(HopeValidationError):
			self.sys.add_or_modify_room(
				"fo1",
				{"room_number": "901", "building": "Timur", "floor": 1, "view": "Pool", "room_type": "Standar Reguler"},
				official_update=False,
			)

	def test_015_master_room_object_uses_room_number_identity_without_forbidden_attrs(self):
		room = self.sys.get_room("fo1", "201")
		self.assertEqual(room.room_number, "201")
		for attr in ("room_id", "id_kamar", "price", "harga_kamar", "is_active", "status_aktif"):
			self.assertFalse(hasattr(room, attr))

	# ===================================================================
	# GROUP 2: Full RBAC Matrix (test_016 - test_028)
	# ===================================================================

	def test_016_unknown_user_denied_everywhere(self):
		with self.assertRaises(HopePermissionError):
			self.sys.list_rooms("stranger")
		with self.assertRaises(HopePermissionError):
			self.sys.create_reservation("stranger", "A", "0811", date(2026, 1, 3), date(2026, 1, 4), ["201"])

	def test_017_housekeeping_can_read_dirty_queue_only(self):
		self.sys.set_room_physical_status("fo1", "201", "DIRTY", "Kamar kotor")
		dirty = self.sys.get_dirty_rooms_queue("hk1")
		self.assertEqual([r.room_number for r in dirty], ["201"])

	def test_018_housekeeping_cannot_change_room_status_or_create_verify_hk(self):
		self.sys.set_room_physical_status("fo1", "201", "DIRTY", "Kamar kotor")
		with self.assertRaises(HopePermissionError):
			self.sys.set_room_physical_status("hk1", "201", "READY", "Selesai")
		with self.assertRaises(HopePermissionError):
			self.sys.create_housekeeping_report(
				"hk1", "201", "Andi", date(2026, 1, 2), time(8, 0), time(9, 0), "Selesai", "Bersih", "Normal"
			)
		rep = self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 2), time(8, 0), time(9, 0), "Selesai", "Bersih", "Normal"
		)
		with self.assertRaises(HopePermissionError):
			self.sys.verify_housekeeping_report("hk1", rep.report_number, "Disetujui", "Layak Digunakan")

	def test_019_housekeeping_cannot_create_reservation_or_checkin_checkout(self):
		with self.assertRaises(HopePermissionError):
			self.sys.create_reservation("hk1", "Tamu", "08111", date(2026, 1, 3), date(2026, 1, 4), ["201"])
		res = self._book()
		with self.assertRaises(HopePermissionError):
			self.sys.check_in("hk1", res.booking_id)

	def test_020_housekeeping_cannot_access_dashboard_calendar_or_reports(self):
		with self.assertRaises(HopePermissionError):
			self.sys.get_dashboard("hk1", date(2026, 1, 2))
		with self.assertRaises(HopePermissionError):
			self.sys.get_monthly_calendar("hk1", 2026, 1)
		with self.assertRaises(HopePermissionError):
			self.sys.report_occupancy("hk1", date(2026, 1, 1), date(2026, 1, 5))

	def test_021_maintenance_can_read_maintenance_queue(self):
		self.sys.create_maintenance_report("fo1", "202", date(2026, 1, 2), "AC", "AC panas", "HK")
		queue = self.sys.get_maintenance_queue("mt1")
		self.assertEqual(len(queue), 1)
		self.assertEqual(queue[0].room_number, "202")

	def test_022_maintenance_cannot_change_room_status_or_manage_reports(self):
		rep = self.sys.create_maintenance_report("fo1", "202", date(2026, 1, 2), "AC", "AC panas", "HK")
		with self.assertRaises(HopePermissionError):
			self.sys.set_room_physical_status("mt1", "202", "READY", "Sudah beres")
		with self.assertRaises(HopePermissionError):
			self.sys.create_maintenance_report("mt1", "203", date(2026, 1, 2), "Air", "Bocor", "MT")
		with self.assertRaises(HopePermissionError):
			self.sys.update_maintenance_report("mt1", rep.report_number, work_status="Selesai")
		with self.assertRaises(HopePermissionError):
			self.sys.verify_maintenance_report("mt1", rep.report_number, "Disetujui", target_status="READY")

	def test_023_maintenance_cannot_create_reservation_or_read_dirty_queue(self):
		with self.assertRaises(HopePermissionError):
			self.sys.create_reservation("mt1", "Tamu", "08111", date(2026, 1, 3), date(2026, 1, 4), ["201"])
		with self.assertRaises(HopePermissionError):
			self.sys.get_dirty_rooms_queue("mt1")

	def test_024_owner_can_read_dashboard_calendar_reports_history_audit_backup(self):
		self._book()
		dash = self.sys.get_dashboard("owner1", date(2026, 1, 2))
		self.assertEqual(dash["rooms"]["total"], 78)
		cal = self.sys.get_monthly_calendar("owner1", 2026, 1)
		self.assertEqual(cal["days_in_month"], 31)
		self.assertEqual(len(self.sys.report_room_physical_status("owner1")), 78)
		self.assertIsInstance(self.sys.get_room_status_history("owner1"), tuple)
		self.assertIsInstance(self.sys.get_audit_logs("owner1"), tuple)
		snap = self.sys.backup_snapshot("owner1")
		self.assertIn("THH-2026-00001", snap)

	def test_025_owner_cannot_perform_operational_writes(self):
		res = self._book()
		with self.assertRaises(HopePermissionError):
			self.sys.create_reservation("owner1", "A", "0812", date(2026, 1, 5), date(2026, 1, 6), ["202"])
		with self.assertRaises(HopePermissionError):
			self.sys.update_payment_status("owner1", res.booking_id, "LUNAS")
		with self.assertRaises(HopePermissionError):
			self.sys.update_reservation_status("owner1", res.booking_id, "CANCELLED")
		with self.assertRaises(HopePermissionError):
			self.sys.check_in("owner1", res.booking_id)
		with self.assertRaises(HopePermissionError):
			self.sys.set_room_physical_status("owner1", "202", "DIRTY", "Tes")
		with self.assertRaises(HopePermissionError):
			self.sys.restore_snapshot("owner1", "{}")

	def test_026_owner_cannot_modify_master_rooms_or_hk_or_mt(self):
		with self.assertRaises(HopePermissionError):
			self.sys.add_or_modify_room(
				"owner1",
				{"room_number": "901", "building": "Timur", "floor": 1, "view": "Pool", "room_type": "Standar Reguler"},
				official_update=True,
			)
		with self.assertRaises(HopePermissionError):
			self.sys.create_maintenance_report("owner1", "202", date(2026, 1, 2), "AC", "Mati", "Owner")

	def test_027_non_fo_cannot_load_official_master_rooms(self):
		for actor in ("hk1", "mt1", "owner1"):
			with self.assertRaises(HopePermissionError):
				self.sys.load_official_master_rooms(actor, self.fixture_rooms, official_update=True)

	def test_028_register_user_validation(self):
		with self.assertRaises(HopeValidationError):
			self.sys.register_user("badrole", "Bad User", "ADMIN_FAKE")
		with self.assertRaises(HopeValidationError):
			self.sys.register_user("fo1", "Dup FO", "FRONT_OFFICE")
		with self.assertRaises(HopeValidationError):
			self.sys.register_user("", "No Name", "OWNER")

	# ===================================================================
	# GROUP 3: Guests, WhatsApp Reservations & Anti Double-Booking (test_029 - test_046)
	# ===================================================================

	def test_029_guest_dedup_by_normalized_phone(self):
		g1 = self.sys.create_or_get_guest("fo1", "Dina Sari", "0812-3456-7890", "")
		g2 = self.sys.create_or_get_guest("fo1", "Dina Sari", "0812 3456 7890", "3201012345670001")
		self.assertEqual(g1.guest_id, g2.guest_id)
		self.assertEqual(g2.id_number, "3201012345670001")

	def test_030_guest_search_by_name_and_phone(self):
		self.sys.create_or_get_guest("fo1", "Agus Santoso", "0856-9988-7766")
		self.assertEqual(len(self.sys.search_guests("fo1", "agus")), 1)
		self.assertEqual(len(self.sys.search_guests("fo1", "99887766")), 1)
		self.assertEqual(self.sys.search_guests("fo1", "tidakada"), [])

	def test_031_guest_requires_name_and_phone_digits(self):
		with self.assertRaises(HopeValidationError):
			self.sys.create_or_get_guest("fo1", "", "08123")
		with self.assertRaises(HopeValidationError):
			self.sys.create_or_get_guest("fo1", "Budi", "abc---")

	def test_032_whatsapp_only_source_allowed(self):
		for bad_source in ("Traveloka", "Agoda", "Booking.com", "Tiket.com", "Walk-in", "Website"):
			with self.assertRaises(HopeValidationError):
				self._book(source=bad_source)
		res = self._book(source="WHATSAPP")
		self.assertEqual(res.source, "WHATSAPP")

	def test_033_booking_id_auto_generated_sequentially(self):
		r1 = self._book(room_numbers=["201"])
		r2 = self._book(room_numbers=["202"])
		self.assertEqual(r1.booking_id, "THH-2026-00001")
		self.assertEqual(r2.booking_id, "THH-2026-00002")

	def test_034_multi_room_single_booking_id(self):
		res = self._book(room_numbers=["201", "202", "203"], guest_count=6)
		allocs = self.sys.get_reservation_rooms(res.booking_id)
		self.assertEqual(sorted(a.room_number for a in allocs), ["201", "202", "203"])

	def test_035_reject_empty_or_duplicate_rooms_or_unknown_room(self):
		with self.assertRaises(HopeValidationError):
			self._book(room_numbers=[])
		with self.assertRaises(HopeValidationError):
			self._book(room_numbers=["201", "201"])
		with self.assertRaises(HopeValidationError):
			self._book(room_numbers=["999"])

	def test_036_reject_checkout_same_or_before_checkin(self):
		with self.assertRaises(HopeValidationError):
			self._book(check_in_date=date(2026, 1, 5), check_out_date=date(2026, 1, 5))
		with self.assertRaises(HopeValidationError):
			self._book(check_in_date=date(2026, 1, 5), check_out_date=date(2026, 1, 4))

	def test_037_reject_invalid_guest_count(self):
		for bad_count in (0, -2, True, 1.5):
			with self.assertRaises(HopeValidationError):
				self._book(guest_count=bad_count)

	def test_038_reject_exact_date_overlap(self):
		self._book(check_in_date=date(2026, 1, 3), check_out_date=date(2026, 1, 5), room_numbers=["201"])
		with self.assertRaises(HopeConflictError):
			self._book(check_in_date=date(2026, 1, 3), check_out_date=date(2026, 1, 5), room_numbers=["201"])

	def test_039_reject_partial_overlap_left_and_right(self):
		self._book(check_in_date=date(2026, 1, 3), check_out_date=date(2026, 1, 6), room_numbers=["201"])
		with self.assertRaises(HopeConflictError):
			self._book(check_in_date=date(2026, 1, 1), check_out_date=date(2026, 1, 4), room_numbers=["201"])
		with self.assertRaises(HopeConflictError):
			self._book(check_in_date=date(2026, 1, 5), check_out_date=date(2026, 1, 8), room_numbers=["201"])

	def test_040_reject_contained_and_enclosing_overlap(self):
		self._book(check_in_date=date(2026, 1, 3), check_out_date=date(2026, 1, 8), room_numbers=["201"])
		with self.assertRaises(HopeConflictError):
			self._book(check_in_date=date(2026, 1, 4), check_out_date=date(2026, 1, 6), room_numbers=["201"])
		with self.assertRaises(HopeConflictError):
			self._book(check_in_date=date(2026, 1, 1), check_out_date=date(2026, 1, 10), room_numbers=["201"])

	def test_041_allow_back_to_back_checkout_day_is_not_stay_night(self):
		# Example from Bab 8: CI Jan 3, CO Jan 5 uses nights Jan 3 & 4 only.
		self._book(check_in_date=date(2026, 1, 3), check_out_date=date(2026, 1, 5), room_numbers=["201"])
		self.assertTrue(self.sys.is_room_available("201", date(2026, 1, 5), date(2026, 1, 7)))
		r2 = self._book(check_in_date=date(2026, 1, 5), check_out_date=date(2026, 1, 7), room_numbers=["201"])
		self.assertEqual(r2.status, "CONFIRMED")

	def test_042_atomic_multi_room_booking_rolls_back_on_single_room_conflict(self):
		self._book(check_in_date=date(2026, 1, 3), check_out_date=date(2026, 1, 5), room_numbers=["202"])
		before_res = len(self.sys.reservations)
		before_alloc = len(self.sys.reservation_rooms)
		before_guests = len(self.sys.guests)
		with self.assertRaises(HopeConflictError):
			self._book(
				guest_name="Tamu Baru Atomic",
				guest_phone="089999999999",
				check_in_date=date(2026, 1, 3),
				check_out_date=date(2026, 1, 5),
				room_numbers=["201", "202", "203"],
			)
		self.assertEqual(len(self.sys.reservations), before_res)
		self.assertEqual(len(self.sys.reservation_rooms), before_alloc)
		self.assertEqual(len(self.sys.guests), before_guests)

	def test_043_inquiry_does_not_block_inventory_but_hold_does(self):
		self._book(status="INQUIRY", room_numbers=["201"])
		self.assertTrue(self.sys.is_room_available("201", date(2026, 1, 3), date(2026, 1, 5)))
		self._book(status="HOLD", room_numbers=["201"])
		self.assertFalse(self.sys.is_room_available("201", date(2026, 1, 3), date(2026, 1, 5)))

	def test_044_cancelled_and_noshow_release_room_inventory(self):
		r1 = self._book(status="CONFIRMED", room_numbers=["201"])
		self.sys.update_reservation_status("fo1", r1.booking_id, "CANCELLED", reason="Batal")
		self.assertTrue(self.sys.is_room_available("201", date(2026, 1, 3), date(2026, 1, 5)))
		r2 = self._book(status="CONFIRMED", room_numbers=["201"])
		self.sys.update_reservation_status("fo1", r2.booking_id, "NO-SHOW", reason="Tidak datang")
		self.assertTrue(self.sys.is_room_available("201", date(2026, 1, 3), date(2026, 1, 5)))

	def test_045_inquiry_to_confirmed_revalidates_availability(self):
		inq = self._book(status="INQUIRY", room_numbers=["201"])
		self._book(status="CONFIRMED", room_numbers=["201"])
		with self.assertRaises(HopeConflictError):
			self.sys.update_reservation_status("fo1", inq.booking_id, "CONFIRMED")

	def test_046_cannot_create_reservation_directly_as_checked_in_out_cancelled_noshow(self):
		for bad_status in ("CHECKED-IN", "CHECKED-OUT", "CANCELLED", "NO-SHOW"):
			with self.assertRaises(HopeValidationError):
				self._book(status=bad_status)

	# ===================================================================
	# GROUP 4: Payment Status, Zero-Money Guards & HOLD Rules (test_047 - test_056)
	# ===================================================================

	def test_047_valid_payment_statuses_only(self):
		res = self._book(payment_status="BELUM BAYAR")
		self.sys.update_payment_status("fo1", res.booking_id, "DP")
		self.assertEqual(res.payment_status, "DP")
		self.sys.update_payment_status("fo1", res.booking_id, "LUNAS")
		self.assertEqual(res.payment_status, "LUNAS")
		with self.assertRaises(HopeValidationError):
			self.sys.update_payment_status("fo1", res.booking_id, "CICILAN")

	def test_048_reject_money_fields_on_reservation_create(self):
		for key in ("price", "harga_kamar", "dp_amount", "nominal_dp", "total_amount"):
			with self.assertRaises(HopeValidationError):
				self._book(extra_fields={key: 1000000})

	def test_049_reject_money_fields_on_payment_update(self):
		res = self._book()
		for key in ("nominal_dp", "nominal_pelunasan", "paid_amount", "amount", "revenue"):
			with self.assertRaises(HopeValidationError):
				self.sys.update_payment_status("fo1", res.booking_id, "DP", extra_fields={key: 250000})

	def test_050_updating_payment_to_lunas_never_auto_confirms_hold(self):
		hold = self._book(status="HOLD", payment_status="BELUM BAYAR")
		self.sys.update_payment_status("fo1", hold.booking_id, "LUNAS")
		self.assertEqual(hold.status, "HOLD")

	def test_051_hold_default_expiry_and_reject_past_expiry(self):
		hold = self._book(status="HOLD")
		self.assertEqual(hold.hold_expires_at, self.clock.now() + timedelta(hours=24))
		with self.assertRaises(HopeValidationError):
			self._book(status="HOLD", room_numbers=["202"], hold_expires_at=self.clock.now() - timedelta(minutes=1))

	def test_052_hold_reminder_expiring_soon_and_expired_without_auto_mutation(self):
		hold = self._book(status="HOLD", hold_expires_at=self.clock.now() + timedelta(hours=1))
		soon = self.sys.get_expiring_holds("fo1", within_hours=2)
		self.assertEqual(len(soon), 1)
		self.assertEqual(soon[0]["reminder_status"], "EXPIRING_SOON")
		self.assertEqual(hold.status, "HOLD")

		self.clock.advance(hours=3)
		expired = self.sys.get_expiring_holds("fo1", within_hours=2)
		self.assertTrue(expired[0]["expired"])
		self.assertEqual(expired[0]["reminder_status"], "EXPIRED")
		# Must NEVER auto-confirm or auto-cancel.
		self.assertEqual(hold.status, "HOLD")

	def test_053_fo_decide_hold_extend_records_audit_log(self):
		hold = self._book(status="HOLD")
		new_exp = self.clock.now() + timedelta(hours=48)
		self.sys.decide_hold("fo1", hold.booking_id, "EXTEND", new_hold_expires_at=new_exp, reason="Tamu minta waktu")
		self.assertEqual(hold.status, "HOLD")
		self.assertEqual(hold.hold_expires_at, new_exp)
		logs = self.sys.get_audit_logs("fo1", entity_id=hold.booking_id)
		self.assertTrue(any(l.action == "HOLD_EXTEND" and "Tamu minta waktu" in l.details for l in logs))

	def test_054_fo_decide_hold_release_cancels_and_frees_room(self):
		hold = self._book(status="HOLD", room_numbers=["201"])
		self.sys.decide_hold("fo1", hold.booking_id, "RELEASE", reason="Tidak ada kabar")
		self.assertEqual(hold.status, "CANCELLED")
		self.assertTrue(self.sys.is_room_available("201", date(2026, 1, 3), date(2026, 1, 5)))
		logs = self.sys.get_audit_logs("fo1", entity_id=hold.booking_id)
		self.assertTrue(any(l.action == "HOLD_RELEASE" for l in logs))

	def test_055_hold_decision_validations(self):
		conf = self._book(status="CONFIRMED")
		with self.assertRaises(HopeValidationError):
			self.sys.decide_hold("fo1", conf.booking_id, "RELEASE", reason="Batal")
		hold = self._book(status="HOLD", room_numbers=["202"])
		with self.assertRaises(HopeValidationError):
			self.sys.decide_hold("fo1", hold.booking_id, "RELEASE", reason="  ")
		with self.assertRaises(HopeValidationError):
			self.sys.decide_hold("fo1", hold.booking_id, "EXTEND", new_hold_expires_at=self.clock.now(), reason="Pendek")

	def test_056_invalid_reservation_status_transitions_rejected(self):
		res = self._book(status="CONFIRMED")
		with self.assertRaises(HopeValidationError):
			self.sys.update_reservation_status("fo1", res.booking_id, "CHECKED-IN")
		with self.assertRaises(HopeValidationError):
			self.sys.update_reservation_status("fo1", res.booking_id, "CHECKED-OUT")
		self.sys.update_reservation_status("fo1", res.booking_id, "CANCELLED")
		with self.assertRaises(HopeValidationError):
			self.sys.update_reservation_status("fo1", res.booking_id, "CONFIRMED")

	# ===================================================================
	# GROUP 5: Physical Status, Check-in/out, Room Change & Extend (test_057 - test_070)
	# ===================================================================

	def test_057_ready_room_with_future_booking_stays_ready_but_not_available_for_future_dates(self):
		self._book(check_in_date=date(2026, 1, 10), check_out_date=date(2026, 1, 12), room_numbers=["201"])
		self.assertEqual(self.sys.get_room("fo1", "201").physical_status, "READY")
		self.assertFalse(self.sys.is_room_available("201", date(2026, 1, 10), date(2026, 1, 11)))
		self.assertTrue(self.sys.is_room_available("201", date(2026, 1, 3), date(2026, 1, 5)))

	def test_058_check_in_success_updates_status_time_user_and_history(self):
		res = self._book(room_numbers=["201"])
		self.clock.set(datetime(2026, 1, 3, 14, 0, 0))
		self.sys.check_in("fo2", res.booking_id)
		self.assertEqual(res.status, "CHECKED-IN")
		self.assertEqual(res.checked_in_by, "fo2")
		self.assertEqual(res.checked_in_at, datetime(2026, 1, 3, 14, 0, 0))
		self.assertEqual(self.sys.get_room("fo1", "201").physical_status, "OCCUPIED")
		hist = self.sys.get_room_status_history("fo1", "201")
		self.assertEqual((hist[-1].old_status, hist[-1].new_status), ("READY", "OCCUPIED"))

	def test_059_check_in_blocked_for_dirty_room(self):
		res = self._book(room_numbers=["201"])
		self.sys.set_room_physical_status("fo1", "201", "DIRTY", "Belum dibersihkan")
		with self.assertRaises(HopeValidationError):
			self.sys.check_in("fo1", res.booking_id)
		self.assertEqual(res.status, "CONFIRMED")

	def test_060_check_in_blocked_for_maintenance_room(self):
		res = self._book(room_numbers=["201"])
		self.sys.create_maintenance_report("fo1", "201", date(2026, 1, 2), "Air", "Pipa bocor", "FO")
		with self.assertRaises(HopeValidationError):
			self.sys.check_in("fo1", res.booking_id)
		self.assertEqual(res.status, "CONFIRMED")

	def test_061_check_in_blocked_for_non_confirmed_statuses(self):
		for st in ("INQUIRY", "HOLD"):
			res = self._book(status=st, room_numbers=["201"])
			with self.assertRaises(HopeValidationError):
				self.sys.check_in("fo1", res.booking_id)
			self.sys.update_reservation_status("fo1", res.booking_id, "CANCELLED")

	def test_062_check_in_multi_room_is_atomic(self):
		res = self._book(room_numbers=["201", "202"])
		self.sys.set_room_physical_status("fo1", "202", "DIRTY", "Masih kotor")
		with self.assertRaises(HopeValidationError):
			self.sys.check_in("fo1", res.booking_id)
		self.assertEqual(res.status, "CONFIRMED")
		self.assertEqual(self.sys.get_room("fo1", "201").physical_status, "READY")

	def test_063_check_in_nonexistent_booking_rejected(self):
		with self.assertRaises(HopeValidationError):
			self.sys.check_in("fo1", "THH-2026-99999")

	def test_064_check_out_flips_occupied_to_dirty_and_enters_hk_queue(self):
		res = self._book(room_numbers=["201", "202"])
		self.sys.check_in("fo1", res.booking_id)
		self.clock.set(datetime(2026, 1, 5, 11, 30, 0))
		self.sys.check_out("fo2", res.booking_id)
		self.assertEqual(res.status, "CHECKED-OUT")
		self.assertEqual(res.checked_out_by, "fo2")
		self.assertEqual(self.sys.get_room("fo1", "201").physical_status, "DIRTY")
		self.assertEqual(self.sys.get_room("fo1", "202").physical_status, "DIRTY")
		dirty_nums = [r.room_number for r in self.sys.get_dirty_rooms_queue("hk1")]
		self.assertEqual(sorted(dirty_nums), ["201", "202"])

	def test_065_check_out_blocked_when_not_checked_in(self):
		res = self._book(room_numbers=["201"])
		with self.assertRaises(HopeValidationError):
			self.sys.check_out("fo1", res.booking_id)
		self.sys.check_in("fo1", res.booking_id)
		self.sys.check_out("fo1", res.booking_id)
		with self.assertRaises(HopeValidationError):
			self.sys.check_out("fo1", res.booking_id)

	def test_066_direct_set_ready_and_occupied_blocked(self):
		self.sys.set_room_physical_status("fo1", "201", "DIRTY", "Kotor")
		with self.assertRaises(HopeValidationError):
			self.sys.set_room_physical_status("fo1", "201", "READY", "Bypass verifikasi")
		with self.assertRaises(HopeValidationError):
			self.sys.set_room_physical_status("fo1", "202", "OCCUPIED", "Bypass check-in")

	def test_067_direct_status_change_blocked_on_occupied_room(self):
		res = self._book(room_numbers=["201"])
		self.sys.check_in("fo1", res.booking_id)
		with self.assertRaises(HopeValidationError):
			self.sys.set_room_physical_status("fo1", "201", "DIRTY", "Salah klik")

	def test_068_change_room_on_confirmed_checks_conflict(self):
		r1 = self._book(room_numbers=["201"])
		self._book(room_numbers=["202"])
		with self.assertRaises(HopeConflictError):
			self.sys.change_reservation_room("fo1", r1.booking_id, "201", "202", "Pindah")
		alloc = self.sys.change_reservation_room("fo1", r1.booking_id, "201", "203", "Request pool")
		self.assertEqual(alloc.room_number, "203")
		self.assertTrue(self.sys.is_room_available("201", date(2026, 1, 3), date(2026, 1, 5)))
		self.assertFalse(self.sys.is_room_available("203", date(2026, 1, 3), date(2026, 1, 5)))

	def test_069_change_room_while_checked_in_swaps_physical_statuses(self):
		r1 = self._book(room_numbers=["201"])
		self.sys.check_in("fo1", r1.booking_id)
		self.sys.set_room_physical_status("fo1", "202", "DIRTY", "Belum siap")
		with self.assertRaises(HopeValidationError):
			self.sys.change_reservation_room("fo1", r1.booking_id, "201", "202", "Pindah")
		self.sys.change_reservation_room("fo1", r1.booking_id, "201", "203", "Upgrade")
		self.assertEqual(self.sys.get_room("fo1", "201").physical_status, "DIRTY")
		self.assertEqual(self.sys.get_room("fo1", "203").physical_status, "OCCUPIED")

	def test_070_extend_stay_validates_availability_and_dates(self):
		r1 = self._book(check_in_date=date(2026, 1, 3), check_out_date=date(2026, 1, 5), room_numbers=["201", "202"])
		self._book(check_in_date=date(2026, 1, 6), check_out_date=date(2026, 1, 8), room_numbers=["202"])
		with self.assertRaises(HopeValidationError):
			self.sys.extend_reservation_stay("fo1", r1.booking_id, date(2026, 1, 5))
		with self.assertRaises(HopeConflictError):
			self.sys.extend_reservation_stay("fo1", r1.booking_id, date(2026, 1, 7))
		self.assertEqual(r1.check_out_date, date(2026, 1, 5))
		self.sys.extend_reservation_stay("fo1", r1.booking_id, date(2026, 1, 6), reason="Tambah 1 malam")
		self.assertEqual(r1.check_out_date, date(2026, 1, 6))

	# ===================================================================
	# GROUP 6: FO-Centric Housekeeping Workflow (test_071 - test_079)
	# ===================================================================

	def test_071_hk_report_requires_dirty_room_and_valid_times(self):
		with self.assertRaises(HopeValidationError):
			self.sys.create_housekeeping_report(
				"fo1", "201", "Andi", date(2026, 1, 2), time(8, 0), time(9, 0), "Selesai", "Bersih", "Normal"
			)
		self.sys.set_room_physical_status("fo1", "201", "DIRTY", "Kotor")
		with self.assertRaises(HopeValidationError):
			self.sys.create_housekeeping_report(
				"fo1", "201", "Andi", date(2026, 1, 2), time(10, 0), time(9, 0), "Selesai", "Bersih", "Normal"
			)

	def test_072_hk_report_starts_waiting_verification_and_keeps_room_dirty(self):
		self.sys.set_room_physical_status("fo1", "201", "DIRTY", "CO")
		rep = self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 2), time(8, 0), time(8, 45), "Selesai", "Bersih", "Normal", "Rapih"
		)
		self.assertEqual(rep.report_number, "HK-2026-00001")
		self.assertEqual(rep.verification_status, "Menunggu Verifikasi")
		self.assertEqual(self.sys.get_room("fo1", "201").physical_status, "DIRTY")

	def test_073_hk_report_approve_changes_dirty_to_ready(self):
		self.sys.set_room_physical_status("fo1", "201", "DIRTY", "CO")
		rep = self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 2), time(8, 0), time(8, 45), "Selesai", "Bersih", "Normal"
		)
		self.sys.verify_housekeeping_report("fo2", rep.report_number, "Disetujui", "Layak Digunakan")
		self.assertEqual(rep.verification_status, "Disetujui")
		self.assertEqual(rep.fo_verifier, "fo2")
		self.assertIsNotNone(rep.verified_at)
		self.assertEqual(self.sys.get_room("fo1", "201").physical_status, "READY")

	def test_074_hk_cannot_approve_incomplete_or_unclean_report(self):
		self.sys.set_room_physical_status("fo1", "201", "DIRTY", "CO")
		r1 = self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 2), time(8, 0), time(8, 20), "Belum Selesai", "Bersih", "Normal"
		)
		with self.assertRaises(HopeValidationError):
			self.sys.verify_housekeeping_report("fo1", r1.report_number, "Disetujui", "Layak Digunakan")
		r2 = self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 2), time(8, 30), time(9, 0), "Selesai", "Perlu Dibersihkan Ulang", "Normal"
		)
		with self.assertRaises(HopeValidationError):
			self.sys.verify_housekeeping_report("fo1", r2.report_number, "Disetujui", "Layak Digunakan")

	def test_075_hk_cannot_approve_when_facility_damaged_or_not_fit(self):
		self.sys.set_room_physical_status("fo1", "201", "DIRTY", "CO")
		rep = self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 2), time(8, 0), time(8, 45), "Selesai", "Bersih", "Ada Kerusakan", "Lampu mati"
		)
		with self.assertRaises(HopeValidationError):
			self.sys.verify_housekeeping_report("fo1", rep.report_number, "Disetujui", "Layak Digunakan")
		r2 = self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 2), time(9, 0), time(9, 30), "Selesai", "Bersih", "Normal"
		)
		with self.assertRaises(HopeValidationError):
			self.sys.verify_housekeeping_report("fo1", r2.report_number, "Disetujui", "Belum Layak")

	def test_076_hk_reject_requires_reason_and_keeps_dirty(self):
		self.sys.set_room_physical_status("fo1", "201", "DIRTY", "CO")
		rep = self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 2), time(8, 0), time(8, 45), "Selesai", "Bersih", "Normal"
		)
		with self.assertRaises(HopeValidationError):
			self.sys.verify_housekeeping_report("fo1", rep.report_number, "Ditolak", "Belum Layak", rejection_reason="")
		self.sys.verify_housekeeping_report("fo1", rep.report_number, "Ditolak", "Belum Layak", rejection_reason="Kamar mandi masih bau")
		self.assertEqual(rep.verification_status, "Ditolak")
		self.assertEqual(rep.rejection_reason, "Kamar mandi masih bau")
		self.assertEqual(self.sys.get_room("fo1", "201").physical_status, "DIRTY")

	def test_077_hk_cannot_verify_twice(self):
		self.sys.set_room_physical_status("fo1", "201", "DIRTY", "CO")
		rep = self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 2), time(8, 0), time(8, 45), "Selesai", "Bersih", "Normal"
		)
		self.sys.verify_housekeeping_report("fo1", rep.report_number, "Disetujui", "Layak Digunakan")
		with self.assertRaises(HopeValidationError):
			self.sys.verify_housekeeping_report("fo1", rep.report_number, "Ditolak", "Belum Layak", "Tes")

	def test_078_hk_reclean_cycle_after_rejection(self):
		self.sys.set_room_physical_status("fo1", "201", "DIRTY", "CO")
		r1 = self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 2), time(8, 0), time(8, 30), "Selesai", "Bersih", "Normal"
		)
		self.sys.verify_housekeeping_report("fo1", r1.report_number, "Ditolak", "Belum Layak", "Debu di meja")
		r2 = self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 2), time(9, 0), time(9, 20), "Selesai", "Bersih", "Normal"
		)
		self.sys.verify_housekeeping_report("fo1", r2.report_number, "Disetujui", "Layak Digunakan")
		self.assertEqual(self.sys.get_room("fo1", "201").physical_status, "READY")

	def test_079_hk_damage_escalation_to_maintenance(self):
		self.sys.set_room_physical_status("fo1", "201", "DIRTY", "CO")
		hk = self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 2), time(8, 0), time(8, 30), "Selesai", "Bersih", "Ada Kerusakan", "AC bocor"
		)
		self.sys.verify_housekeeping_report("fo1", hk.report_number, "Ditolak", "Belum Layak", "Tunggu teknisi AC")
		self.sys.create_maintenance_report("fo1", "201", date(2026, 1, 2), "AC", "AC bocor", "Andi HK", "Joko")
		self.assertEqual(self.sys.get_room("fo1", "201").physical_status, "MAINTENANCE")

	# ===================================================================
	# GROUP 7: FO-Centric Maintenance Workflow (test_080 - test_086)
	# ===================================================================

	def test_080_mt_create_moves_room_to_maintenance_and_autogenerates_id(self):
		rep = self.sys.create_maintenance_report(
			"fo1", "202", date(2026, 1, 2), "Listrik", "Stopkontak mati", "FO", "Joko"
		)
		self.assertEqual(rep.report_number, "MT-2026-00001")
		self.assertEqual(rep.work_status, "Belum Dikerjakan")
		self.assertEqual(rep.fo_verification, "Menunggu")
		self.assertEqual(self.sys.get_room("fo1", "202").physical_status, "MAINTENANCE")

	def test_081_mt_blocked_for_occupied_room_and_empty_fields(self):
		res = self._book(room_numbers=["201"])
		self.sys.check_in("fo1", res.booking_id)
		with self.assertRaises(HopeValidationError):
			self.sys.create_maintenance_report("fo1", "201", date(2026, 1, 2), "Air", "Bocor", "Tamu")
		with self.assertRaises(HopeValidationError):
			self.sys.create_maintenance_report("fo1", "202", date(2026, 1, 2), "", "Bocor", "FO")

	def test_082_mt_progress_update_keeps_room_maintenance_and_validates_date(self):
		rep = self.sys.create_maintenance_report("fo1", "202", date(2026, 1, 2), "Pintu", "Kunci macet", "FO")
		with self.assertRaises(HopeValidationError):
			self.sys.update_maintenance_report("fo1", rep.report_number, completed_date=date(2026, 1, 1))
		self.sys.update_maintenance_report(
			"fo1",
			rep.report_number,
			work_status="Dalam Proses",
			pic_maintenance="Joko",
			repair_result="Ganti silinder",
		)
		self.assertEqual(rep.work_status, "Dalam Proses")
		self.assertEqual(self.sys.get_room("fo1", "202").physical_status, "MAINTENANCE")

	def test_083_mt_approve_to_ready(self):
		rep = self.sys.create_maintenance_report("fo1", "202", date(2026, 1, 2), "AC", "Kurang dingin", "FO", "Joko")
		self.sys.update_maintenance_report(
			"fo1", rep.report_number, work_status="Selesai", completed_date=date(2026, 1, 2), repair_result="Cuci & freon"
		)
		self.sys.verify_maintenance_report("fo1", rep.report_number, "Disetujui", target_status="READY")
		self.assertEqual(rep.fo_verification, "Disetujui")
		self.assertEqual(self.sys.get_room("fo1", "202").physical_status, "READY")

	def test_084_mt_approve_to_dirty_when_needs_cleaning(self):
		rep = self.sys.create_maintenance_report("fo1", "202", date(2026, 1, 2), "Cat", "Dinding lembab", "FO", "Joko")
		self.sys.update_maintenance_report("fo1", rep.report_number, work_status="Selesai", completed_date=date(2026, 1, 2))
		self.sys.verify_maintenance_report("fo1", rep.report_number, "Disetujui", target_status="DIRTY")
		self.assertEqual(self.sys.get_room("fo1", "202").physical_status, "DIRTY")
		self.assertIn("202", [r.room_number for r in self.sys.get_dirty_rooms_queue("hk1")])

	def test_085_mt_cannot_approve_before_done_or_invalid_target(self):
		rep = self.sys.create_maintenance_report("fo1", "202", date(2026, 1, 2), "Air", "Mampet", "FO")
		with self.assertRaises(HopeValidationError):
			self.sys.verify_maintenance_report("fo1", rep.report_number, "Disetujui", target_status="READY")
		self.sys.update_maintenance_report("fo1", rep.report_number, work_status="Selesai")
		with self.assertRaises(HopeValidationError):
			self.sys.verify_maintenance_report("fo1", rep.report_number, "Disetujui", target_status="OCCUPIED")

	def test_086_mt_reject_keeps_maintenance_and_blocks_double_verify(self):
		rep = self.sys.create_maintenance_report("fo1", "202", date(2026, 1, 2), "Listrik", "Mati", "FO")
		with self.assertRaises(HopeValidationError):
			self.sys.verify_maintenance_report("fo1", rep.report_number, "Ditolak", rejection_reason="")
		self.sys.verify_maintenance_report("fo1", rep.report_number, "Ditolak", rejection_reason="Masih kedip")
		self.assertEqual(self.sys.get_room("fo1", "202").physical_status, "MAINTENANCE")
		with self.assertRaises(HopeValidationError):
			self.sys.verify_maintenance_report("fo1", rep.report_number, "Disetujui", target_status="READY")

	# ===================================================================
	# GROUP 8: History, Calendar, Dashboard, 6 Reports, Export, Backup & Stress (test_087 - test_100)
	# ===================================================================

	def test_087_room_status_history_chain_matches_page_8_example(self):
		res = self._book(room_numbers=["315"], check_in_date=date(2026, 1, 2), check_out_date=date(2026, 1, 3))
		self.sys.check_in("fo1", res.booking_id)
		self.clock.set(datetime(2026, 1, 3, 7, 0, 0))
		self.sys.check_out("fo1", res.booking_id)
		self.clock.set(datetime(2026, 1, 3, 8, 45, 0))
		rep = self.sys.create_housekeeping_report(
			"fo1", "315", "Andi", date(2026, 1, 3), time(7, 30), time(8, 30), "Selesai", "Bersih", "Normal"
		)
		self.clock.set(datetime(2026, 1, 3, 9, 0, 0))
		self.sys.verify_housekeeping_report("fo1", rep.report_number, "Disetujui", "Layak Digunakan")

		chain = [(h.old_status, h.new_status, h.reason) for h in self.sys.get_room_status_history("fo1", "315")]
		self.assertEqual(
			chain,
			[
				("READY", "OCCUPIED", "Check-in"),
				("OCCUPIED", "DIRTY", "Check-out"),
				("DIRTY", "DIRTY", "Laporan HK diterima"),
				("DIRTY", "READY", "Verifikasi FO disetujui"),
			],
		)

	def test_088_room_status_history_is_immutable(self):
		self.sys.set_room_physical_status("fo1", "201", "DIRTY", "Tes")
		hist = self.sys.room_status_history
		self.assertIsInstance(hist, tuple)
		with self.assertRaises(HopeImmutabilityError):
			self.sys.delete_room_status_history("fo1", hist[0].history_id)
		with self.assertRaises(HopeImmutabilityError):
			self.sys.modify_room_status_history("fo1", hist[0].history_id, reason="Diubah")
		with self.assertRaises(Exception):
			hist[0].reason = "Hack"  # type: ignore[misc]

	def test_089_monthly_calendar_lengths_28_29_30_31_and_checkout_flag(self):
		self.assertEqual(self.sys.get_monthly_calendar("fo1", 2025, 2)["days_in_month"], 28)
		self.assertEqual(self.sys.get_monthly_calendar("fo1", 2024, 2)["days_in_month"], 29)
		self.assertEqual(self.sys.get_monthly_calendar("fo1", 2026, 4)["days_in_month"], 30)
		self._book(room_numbers=["201"], check_in_date=date(2026, 1, 3), check_out_date=date(2026, 1, 5))
		cal = self.sys.get_monthly_calendar("fo1", 2026, 1, room_number="201")
		self.assertEqual(cal["days_in_month"], 31)
		days = {d["date"]: d for d in cal["rooms"][0]["days"]}
		self.assertTrue(days["2026-01-03"]["is_stay_night"])
		self.assertTrue(days["2026-01-04"]["is_stay_night"])
		self.assertFalse(days["2026-01-05"]["is_stay_night"])
		self.assertTrue(days["2026-01-05"]["is_checkout_day"])
		self.assertTrue(days["2026-01-05"]["available"])

	def test_090_monthly_calendar_filters_building_floor_type_view_room(self):
		cal_t = self.sys.get_monthly_calendar("fo1", 2026, 1, building="Timur")
		self.assertEqual(len(cal_t["rooms"]), 38)
		cal_f1 = self.sys.get_monthly_calendar("fo1", 2026, 1, floor=1)
		self.assertEqual(len(cal_f1["rooms"]), 19)
		cal_le = self.sys.get_monthly_calendar("fo1", 2026, 1, room_type="Luxury Exclusive")
		self.assertEqual(len(cal_le["rooms"]), 13)
		cal_p = self.sys.get_monthly_calendar("fo1", 2026, 1, view="Pool")
		self.assertEqual(len(cal_p["rooms"]), 30)
		cal_r = self.sys.get_monthly_calendar("fo1", 2026, 1, room_number="315")
		self.assertEqual(len(cal_r["rooms"]), 1)

	def test_091_calendar_cell_detail_contains_all_bab_8_fields(self):
		res = self._book(
			guest_name="Eko Prasetyo",
			guest_phone="081299990000",
			guest_id_number="32019999",
			guest_count=2,
			notes="Early arrival",
			payment_status="DP",
			room_numbers=["201"],
			check_in_date=date(2026, 1, 3),
			check_out_date=date(2026, 1, 5),
		)
		detail = self.sys.get_calendar_cell_detail("fo1", "201", date(2026, 1, 3))
		expected_fields = {
			"room_number", "building", "floor", "view", "room_type", "physical_status",
			"guest_name", "guest_phone", "guest_id_number", "booking_id",
			"check_in_date", "check_out_date", "guest_count", "reservation_status",
			"payment_status", "notes",
		}
		self.assertTrue(expected_fields.issubset(detail.keys()))
		self.assertEqual(detail["booking_id"], res.booking_id)
		self.assertEqual(detail["payment_status"], "DP")
		self.assertEqual(detail["physical_status"], "READY")

	def test_092_dashboard_summary_invariants_and_zero_finance(self):
		self._book(room_numbers=["201"], check_in_date=date(2026, 1, 2), check_out_date=date(2026, 1, 4))
		self._book(status="HOLD", room_numbers=["202"], hold_expires_at=self.clock.now() + timedelta(hours=1))
		self.sys.set_room_physical_status("fo1", "203", "DIRTY", "CO")
		self.sys.create_housekeeping_report(
			"fo1", "203", "Andi", date(2026, 1, 2), time(8, 0), time(8, 30), "Belum Selesai", "Perlu Dibersihkan Ulang", "Normal"
		)
		self.sys.create_maintenance_report("fo1", "204", date(2026, 1, 2), "AC", "Rusak", "FO")
		dash = self.sys.get_dashboard("fo1", date(2026, 1, 2), date(2026, 1, 2), date(2026, 1, 5))
		self._assert_no_money_keys(dash)
		rsum = dash["rooms"]
		self.assertEqual(rsum["total"], 78)
		self.assertEqual(rsum["READY"] + rsum["DIRTY"] + rsum["OCCUPIED"] + rsum["MAINTENANCE"], 78)
		self.assertEqual(dash["reservations"]["hold"], 1)
		self.assertEqual(dash["operations"]["hk_waiting_verification_count"], 1)
		self.assertEqual(dash["operations"]["maintenance_open_count"], 1)
		self.assertEqual(dash["operations"]["rooms_not_ready_count"], 2)
		self.assertEqual(len(dash["operations"]["hold_reminders"]), 1)

	def test_093_all_6_operational_reports_and_zero_finance(self):
		r1 = self._book(room_numbers=["201"], check_in_date=date(2026, 1, 2), check_out_date=date(2026, 1, 4))
		self.sys.check_in("fo1", r1.booking_id)
		self.sys.check_out("fo1", r1.booking_id)
		self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 2), time(8, 0), time(9, 0), "Selesai", "Bersih", "Normal"
		)
		self.sys.create_maintenance_report("fo1", "202", date(2026, 1, 2), "Air", "Bocor", "FO")

		rep1_d = self.sys.report_reservations("fo1", mode="daily", target_date=date(2026, 1, 2))
		rep1_m = self.sys.report_reservations("fo1", mode="monthly", year=2026, month=1)
		rep2 = self.sys.report_occupancy("fo1", date(2026, 1, 2), date(2026, 1, 4))
		rep3 = self.sys.report_checkins_checkouts("fo1", date(2026, 1, 2), date(2026, 1, 4))
		rep4 = self.sys.report_room_physical_status("fo1")
		rep5 = self.sys.report_housekeeping_and_maintenance("fo1")
		rep6 = self.sys.report_guest_and_room_history("fo1", guest_query="Rina", room_number="201")

		for payload in (rep1_d, rep1_m, rep2, rep3, rep4, rep5, rep6):
			self._assert_no_money_keys(payload)
		self.assertEqual(len(rep1_d), 1)
		self.assertEqual(len(rep1_m), 1)
		self.assertEqual(rep2["sold_room_nights"], 2)
		self.assertEqual(len(rep3["check_ins"]), 1)
		self.assertEqual(len(rep3["check_outs"]), 1)
		self.assertEqual(len(rep4), 78)
		self.assertEqual(len(rep5["housekeeping"]), 1)
		self.assertEqual(len(rep5["maintenance"]), 1)
		self.assertEqual(len(rep6["guest_reservations"]), 1)
		self.assertGreaterEqual(len(rep6["room_status_history"]), 3)

	def test_094_occupancy_math_exact_across_period_boundary(self):
		self._book(room_numbers=["201", "202"], check_in_date=date(2026, 1, 1), check_out_date=date(2026, 1, 4))
		# Window Jan 2..Jan 4 = 2 nights * 78 rooms = 156 room-nights; 2 rooms * 2 nights = 4 sold.
		occ = self.sys.report_occupancy("fo1", date(2026, 1, 2), date(2026, 1, 4))
		self.assertEqual(occ["available_room_nights"], 156)
		self.assertEqual(occ["sold_room_nights"], 4)
		self.assertEqual(occ["occupancy_percent"], round((4 / 156) * 100, 2))

	def test_095_csv_export_neutralizes_formula_injection(self):
		rows = [
			{"booking_id": "THH-1", "guest_name": "=CMD|'/C calc'!A0", "notes": "+1+1"},
			{"booking_id": "THH-2", "guest_name": "@SUM(A1)", "notes": "-2+3"},
		]
		csv_text = self.sys.export_to_csv(rows)
		parsed = list(csv.DictReader(io.StringIO(csv_text)))
		self.assertTrue(parsed[0]["guest_name"].startswith("'="))
		self.assertTrue(parsed[0]["notes"].startswith("'+"))
		self.assertTrue(parsed[1]["guest_name"].startswith("'@"))
		self.assertTrue(parsed[1]["notes"].startswith("'-"))

	def test_096_html_export_escapes_script_tags(self):
		rows = [{"guest_name": "<script>alert(1)</script>", "status": "CONFIRMED"}]
		html_doc = self.sys.export_to_html("Laporan <Test>", rows)
		self.assertNotIn("<script>", html_doc)
		self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", html_doc)
		self.assertIn("Laporan &lt;Test&gt;", html_doc)

	def test_097_backup_and_restore_roundtrip_preserves_all_state(self):
		r1 = self._book(room_numbers=["201", "202"], payment_status="DP", notes="VIP")
		self.sys.check_in("fo1", r1.booking_id)
		self.sys.create_maintenance_report("fo1", "203", date(2026, 1, 2), "AC", "Servis", "FO")
		snap = self.sys.backup_snapshot("fo1")

		clone = HopeHeritageSystem(now_fn=self.clock.now)
		clone.register_user("fo1", "Siti Front Office", "FRONT_OFFICE")
		clone.restore_snapshot("fo1", snap)

		self.assertEqual(len(clone.rooms), 78)
		self.assertEqual(clone.reservations[r1.booking_id].status, "CHECKED-IN")
		self.assertEqual(clone.get_room("fo1", "201").physical_status, "OCCUPIED")
		self.assertEqual(clone.get_room("fo1", "203").physical_status, "MAINTENANCE")
		self.assertEqual(len(clone.room_status_history), len(self.sys.room_status_history))
		self.assertEqual(len(clone.audit_logs), len(self.sys.audit_logs))
		# Next booking ID continues sequence cleanly without colliding.
		r2 = clone.create_reservation(
			"fo1", "Baru", "087700001111", date(2026, 1, 10), date(2026, 1, 11), ["204"]
		)
		self.assertEqual(r2.booking_id, "THH-2026-00002")

	def test_098_restore_rejects_corrupt_json(self):
		with self.assertRaises(HopeValidationError):
			self.sys.restore_snapshot("fo1", "{not valid json")

	def test_099_full_end_to_end_hotel_lifecycle(self):
		# WA Inquiry -> HOLD -> Reminder -> Extend -> Confirm -> DP -> LUNAS
		inq = self._book(
			guest_name="Dewi Lestari",
			guest_phone="081311223344",
			room_numbers=["201", "202"],
			check_in_date=date(2026, 1, 3),
			check_out_date=date(2026, 1, 5),
			status="INQUIRY",
			payment_status="BELUM BAYAR",
		)
		self.sys.update_reservation_status("fo1", inq.booking_id, "HOLD")
		self.clock.advance(hours=23)
		self.assertEqual(len(self.sys.get_expiring_holds("fo1", within_hours=2)), 1)
		self.sys.decide_hold(
			"fo1", inq.booking_id, "EXTEND", new_hold_expires_at=self.clock.now() + timedelta(hours=12), reason="Tunggu transfer"
		)
		self.sys.update_payment_status("fo1", inq.booking_id, "DP")
		self.assertEqual(inq.status, "HOLD")
		self.sys.update_reservation_status("fo1", inq.booking_id, "CONFIRMED")
		self.sys.update_payment_status("fo1", inq.booking_id, "LUNAS")

		# Multi-room Check-in -> Room change -> Extend stay -> Check-out
		self.sys.check_in("fo1", inq.booking_id)
		self.sys.change_reservation_room("fo1", inq.booking_id, "202", "205", "AC berisik")
		self.sys.extend_reservation_stay("fo1", inq.booking_id, date(2026, 1, 6), "Extend 1 malam")
		self.sys.check_out("fo1", inq.booking_id)

		# HK reject -> re-clean approve for room 201; Maintenance -> DIRTY -> HK approve for room 202
		hk1 = self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 6), time(12, 0), time(12, 30), "Selesai", "Bersih", "Normal"
		)
		self.sys.verify_housekeeping_report("fo1", hk1.report_number, "Ditolak", "Belum Layak", "Handuk kurang")
		hk2 = self.sys.create_housekeeping_report(
			"fo1", "201", "Andi", date(2026, 1, 6), time(12, 40), time(12, 55), "Selesai", "Bersih", "Normal"
		)
		self.sys.verify_housekeeping_report("fo1", hk2.report_number, "Disetujui", "Layak Digunakan")

		mt = self.sys.create_maintenance_report("fo1", "202", date(2026, 1, 6), "AC", "Berisik", "FO", "Joko")
		self.sys.update_maintenance_report("fo1", mt.report_number, work_status="Selesai", completed_date=date(2026, 1, 6))
		self.sys.verify_maintenance_report("fo1", mt.report_number, "Disetujui", target_status="DIRTY")
		hk3 = self.sys.create_housekeeping_report(
			"fo1", "202", "Andi", date(2026, 1, 6), time(14, 0), time(14, 30), "Selesai", "Bersih", "Normal"
		)
		self.sys.verify_housekeeping_report("fo1", hk3.report_number, "Disetujui", "Layak Digunakan")

		# Room 205 cleaned & verified READY too
		hk4 = self.sys.create_housekeeping_report(
			"fo1", "205", "Andi", date(2026, 1, 6), time(14, 0), time(14, 30), "Selesai", "Bersih", "Normal"
		)
		self.sys.verify_housekeeping_report("fo1", hk4.report_number, "Disetujui", "Layak Digunakan")

		for rn in ("201", "202", "205"):
			self.assertEqual(self.sys.get_room("fo1", rn).physical_status, "READY")
		snap = self.sys.backup_snapshot("owner1")
		self.assertIn(inq.booking_id, snap)
		self._assert_no_money_keys(self.sys.get_dashboard("owner1", date(2026, 1, 6)))

	def test_100_randomized_200_operation_stress_test_all_invariants(self):
		rng = random.Random(20261231)
		room_list = sorted(self.sys.rooms.keys())
		last_hist_len = len(self.sys.room_status_history)

		for step in range(200):
			op = rng.choice(
				[
					"book",
					"book",
					"pay",
					"status",
					"hold_decide",
					"change_room",
					"extend",
					"check_in",
					"check_out",
					"hk_create",
					"hk_verify",
					"mt_create",
					"mt_update",
					"mt_verify",
				]
			)
			try:
				if op == "book":
					ci = date(2026, 1, 1) + timedelta(days=rng.randint(0, 20))
					co = ci + timedelta(days=rng.randint(1, 4))
					k = rng.choice([1, 1, 2])
					picked = rng.sample(room_list, k)
					st = rng.choice(["INQUIRY", "HOLD", "CONFIRMED"])
					pay = rng.choice(["BELUM BAYAR", "DP", "LUNAS"])
					self.sys.create_reservation(
						"fo1",
						f"Tamu {step}",
						f"0812{step:08d}",
						ci,
						co,
						picked,
						guest_count=k,
						status=st,
						payment_status=pay,
					)
				elif op == "pay" and self.sys.reservations:
					bid = rng.choice(list(self.sys.reservations.keys()))
					self.sys.update_payment_status("fo1", bid, rng.choice(["BELUM BAYAR", "DP", "LUNAS"]))
				elif op == "status" and self.sys.reservations:
					bid = rng.choice(list(self.sys.reservations.keys()))
					self.sys.update_reservation_status("fo1", bid, rng.choice(["HOLD", "CONFIRMED", "CANCELLED", "NO-SHOW"]))
				elif op == "hold_decide":
					holds = [r.booking_id for r in self.sys.reservations.values() if r.status == "HOLD"]
					if holds:
						bid = rng.choice(holds)
						dec = rng.choice(["EXTEND", "RELEASE"])
						self.sys.decide_hold(
							"fo1",
							bid,
							dec,
							new_hold_expires_at=self.clock.now() + timedelta(hours=12),
							reason=f"Stress step {step}",
						)
				elif op == "change_room" and self.sys.reservations:
					bid = rng.choice(list(self.sys.reservations.keys()))
					allocs = self.sys.get_reservation_rooms(bid)
					if allocs:
						self.sys.change_reservation_room(
							"fo1", bid, rng.choice(allocs).room_number, rng.choice(room_list), f"Move {step}"
						)
				elif op == "extend" and self.sys.reservations:
					bid = rng.choice(list(self.sys.reservations.keys()))
					res = self.sys.reservations[bid]
					self.sys.extend_reservation_stay(
						"fo1", bid, res.check_out_date + timedelta(days=rng.randint(1, 2)), f"Ext {step}"
					)
				elif op == "check_in":
					confs = [r.booking_id for r in self.sys.reservations.values() if r.status == "CONFIRMED"]
					if confs:
						self.sys.check_in("fo1", rng.choice(confs))
				elif op == "check_out":
					ins = [r.booking_id for r in self.sys.reservations.values() if r.status == "CHECKED-IN"]
					if ins:
						self.sys.check_out("fo1", rng.choice(ins))
				elif op == "hk_create":
					dirty = [r.room_number for r in self.sys.rooms.values() if r.physical_status == "DIRTY"]
					if dirty:
						self.sys.create_housekeeping_report(
							"fo1",
							rng.choice(dirty),
							"Andi",
							date(2026, 1, 5),
							time(8, 0),
							time(9, 0),
							rng.choice(["Selesai", "Belum Selesai"]),
							rng.choice(["Bersih", "Perlu Dibersihkan Ulang"]),
							rng.choice(["Normal", "Ada Kerusakan"]),
						)
				elif op == "hk_verify":
					pending = [
						r.report_number
						for r in self.sys.housekeeping_reports.values()
						if r.verification_status == "Menunggu Verifikasi"
					]
					if pending:
						dec = rng.choice(["Disetujui", "Ditolak"])
						self.sys.verify_housekeeping_report(
							"fo1",
							rng.choice(pending),
							dec,
							"Layak Digunakan" if dec == "Disetujui" else "Belum Layak",
							rejection_reason="Perlu ulang" if dec == "Ditolak" else "",
						)
				elif op == "mt_create":
					non_occ = [r.room_number for r in self.sys.rooms.values() if r.physical_status != "OCCUPIED"]
					if non_occ:
						self.sys.create_maintenance_report(
							"fo1", rng.choice(non_occ), date(2026, 1, 5), "AC", f"Cek {step}", "FO"
						)
				elif op == "mt_update":
					open_mt = [
						r.report_number
						for r in self.sys.maintenance_reports.values()
						if r.fo_verification == "Menunggu"
					]
					if open_mt:
						self.sys.update_maintenance_report(
							"fo1", rng.choice(open_mt), work_status=rng.choice(["Dalam Proses", "Selesai"])
						)
				elif op == "mt_verify":
					open_mt = [
						r.report_number
						for r in self.sys.maintenance_reports.values()
						if r.fo_verification == "Menunggu"
					]
					if open_mt:
						dec = rng.choice(["Disetujui", "Ditolak"])
						self.sys.verify_maintenance_report(
							"fo1",
							rng.choice(open_mt),
							dec,
							target_status=rng.choice(["READY", "DIRTY"]) if dec == "Disetujui" else None,
							rejection_reason="Belum beres" if dec == "Ditolak" else "",
						)
			except (HopeValidationError, HopeConflictError):
				# Expected rejections from guards; invariants below MUST still hold.
				pass

			# Invariant 1: always 78 rooms with valid physical statuses.
			self.assertEqual(len(self.sys.rooms), 78)
			for rm in self.sys.rooms.values():
				self.assertIn(rm.physical_status, VALID_PHYSICAL_STATUSES)

			# Invariant 2: zero double bookings across all rooms for blocking statuses.
			by_room: dict[str, list[tuple[date, date, str]]] = {}
			for rr in self.sys.reservation_rooms.values():
				res = self.sys.reservations[rr.booking_id]
				if res.status in INVENTORY_BLOCKING_STATUSES:
					by_room.setdefault(rr.room_number, []).append((res.check_in_date, res.check_out_date, res.booking_id))
			for rn, intervals in by_room.items():
				intervals.sort()
				for i in range(1, len(intervals)):
					prev_ci, prev_co, prev_id = intervals[i - 1]
					cur_ci, cur_co, cur_id = intervals[i]
					self.assertGreaterEqual(
						cur_ci,
						prev_co,
						f"Double booking on room {rn}: {prev_id} ({prev_ci}..{prev_co}) vs {cur_id} ({cur_ci}..{cur_co})",
					)

			# Invariant 3: OCCUPIED rooms match CHECKED-IN reservation rooms 1-to-1.
			checked_in_rooms: list[str] = []
			for res in self.sys.reservations.values():
				if res.status == "CHECKED-IN":
					for rr in self.sys.get_reservation_rooms(res.booking_id):
						checked_in_rooms.append(rr.room_number)
			self.assertEqual(len(checked_in_rooms), len(set(checked_in_rooms)))
			occupied_rooms = sorted(rn for rn, rm in self.sys.rooms.items() if rm.physical_status == "OCCUPIED")
			self.assertEqual(sorted(checked_in_rooms), occupied_rooms)

			# Invariant 4: room status history only grows monotonically.
			cur_hist_len = len(self.sys.room_status_history)
			self.assertGreaterEqual(cur_hist_len, last_hist_len)
			last_hist_len = cur_hist_len

		# Invariant 5: zero forbidden money keys in dashboard & occupancy report.
		self._assert_no_money_keys(self.sys.get_dashboard("owner1", date(2026, 1, 5)))
		self._assert_no_money_keys(self.sys.report_occupancy("owner1", date(2026, 1, 1), date(2026, 1, 31)))


if __name__ == "__main__":
	unittest.main()
