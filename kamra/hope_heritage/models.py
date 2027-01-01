"""Domain models, constants, exceptions, and master-data validators for
The Hope Heritage — Sistem Reservasi & Monitoring Kamar.

Strictly follows the Master Requirement Document:
- Zero-finance operational scope (no prices, DP amounts, totals, revenue, HPP, profit).
- Payment status is strictly BELUM BAYAR / DP / LUNAS.
- Official Master Room schema has 78 rooms identified by room_number
  (no room_id, no price, no active/inactive flag).
- RoomStatusHistory and AuditLogEntry are frozen (immutable).
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, time
from typing import Any

# ---------------------------------------------------------------------------
# Exceptions
# ---------------------------------------------------------------------------


class HopeError(Exception):
	"""Base exception for all The Hope Heritage operational rule failures."""


class HopeValidationError(HopeError):
	"""Raised when input data or business rules are invalid."""


class HopePermissionError(HopeError):
	"""Raised when a user lacks permission for an action."""


class HopeConflictError(HopeError):
	"""Raised when room availability or booking conflicts occur."""


class HopeImmutabilityError(HopeError):
	"""Raised when code tries to alter or delete immutable history/audit records."""


# ---------------------------------------------------------------------------
# Constants / Enums (Bab 4, 5, 6, 7, 9, 12, 13)
# ---------------------------------------------------------------------------

VALID_BUILDINGS: tuple[str, ...] = ("Barat", "Timur")
VALID_FLOORS: tuple[int, ...] = (1, 2, 3)
VALID_VIEWS: tuple[str, ...] = ("Pool", "Garden")
VALID_ROOM_TYPES: tuple[str, ...] = (
	"Luxury Exclusive",
	"Luxury Reguler",
	"Standar Exclusive",
	"Standar Reguler",
)

VALID_PHYSICAL_STATUSES: tuple[str, ...] = ("READY", "DIRTY", "OCCUPIED", "MAINTENANCE")
VALID_RESERVATION_STATUSES: tuple[str, ...] = (
	"INQUIRY",
	"HOLD",
	"CONFIRMED",
	"CHECKED-IN",
	"CHECKED-OUT",
	"CANCELLED",
	"NO-SHOW",
)
INVENTORY_BLOCKING_STATUSES: frozenset[str] = frozenset({"HOLD", "CONFIRMED", "CHECKED-IN"})
TERMINAL_RESERVATION_STATUSES: frozenset[str] = frozenset({"CHECKED-OUT", "CANCELLED", "NO-SHOW"})

VALID_PAYMENT_STATUSES: tuple[str, ...] = ("BELUM BAYAR", "DP", "LUNAS")
VALID_ROLES: tuple[str, ...] = ("FRONT_OFFICE", "HOUSEKEEPING", "MAINTENANCE", "OWNER")
ALLOWED_BOOKING_SOURCE = "WHATSAPP"

# Bab 4.1 & 21: fields explicitly prohibited in master rooms and financial scope.
FORBIDDEN_ROOM_FIELDS: frozenset[str] = frozenset(
	{
		"room_id",
		"id_kamar",
		"price",
		"harga_kamar",
		"rate",
		"is_active",
		"status_aktif",
		"active",
		"disabled",
	}
)

FORBIDDEN_MONEY_FIELDS: frozenset[str] = frozenset(
	{
		"price",
		"room_price",
		"harga_kamar",
		"rate",
		"dp_amount",
		"nominal_dp",
		"paid_amount",
		"nominal_pelunasan",
		"total_amount",
		"amount",
		"revenue",
		"pendapatan",
		"hpp",
		"profit",
		"laba",
	}
)

# Bab 4 & 4.2: exact official 78-room summary distribution.
OFFICIAL_MASTER_SUMMARY: dict[str, Any] = {
	"total": 78,
	"buildings": {"Timur": 38, "Barat": 40},
	"room_types": {
		"Standar Reguler": 58,
		"Standar Exclusive": 3,
		"Luxury Reguler": 4,
		"Luxury Exclusive": 13,
	},
	"views": {"Pool": 30, "Garden": 48},
	"floors": {1: 19, 2: 34, 3: 25},
}

REQUIRED_ROOM_FIELDS: frozenset[str] = frozenset(
	{"room_number", "building", "floor", "view", "room_type"}
)
ALLOWED_ROOM_FIELDS: frozenset[str] = REQUIRED_ROOM_FIELDS | {"physical_status"}

# Bab 12.2: Housekeeping report choices.
HK_WORK_RESULTS: tuple[str, ...] = ("Selesai", "Belum Selesai")
HK_CLEANLINESS: tuple[str, ...] = ("Bersih", "Perlu Dibersihkan Ulang")
HK_FACILITY: tuple[str, ...] = ("Normal", "Ada Kerusakan")
HK_VERIFICATION: tuple[str, ...] = ("Menunggu Verifikasi", "Disetujui", "Ditolak")
HK_INSPECTION: tuple[str, ...] = ("Layak Digunakan", "Belum Layak")

# Bab 13: Maintenance report choices.
MT_WORK_STATUSES: tuple[str, ...] = ("Belum Dikerjakan", "Dalam Proses", "Selesai")
MT_VERIFICATION: tuple[str, ...] = ("Menunggu", "Disetujui", "Ditolak")
MT_APPROVED_TARGETS: tuple[str, ...] = ("READY", "DIRTY")

# Bab 6.3: HOLD decisions (manual by FO only; no auto-confirm / auto-release).
HOLD_DECISIONS: tuple[str, ...] = ("EXTEND", "RELEASE")

# Allowed direct reservation status transitions via update_reservation_status.
# CHECKED-IN and CHECKED-OUT must go through check_in() and check_out().
ALLOWED_STATUS_TRANSITIONS: dict[str, frozenset[str]] = {
	"INQUIRY": frozenset({"HOLD", "CONFIRMED", "CANCELLED"}),
	"HOLD": frozenset({"CONFIRMED", "CANCELLED"}),
	"CONFIRMED": frozenset({"CANCELLED", "NO-SHOW"}),
	"CHECKED-IN": frozenset(),
	"CHECKED-OUT": frozenset(),
	"CANCELLED": frozenset(),
	"NO-SHOW": frozenset(),
}

# ---------------------------------------------------------------------------
# Dataclasses (Tables in Bab 16)
# ---------------------------------------------------------------------------


@dataclass
class UserAccount:
	username: str
	full_name: str
	role: str


@dataclass
class MasterRoom:
	room_number: str
	building: str
	floor: int
	view: str
	room_type: str
	physical_status: str = "READY"


@dataclass
class MasterGuest:
	guest_id: str
	full_name: str
	phone: str
	id_number: str = ""


@dataclass
class Reservation:
	booking_id: str
	guest_id: str
	check_in_date: date
	check_out_date: date
	guest_count: int
	status: str
	payment_status: str
	source: str
	notes: str
	hold_expires_at: datetime | None
	created_at: datetime
	created_by: str
	checked_in_at: datetime | None = None
	checked_in_by: str | None = None
	checked_out_at: datetime | None = None
	checked_out_by: str | None = None


@dataclass
class ReservationRoom:
	allocation_id: str
	booking_id: str
	room_number: str
	room_type: str


@dataclass
class HousekeepingReport:
	report_number: str
	room_number: str
	staff_name: str
	cleaning_date: date
	start_time: time
	end_time: time
	work_result: str
	cleanliness_condition: str
	facility_condition: str
	notes: str
	verification_status: str
	received_at: datetime
	fo_verifier: str | None = None
	verified_at: datetime | None = None
	inspection_result: str | None = None
	rejection_reason: str = ""


@dataclass
class MaintenanceReport:
	report_number: str
	room_number: str
	report_date: date
	damage_type: str
	damage_description: str
	reporter: str
	pic_maintenance: str
	work_status: str
	completed_date: date | None
	repair_result: str
	fo_verification: str
	fo_verifier: str | None = None
	verified_at: datetime | None = None
	target_status: str | None = None
	rejection_reason: str = ""


@dataclass(frozen=True)
class RoomStatusHistory:
	history_id: str
	timestamp: datetime
	room_number: str
	old_status: str
	new_status: str
	user: str
	reason: str
	reference_id: str


@dataclass(frozen=True)
class AuditLogEntry:
	log_id: str
	timestamp: datetime
	user: str
	action: str
	entity_type: str
	entity_id: str
	details: str


# ---------------------------------------------------------------------------
# Validation Helpers
# ---------------------------------------------------------------------------


def normalize_phone(phone: str) -> str:
	"""Extract digits only for consistent guest lookup/dedup."""
	return "".join(ch for ch in (phone or "") if ch.isdigit())


def check_no_forbidden_fields(data: Mapping[str, Any] | None, forbidden: frozenset[str], context: str) -> None:
	"""Reject prohibited keys (money fields or forbidden room columns)."""
	if not data:
		return
	lower_keys = {str(k).strip().lower() for k in data.keys()}
	found = sorted(lower_keys & forbidden)
	if found:
		raise HopeValidationError(
			f"Field terlarang ditemukan pada {context}: {', '.join(found)}."
		)


def validate_room_dict(room_data: Mapping[str, Any]) -> MasterRoom:
	"""Validate one room record against Bab 4.1 schema rules."""
	if not isinstance(room_data, Mapping):
		raise HopeValidationError("Data kamar harus berupa dictionary.")

	check_no_forbidden_fields(room_data, FORBIDDEN_ROOM_FIELDS, "Master Room")

	extra = sorted(set(room_data.keys()) - ALLOWED_ROOM_FIELDS)
	if extra:
		raise HopeValidationError(
			f"Kolom tidak dikenal pada Master Room: {', '.join(extra)}."
		)

	missing = sorted(REQUIRED_ROOM_FIELDS - set(room_data.keys()))
	if missing:
		raise HopeValidationError(
			f"Field wajib Master Room tidak lengkap: {', '.join(missing)}."
		)

	room_number = str(room_data["room_number"]).strip()
	if not room_number:
		raise HopeValidationError("Nomor kamar wajib diisi dan tidak boleh kosong.")

	building = str(room_data["building"]).strip()
	if building not in VALID_BUILDINGS:
		raise HopeValidationError(
			f"Gedung tidak valid untuk kamar {room_number}: {building}. Harus Barat atau Timur."
		)

	raw_floor = room_data["floor"]
	if isinstance(raw_floor, bool):
		raise HopeValidationError(f"Lantai tidak valid untuk kamar {room_number}: {raw_floor}.")
	try:
		floor = int(raw_floor)
	except (TypeError, ValueError):
		raise HopeValidationError(f"Lantai harus angka 1/2/3 untuk kamar {room_number}.")
	if floor not in VALID_FLOORS or str(raw_floor).strip() != str(floor):
		raise HopeValidationError(
			f"Lantai tidak valid untuk kamar {room_number}: {raw_floor}. Harus 1, 2, atau 3."
		)

	view = str(room_data["view"]).strip()
	if view not in VALID_VIEWS:
		raise HopeValidationError(
			f"View tidak valid untuk kamar {room_number}: {view}. Harus Pool atau Garden."
		)

	room_type = str(room_data["room_type"]).strip()
	if room_type not in VALID_ROOM_TYPES:
		raise HopeValidationError(
			f"Tipe kamar tidak valid untuk kamar {room_number}: {room_type}."
		)

	physical_status = str(room_data.get("physical_status", "READY")).strip()
	if physical_status not in VALID_PHYSICAL_STATUSES:
		raise HopeValidationError(
			f"Status fisik tidak valid untuk kamar {room_number}: {physical_status}."
		)

	return MasterRoom(
		room_number=room_number,
		building=building,
		floor=floor,
		view=view,
		room_type=room_type,
		physical_status=physical_status,
	)


def validate_official_master_rooms(room_dicts: Sequence[Mapping[str, Any]]) -> list[MasterRoom]:
	"""Validate the full official 78-room master data list and summary counts (Bab 4 & 4.2)."""
	if not isinstance(room_dicts, Sequence) or isinstance(room_dicts, (str, bytes)):
		raise HopeValidationError("Daftar master kamar harus berupa sequence.")

	rooms: list[MasterRoom] = []
	seen_numbers: set[str] = set()
	for entry in room_dicts:
		room = validate_room_dict(entry)
		if room.room_number in seen_numbers:
			raise HopeValidationError(
				f"Nomor kamar duplikat ditemukan: {room.room_number}."
			)
		seen_numbers.add(room.room_number)
		rooms.append(room)

	expected_total = OFFICIAL_MASTER_SUMMARY["total"]
	if len(rooms) != expected_total:
		raise HopeValidationError(
			f"Jumlah kamar resmi harus {expected_total}, diterima {len(rooms)}."
		)

	b_counts = dict(Counter(r.building for r in rooms))
	if b_counts != OFFICIAL_MASTER_SUMMARY["buildings"]:
		raise HopeValidationError(
			f"Distribusi gedung tidak sesuai: {b_counts}, harus {OFFICIAL_MASTER_SUMMARY['buildings']}."
		)

	t_counts = dict(Counter(r.room_type for r in rooms))
	if t_counts != OFFICIAL_MASTER_SUMMARY["room_types"]:
		raise HopeValidationError(
			f"Distribusi tipe kamar tidak sesuai: {t_counts}, harus {OFFICIAL_MASTER_SUMMARY['room_types']}."
		)

	v_counts = dict(Counter(r.view for r in rooms))
	if v_counts != OFFICIAL_MASTER_SUMMARY["views"]:
		raise HopeValidationError(
			f"Distribusi view tidak sesuai: {v_counts}, harus {OFFICIAL_MASTER_SUMMARY['views']}."
		)

	f_counts = dict(Counter(r.floor for r in rooms))
	if f_counts != OFFICIAL_MASTER_SUMMARY["floors"]:
		raise HopeValidationError(
			f"Distribusi lantai tidak sesuai: {f_counts}, harus {OFFICIAL_MASTER_SUMMARY['floors']}."
		)

	return rooms
