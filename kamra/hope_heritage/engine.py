"""Centralized operational engine for The Hope Heritage — Sistem Reservasi & Monitoring Kamar.

Every mutation goes through one governed write path with:
- strict role-based authorization (FO-centric),
- atomic validation before any state change,
- zero-finance scope enforcement,
- immutable RoomStatusHistory & AuditLogEntry recording.
"""

from __future__ import annotations

import calendar
import csv
import html
import io
import json
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from datetime import date, datetime, time, timedelta
from typing import Any

from .models import (
	ALLOWED_BOOKING_SOURCE,
	ALLOWED_STATUS_TRANSITIONS,
	FORBIDDEN_MONEY_FIELDS,
	HK_CLEANLINESS,
	HK_FACILITY,
	HK_INSPECTION,
	HK_VERIFICATION,
	HK_WORK_RESULTS,
	HOLD_DECISIONS,
	INVENTORY_BLOCKING_STATUSES,
	MT_APPROVED_TARGETS,
	MT_WORK_STATUSES,
	OFFICIAL_MASTER_SUMMARY,
	VALID_BUILDINGS,
	VALID_FLOORS,
	VALID_PAYMENT_STATUSES,
	VALID_PHYSICAL_STATUSES,
	VALID_RESERVATION_STATUSES,
	VALID_ROLES,
	VALID_ROOM_TYPES,
	VALID_VIEWS,
	AuditLogEntry,
	HopeConflictError,
	HopeImmutabilityError,
	HopePermissionError,
	HopeValidationError,
	HousekeepingReport,
	MaintenanceReport,
	MasterGuest,
	MasterRoom,
	Reservation,
	ReservationRoom,
	RoomStatusHistory,
	UserAccount,
	check_no_forbidden_fields,
	normalize_phone,
	validate_official_master_rooms,
	validate_room_dict,
)

_CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _safe_csv_cell(value: Any) -> str:
	text = "" if value is None else str(value)
	if text.startswith(_CSV_FORMULA_PREFIXES):
		return "'" + text
	return text


def _as_date(value: date | str, field_name: str) -> date:
	if isinstance(value, datetime):
		return value.date()
	if isinstance(value, date):
		return value
	if isinstance(value, str):
		try:
			return date.fromisoformat(value)
		except ValueError as exc:
			raise HopeValidationError(f"Format tanggal tidak valid untuk {field_name}: {value}.") from exc
	raise HopeValidationError(f"Tipe tanggal tidak valid untuk {field_name}: {value!r}.")


def _as_datetime(value: datetime | str | None, field_name: str) -> datetime | None:
	if value is None:
		return None
	if isinstance(value, datetime):
		return value
	if isinstance(value, str):
		try:
			return datetime.fromisoformat(value)
		except ValueError as exc:
			raise HopeValidationError(f"Format waktu tidak valid untuk {field_name}: {value}.") from exc
	raise HopeValidationError(f"Tipe waktu tidak valid untuk {field_name}: {value!r}.")


def _as_time(value: time | str, field_name: str) -> time:
	if isinstance(value, time):
		return value
	if isinstance(value, str):
		try:
			return time.fromisoformat(value)
		except ValueError as exc:
			raise HopeValidationError(f"Format jam tidak valid untuk {field_name}: {value}.") from exc
	raise HopeValidationError(f"Tipe jam tidak valid untuk {field_name}: {value!r}.")


class HopeHeritageSystem:
	"""Single-database operational engine for The Hope Heritage (78 rooms)."""

	def __init__(
		self,
		default_hold_hours: int = 24,
		now_fn: Callable[[], datetime] | None = None,
	) -> None:
		if default_hold_hours <= 0:
			raise HopeValidationError("default_hold_hours harus lebih besar dari 0.")
		self.default_hold_hours = int(default_hold_hours)
		self._now_fn = now_fn or datetime.now

		self.users: dict[str, UserAccount] = {}
		self.rooms: dict[str, MasterRoom] = {}
		self.guests: dict[str, MasterGuest] = {}
		self.reservations: dict[str, Reservation] = {}
		self.reservation_rooms: dict[str, ReservationRoom] = {}
		self.housekeeping_reports: dict[str, HousekeepingReport] = {}
		self.maintenance_reports: dict[str, MaintenanceReport] = {}

		self._room_status_history: list[RoomStatusHistory] = []
		self._audit_logs: list[AuditLogEntry] = []

		self._seq_guest = 0
		self._seq_booking = 0
		self._seq_alloc = 0
		self._seq_hk = 0
		self._seq_mt = 0
		self._seq_hist = 0
		self._seq_audit = 0

	# ------------------------------------------------------------------
	# Time, Auth, Sequence & Immutable Logs
	# ------------------------------------------------------------------

	def _now(self) -> datetime:
		return self._now_fn()

	def _require_role(self, actor: str, allowed_roles: Sequence[str] | frozenset[str] | set[str]) -> UserAccount:
		user = self.users.get(actor)
		if user is None:
			raise HopePermissionError(f"Pengguna tidak terdaftar: {actor}.")
		if user.role not in allowed_roles:
			raise HopePermissionError(
				f"Pengguna '{actor}' ({user.role}) tidak memiliki izin untuk aksi ini."
			)
		return user

	def _next_guest_id(self) -> str:
		self._seq_guest += 1
		return f"GST-{self._seq_guest:05d}"

	def _next_booking_id(self, year: int) -> str:
		self._seq_booking += 1
		return f"THH-{year}-{self._seq_booking:05d}"

	def _next_alloc_id(self) -> str:
		self._seq_alloc += 1
		return f"AL-{self._seq_alloc:06d}"

	def _next_hk_id(self, year: int) -> str:
		self._seq_hk += 1
		return f"HK-{year}-{self._seq_hk:05d}"

	def _next_mt_id(self, year: int) -> str:
		self._seq_mt += 1
		return f"MT-{year}-{self._seq_mt:05d}"

	def _record_room_history(
		self,
		room_number: str,
		old_status: str,
		new_status: str,
		user: str,
		reason: str,
		reference_id: str = "",
	) -> RoomStatusHistory:
		self._seq_hist += 1
		entry = RoomStatusHistory(
			history_id=f"RH-{self._seq_hist:06d}",
			timestamp=self._now(),
			room_number=room_number,
			old_status=old_status,
			new_status=new_status,
			user=user,
			reason=reason,
			reference_id=reference_id,
		)
		self._room_status_history.append(entry)
		return entry

	def _record_audit(
		self,
		user: str,
		action: str,
		entity_type: str,
		entity_id: str,
		details: str = "",
	) -> AuditLogEntry:
		self._seq_audit += 1
		entry = AuditLogEntry(
			log_id=f"AL-{self._seq_audit:06d}",
			timestamp=self._now(),
			user=user,
			action=action,
			entity_type=entity_type,
			entity_id=entity_id,
			details=details,
		)
		self._audit_logs.append(entry)
		return entry

	@property
	def room_status_history(self) -> tuple[RoomStatusHistory, ...]:
		"""Read-only snapshot of immutable room status history."""
		return tuple(self._room_status_history)

	@property
	def audit_logs(self) -> tuple[AuditLogEntry, ...]:
		"""Read-only snapshot of immutable user audit logs."""
		return tuple(self._audit_logs)

	def get_room_status_history(
		self,
		actor: str,
		room_number: str | None = None,
	) -> tuple[RoomStatusHistory, ...]:
		self._require_role(actor, ("FRONT_OFFICE", "OWNER"))
		if room_number is not None:
			return tuple(h for h in self._room_status_history if h.room_number == room_number)
		return tuple(self._room_status_history)

	def get_audit_logs(
		self,
		actor: str,
		entity_type: str | None = None,
		entity_id: str | None = None,
	) -> tuple[AuditLogEntry, ...]:
		self._require_role(actor, ("FRONT_OFFICE", "OWNER"))
		return tuple(
			a
			for a in self._audit_logs
			if (entity_type is None or a.entity_type == entity_type)
			and (entity_id is None or a.entity_id == entity_id)
		)

	def delete_room_status_history(self, actor: str, history_id: str) -> None:
		"""Always forbidden: Bab 14 states history must never be deleted."""
		raise HopeImmutabilityError(
			f"Riwayat aktivitas kamar '{history_id}' bersifat permanen dan tidak boleh dihapus."
		)

	def modify_room_status_history(self, actor: str, history_id: str, **changes: Any) -> None:
		"""Always forbidden: Bab 14 states history must never be modified."""
		raise HopeImmutabilityError(
			f"Riwayat aktivitas kamar '{history_id}' bersifat permanen dan tidak boleh diubah."
		)

	# ------------------------------------------------------------------
	# Users & Master Rooms (Bab 4 & 5)
	# ------------------------------------------------------------------

	def register_user(self, username: str, full_name: str, role: str) -> UserAccount:
		username = (username or "").strip()
		full_name = (full_name or "").strip()
		if not username or not full_name:
			raise HopeValidationError("Username dan nama lengkap pengguna wajib diisi.")
		if role not in VALID_ROLES:
			raise HopeValidationError(f"Role tidak valid: {role}.")
		if username in self.users:
			raise HopeValidationError(f"Username sudah terdaftar: {username}.")
		account = UserAccount(username=username, full_name=full_name, role=role)
		self.users[username] = account
		return account

	def load_official_master_rooms(
		self,
		actor: str,
		room_dicts: Sequence[Mapping[str, Any]],
		official_update: bool = False,
	) -> list[MasterRoom]:
		"""Load the official 78-room master data after full schema & distribution checks."""
		self._require_role(actor, ("FRONT_OFFICE",))
		if not official_update:
			raise HopeValidationError(
				"Master kamar hanya boleh dimuat dengan pembaruan resmi (official_update=True)."
			)
		validated = validate_official_master_rooms(room_dicts)
		self.rooms = {r.room_number: r for r in validated}
		self._record_audit(
			actor,
			"LOAD_MASTER_ROOMS",
			"MasterRoom",
			"ALL-78",
			f"Memuat {len(validated)} kamar resmi.",
		)
		return validated

	def add_or_modify_room(
		self,
		actor: str,
		room_data: Mapping[str, Any],
		official_update: bool = False,
	) -> MasterRoom:
		"""Add or modify a master room; strictly blocked without official_update=True (Bab 4 & 21)."""
		self._require_role(actor, ("FRONT_OFFICE",))
		if not official_update:
			raise HopeValidationError(
				"Tidak boleh menambah atau mengubah master kamar tanpa pembaruan resmi manajemen."
			)
		room = validate_room_dict(room_data)
		exists = room.room_number in self.rooms
		self.rooms[room.room_number] = room
		self._record_audit(
			actor,
			"UPDATE_MASTER_ROOM" if exists else "ADD_MASTER_ROOM",
			"MasterRoom",
			room.room_number,
			f"Pembaruan resmi kamar {room.room_number}.",
		)
		return room

	def get_room(self, actor: str, room_number: str) -> MasterRoom:
		self._require_role(actor, VALID_ROLES)
		room = self.rooms.get(room_number)
		if room is None:
			raise HopeValidationError(f"Nomor kamar tidak ditemukan: {room_number}.")
		return room

	def list_rooms(
		self,
		actor: str,
		building: str | None = None,
		floor: int | None = None,
		room_type: str | None = None,
		view: str | None = None,
		room_number: str | None = None,
		physical_status: str | None = None,
	) -> list[MasterRoom]:
		self._require_role(actor, VALID_ROLES)
		if building is not None and building not in VALID_BUILDINGS:
			raise HopeValidationError(f"Filter gedung tidak valid: {building}.")
		if floor is not None and floor not in VALID_FLOORS:
			raise HopeValidationError(f"Filter lantai tidak valid: {floor}.")
		if room_type is not None and room_type not in VALID_ROOM_TYPES:
			raise HopeValidationError(f"Filter tipe kamar tidak valid: {room_type}.")
		if view is not None and view not in VALID_VIEWS:
			raise HopeValidationError(f"Filter view tidak valid: {view}.")
		if physical_status is not None and physical_status not in VALID_PHYSICAL_STATUSES:
			raise HopeValidationError(f"Filter status fisik tidak valid: {physical_status}.")

		needle = room_number.strip().lower() if room_number else None
		result = [
			r
			for r in self.rooms.values()
			if (building is None or r.building == building)
			and (floor is None or r.floor == floor)
			and (room_type is None or r.room_type == room_type)
			and (view is None or r.view == view)
			and (physical_status is None or r.physical_status == physical_status)
			and (needle is None or needle in r.room_number.lower())
		]
		return sorted(result, key=lambda r: (r.building, r.floor, r.room_number))

	def set_room_physical_status(
		self,
		actor: str,
		room_number: str,
		new_status: str,
		reason: str = "",
	) -> MasterRoom:
		"""Controlled status update guard.

		- Only FRONT_OFFICE may call.
		- READY is NEVER allowed directly (must come from HK/Maintenance FO verification).
		- OCCUPIED is NEVER allowed directly (must come from check_in / room change).
		- Occupied rooms cannot be overwritten directly (must check out or change room).
		"""
		self._require_role(actor, ("FRONT_OFFICE",))
		room = self.get_room(actor, room_number)
		if new_status not in VALID_PHYSICAL_STATUSES:
			raise HopeValidationError(f"Status fisik tidak valid: {new_status}.")
		if new_status == "READY":
			raise HopeValidationError(
				"Kamar tidak dapat diubah menjadi READY secara langsung; wajib melalui verifikasi FO "
				"atas laporan Housekeeping atau Maintenance."
			)
		if new_status == "OCCUPIED":
			raise HopeValidationError(
				"Kamar tidak dapat diubah menjadi OCCUPIED secara langsung; wajib melalui proses check-in."
			)
		if room.physical_status == "OCCUPIED":
			raise HopeValidationError(
				f"Kamar {room_number} sedang OCCUPIED; proses check-out atau pindah kamar terlebih dahulu."
			)
		reason = (reason or "").strip()
		if not reason:
			raise HopeValidationError("Alasan perubahan status kamar wajib diisi.")

		old_status = room.physical_status
		room.physical_status = new_status
		self._record_room_history(room_number, old_status, new_status, actor, reason)
		self._record_audit(
			actor,
			"SET_ROOM_STATUS",
			"MasterRoom",
			room_number,
			f"{old_status} -> {new_status}: {reason}",
		)
		return room

	# ------------------------------------------------------------------
	# Guests (Bab 6.2 & 18)
	# ------------------------------------------------------------------

	def create_or_get_guest(
		self,
		actor: str,
		full_name: str,
		phone: str,
		id_number: str = "",
	) -> MasterGuest:
		self._require_role(actor, ("FRONT_OFFICE",))
		full_name = (full_name or "").strip()
		phone = (phone or "").strip()
		id_number = (id_number or "").strip()
		if not full_name:
			raise HopeValidationError("Nama tamu wajib diisi.")
		norm_phone = normalize_phone(phone)
		if not norm_phone:
			raise HopeValidationError("Nomor HP tamu wajib diisi dan harus mengandung digit angka.")

		for existing in self.guests.values():
			if normalize_phone(existing.phone) == norm_phone:
				if id_number and not existing.id_number:
					existing.id_number = id_number
				return existing

		guest_id = self._next_guest_id()
		guest = MasterGuest(guest_id=guest_id, full_name=full_name, phone=phone, id_number=id_number)
		self.guests[guest_id] = guest
		self._record_audit(actor, "CREATE_GUEST", "MasterGuest", guest_id, f"{full_name} ({phone})")
		return guest

	def search_guests(self, actor: str, query: str) -> list[MasterGuest]:
		self._require_role(actor, ("FRONT_OFFICE", "OWNER"))
		q = (query or "").strip().lower()
		q_digits = normalize_phone(query)
		if not q:
			return list(self.guests.values())
		out: list[MasterGuest] = []
		for g in self.guests.values():
			if q in g.full_name.lower() or (q_digits and q_digits in normalize_phone(g.phone)):
				out.append(g)
		return out

	# ------------------------------------------------------------------
	# Reservations & Availability (Bab 6, 7, 8, 17)
	# ------------------------------------------------------------------

	def _get_reservation(self, booking_id: str) -> Reservation:
		res = self.reservations.get(booking_id)
		if res is None:
			raise HopeValidationError(f"Booking ID tidak ditemukan: {booking_id}.")
		return res

	def get_reservation_rooms(self, booking_id: str) -> list[ReservationRoom]:
		return [rr for rr in self.reservation_rooms.values() if rr.booking_id == booking_id]

	def _find_conflicts(
		self,
		room_number: str,
		check_in_date: date,
		check_out_date: date,
		exclude_booking_id: str | None = None,
	) -> list[Reservation]:
		conflicts: list[Reservation] = []
		for rr in self.reservation_rooms.values():
			if rr.room_number != room_number:
				continue
			if exclude_booking_id and rr.booking_id == exclude_booking_id:
				continue
			res = self.reservations[rr.booking_id]
			if res.status not in INVENTORY_BLOCKING_STATUSES:
				continue
			# Half-open [check_in, check_out): checkout day is NOT a stay night.
			if check_in_date < res.check_out_date and check_out_date > res.check_in_date:
				conflicts.append(res)
		return conflicts

	def is_room_available(
		self,
		room_number: str,
		check_in_date: date | str,
		check_out_date: date | str,
		exclude_booking_id: str | None = None,
	) -> bool:
		if room_number not in self.rooms:
			raise HopeValidationError(f"Nomor kamar tidak ditemukan: {room_number}.")
		ci = _as_date(check_in_date, "check_in_date")
		co = _as_date(check_out_date, "check_out_date")
		if co <= ci:
			raise HopeValidationError("Tanggal check-out harus setelah tanggal check-in.")
		return not self._find_conflicts(room_number, ci, co, exclude_booking_id=exclude_booking_id)

	def create_reservation(
		self,
		actor: str,
		guest_name: str,
		guest_phone: str,
		check_in_date: date | str,
		check_out_date: date | str,
		room_numbers: Sequence[str],
		guest_id_number: str = "",
		guest_count: int = 1,
		source: str = ALLOWED_BOOKING_SOURCE,
		status: str = "CONFIRMED",
		payment_status: str = "BELUM BAYAR",
		notes: str = "",
		hold_expires_at: datetime | str | None = None,
		extra_fields: Mapping[str, Any] | None = None,
	) -> Reservation:
		"""Create a WhatsApp reservation supporting 1+ rooms under one Booking ID (atomic)."""
		self._require_role(actor, ("FRONT_OFFICE",))
		check_no_forbidden_fields(extra_fields, FORBIDDEN_MONEY_FIELDS, "Reservation")

		if str(source).strip().upper() != ALLOWED_BOOKING_SOURCE:
			raise HopeValidationError(
				f"Sumber reservasi tidak valid: {source}. Pada tahap awal hanya WHATSAPP yang diperbolehkan."
			)
		if status not in VALID_RESERVATION_STATUSES or status in ("CHECKED-IN", "CHECKED-OUT"):
			raise HopeValidationError(
				f"Status awal reservasi tidak valid: {status}. Gunakan INQUIRY, HOLD, atau CONFIRMED."
			)
		if status in ("CANCELLED", "NO-SHOW"):
			raise HopeValidationError(
				f"Reservasi baru tidak dapat langsung berstatus {status}."
			)
		if payment_status not in VALID_PAYMENT_STATUSES:
			raise HopeValidationError(
				f"Status pembayaran tidak valid: {payment_status}. Harus BELUM BAYAR, DP, atau LUNAS."
			)

		ci = _as_date(check_in_date, "check_in_date")
		co = _as_date(check_out_date, "check_out_date")
		if co <= ci:
			raise HopeValidationError("Tanggal check-out harus setelah tanggal check-in.")
		if not isinstance(guest_count, int) or isinstance(guest_count, bool) or guest_count < 1:
			raise HopeValidationError("Jumlah tamu harus bilangan bulat minimal 1.")

		if not room_numbers or isinstance(room_numbers, (str, bytes)):
			raise HopeValidationError("Minimal 1 kamar harus dipilih untuk reservasi.")

		normalized_rooms = [str(rn).strip() for rn in room_numbers]
		if any(not rn for rn in normalized_rooms):
			raise HopeValidationError("Nomor kamar dalam reservasi tidak boleh kosong.")
		if len(set(normalized_rooms)) != len(normalized_rooms):
			raise HopeValidationError("Nomor kamar tidak boleh duplikat dalam satu Booking ID.")

		# Validate all rooms exist before creating guest or reservation (atomic).
		for rn in normalized_rooms:
			if rn not in self.rooms:
				raise HopeValidationError(f"Nomor kamar tidak ditemukan: {rn}.")

		# Validate availability for ALL rooms when status blocks inventory.
		if status in INVENTORY_BLOCKING_STATUSES:
			for rn in normalized_rooms:
				conflicts = self._find_conflicts(rn, ci, co)
				if conflicts:
					c_ids = ", ".join(c.booking_id for c in conflicts)
					raise HopeConflictError(
						f"Kamar {rn} sudah terpakai pada tanggal {ci} s/d {co} (bentrok dengan {c_ids})."
					)

		now = self._now()
		expires_dt = _as_datetime(hold_expires_at, "hold_expires_at")
		if status == "HOLD":
			if expires_dt is None:
				expires_dt = now + timedelta(hours=self.default_hold_hours)
			elif expires_dt <= now:
				raise HopeValidationError("Waktu berakhir HOLD harus di masa depan.")
		else:
			expires_dt = None

		# All validation passed -> persist atomically.
		guest = self.create_or_get_guest(actor, guest_name, guest_phone, id_number=guest_id_number)
		booking_id = self._next_booking_id(ci.year)
		reservation = Reservation(
			booking_id=booking_id,
			guest_id=guest.guest_id,
			check_in_date=ci,
			check_out_date=co,
			guest_count=guest_count,
			status=status,
			payment_status=payment_status,
			source=ALLOWED_BOOKING_SOURCE,
			notes=(notes or "").strip(),
			hold_expires_at=expires_dt,
			created_at=now,
			created_by=actor,
		)
		self.reservations[booking_id] = reservation
		for rn in normalized_rooms:
			room = self.rooms[rn]
			alloc_id = self._next_alloc_id()
			self.reservation_rooms[alloc_id] = ReservationRoom(
				allocation_id=alloc_id,
				booking_id=booking_id,
				room_number=rn,
				room_type=room.room_type,
			)

		self._record_audit(
			actor,
			"CREATE_RESERVATION",
			"Reservation",
			booking_id,
			f"Status={status}, Payment={payment_status}, Rooms={normalized_rooms}, {ci}..{co}",
		)
		return reservation

	def update_payment_status(
		self,
		actor: str,
		booking_id: str,
		payment_status: str,
		extra_fields: Mapping[str, Any] | None = None,
	) -> Reservation:
		"""Update payment status ONLY (BELUM BAYAR / DP / LUNAS). Never auto-confirms HOLD."""
		self._require_role(actor, ("FRONT_OFFICE",))
		check_no_forbidden_fields(extra_fields, FORBIDDEN_MONEY_FIELDS, "Payment Status")
		if payment_status not in VALID_PAYMENT_STATUSES:
			raise HopeValidationError(
				f"Status pembayaran tidak valid: {payment_status}. Harus BELUM BAYAR, DP, atau LUNAS."
			)
		res = self._get_reservation(booking_id)
		old_payment = res.payment_status
		res.payment_status = payment_status
		self._record_audit(
			actor,
			"UPDATE_PAYMENT_STATUS",
			"Reservation",
			booking_id,
			f"{old_payment} -> {payment_status} (status reservasi tetap {res.status})",
		)
		return res

	def update_reservation_status(
		self,
		actor: str,
		booking_id: str,
		new_status: str,
		reason: str = "",
		hold_expires_at: datetime | str | None = None,
	) -> Reservation:
		"""Transition reservation status following strict state machine rules."""
		self._require_role(actor, ("FRONT_OFFICE",))
		if new_status not in VALID_RESERVATION_STATUSES:
			raise HopeValidationError(f"Status reservasi tidak valid: {new_status}.")
		res = self._get_reservation(booking_id)
		if new_status in ("CHECKED-IN", "CHECKED-OUT"):
			raise HopeValidationError(
				f"Gunakan fungsi khusus check_in()/check_out() untuk mengubah status ke {new_status}."
			)
		allowed = ALLOWED_STATUS_TRANSITIONS[res.status]
		if new_status not in allowed:
			raise HopeValidationError(
				f"Transisi status reservasi tidak diperbolehkan: {res.status} -> {new_status}."
			)

		# Moving from INQUIRY (non-blocking) to HOLD/CONFIRMED (blocking) must re-check conflicts.
		if new_status in INVENTORY_BLOCKING_STATUSES and res.status not in INVENTORY_BLOCKING_STATUSES:
			for rr in self.get_reservation_rooms(booking_id):
				conflicts = self._find_conflicts(
					rr.room_number, res.check_in_date, res.check_out_date, exclude_booking_id=booking_id
				)
				if conflicts:
					c_ids = ", ".join(c.booking_id for c in conflicts)
					raise HopeConflictError(
						f"Kamar {rr.room_number} sudah bentrok dengan {c_ids}."
					)

		now = self._now()
		if new_status == "HOLD":
			expires_dt = _as_datetime(hold_expires_at, "hold_expires_at")
			if expires_dt is None:
				expires_dt = now + timedelta(hours=self.default_hold_hours)
			elif expires_dt <= now:
				raise HopeValidationError("Waktu berakhir HOLD harus di masa depan.")
			res.hold_expires_at = expires_dt
		else:
			res.hold_expires_at = None

		old_status = res.status
		res.status = new_status
		self._record_audit(
			actor,
			"UPDATE_RESERVATION_STATUS",
			"Reservation",
			booking_id,
			f"{old_status} -> {new_status}" + (f" ({reason.strip()})" if reason.strip() else ""),
		)
		return res

	def get_expiring_holds(self, actor: str, within_hours: float = 2) -> list[dict[str, Any]]:
		"""Return HOLD reminders without ever auto-confirming or auto-releasing them."""
		self._require_role(actor, ("FRONT_OFFICE", "OWNER"))
		now = self._now()
		horizon = now + timedelta(hours=within_hours)
		reminders: list[dict[str, Any]] = []
		for res in self.reservations.values():
			if res.status != "HOLD" or res.hold_expires_at is None:
				continue
			if res.hold_expires_at <= horizon:
				reminders.append(
					{
						"booking_id": res.booking_id,
						"guest_id": res.guest_id,
						"rooms": [rr.room_number for rr in self.get_reservation_rooms(res.booking_id)],
						"hold_expires_at": res.hold_expires_at,
						"expired": res.hold_expires_at <= now,
						"reminder_status": "EXPIRED" if res.hold_expires_at <= now else "EXPIRING_SOON",
					}
				)
		return sorted(reminders, key=lambda item: item["hold_expires_at"])

	def decide_hold(
		self,
		actor: str,
		booking_id: str,
		decision: str,
		new_hold_expires_at: datetime | str | None = None,
		reason: str = "",
	) -> Reservation:
		"""FO decision when a HOLD nears/passes expiry: EXTEND or RELEASE (never auto)."""
		self._require_role(actor, ("FRONT_OFFICE",))
		res = self._get_reservation(booking_id)
		if res.status != "HOLD":
			raise HopeValidationError(
				f"Keputusan HOLD hanya berlaku untuk reservasi berstatus HOLD (saat ini {res.status})."
			)
		if decision not in HOLD_DECISIONS:
			raise HopeValidationError(
				f"Keputusan HOLD tidak valid: {decision}. Harus EXTEND atau RELEASE."
			)
		reason = (reason or "").strip()
		if not reason:
			raise HopeValidationError("Alasan keputusan HOLD wajib dicatat.")

		now = self._now()
		if decision == "EXTEND":
			expires_dt = _as_datetime(new_hold_expires_at, "new_hold_expires_at")
			if expires_dt is None or expires_dt <= now:
				raise HopeValidationError("Batas waktu perpanjangan HOLD wajib di masa depan.")
			old_exp = res.hold_expires_at
			res.hold_expires_at = expires_dt
			self._record_audit(
				actor,
				"HOLD_EXTEND",
				"Reservation",
				booking_id,
				f"HOLD diperpanjang {old_exp} -> {expires_dt}: {reason}",
			)
		else:
			res.status = "CANCELLED"
			res.hold_expires_at = None
			self._record_audit(
				actor,
				"HOLD_RELEASE",
				"Reservation",
				booking_id,
				f"HOLD dilepas menjadi CANCELLED: {reason}",
			)
		return res

	def change_reservation_room(
		self,
		actor: str,
		booking_id: str,
		old_room_number: str,
		new_room_number: str,
		reason: str = "",
	) -> ReservationRoom:
		"""Move one allocated room to another room with full availability & physical checks."""
		self._require_role(actor, ("FRONT_OFFICE",))
		res = self._get_reservation(booking_id)
		if res.status in ("CHECKED-OUT", "CANCELLED", "NO-SHOW"):
			raise HopeValidationError(
				f"Tidak dapat mengubah kamar untuk reservasi berstatus {res.status}."
			)
		if new_room_number not in self.rooms:
			raise HopeValidationError(f"Nomor kamar tujuan tidak ditemukan: {new_room_number}.")
		if old_room_number == new_room_number:
			raise HopeValidationError("Kamar tujuan harus berbeda dari kamar saat ini.")

		allocs = self.get_reservation_rooms(booking_id)
		target_alloc = next((a for a in allocs if a.room_number == old_room_number), None)
		if target_alloc is None:
			raise HopeValidationError(
				f"Kamar {old_room_number} tidak terdaftar pada Booking ID {booking_id}."
			)
		if any(a.room_number == new_room_number for a in allocs):
			raise HopeValidationError(
				f"Kamar {new_room_number} sudah ada di dalam Booking ID {booking_id}."
			)

		if res.status in INVENTORY_BLOCKING_STATUSES:
			conflicts = self._find_conflicts(
				new_room_number, res.check_in_date, res.check_out_date, exclude_booking_id=booking_id
			)
			if conflicts:
				c_ids = ", ".join(c.booking_id for c in conflicts)
				raise HopeConflictError(
					f"Kamar tujuan {new_room_number} bentrok dengan reservasi {c_ids}."
				)

		if res.status == "CHECKED-IN":
			new_room = self.rooms[new_room_number]
			if new_room.physical_status != "READY":
				raise HopeValidationError(
					f"Kamar tujuan {new_room_number} tidak dapat digunakan karena berstatus {new_room.physical_status}."
				)
			old_room = self.rooms[old_room_number]
			old_room.physical_status = "DIRTY"
			new_room.physical_status = "OCCUPIED"
			change_note = reason.strip() or f"Pindah kamar ({booking_id})"
			self._record_room_history(
				old_room_number, "OCCUPIED", "DIRTY", actor, change_note, booking_id
			)
			self._record_room_history(
				new_room_number, "READY", "OCCUPIED", actor, change_note, booking_id
			)

		new_room_obj = self.rooms[new_room_number]
		target_alloc.room_number = new_room_number
		target_alloc.room_type = new_room_obj.room_type
		self._record_audit(
			actor,
			"CHANGE_ROOM",
			"Reservation",
			booking_id,
			f"{old_room_number} -> {new_room_number}" + (f": {reason.strip()}" if reason.strip() else ""),
		)
		return target_alloc

	def extend_reservation_stay(
		self,
		actor: str,
		booking_id: str,
		new_check_out_date: date | str,
		reason: str = "",
	) -> Reservation:
		"""Extend check_out_date atomically after checking ALL allocated rooms."""
		self._require_role(actor, ("FRONT_OFFICE",))
		res = self._get_reservation(booking_id)
		if res.status not in INVENTORY_BLOCKING_STATUSES:
			raise HopeValidationError(
				f"Perpanjangan masa inap tidak diperbolehkan untuk status {res.status}."
			)
		new_co = _as_date(new_check_out_date, "new_check_out_date")
		if new_co <= res.check_out_date:
			raise HopeValidationError(
				f"Tanggal check-out baru ({new_co}) harus setelah tanggal check-out saat ini ({res.check_out_date})."
			)

		for rr in self.get_reservation_rooms(booking_id):
			conflicts = self._find_conflicts(
				rr.room_number, res.check_in_date, new_co, exclude_booking_id=booking_id
			)
			if conflicts:
				c_ids = ", ".join(c.booking_id for c in conflicts)
				raise HopeConflictError(
					f"Perpanjangan ditolak: kamar {rr.room_number} bentrok dengan {c_ids}."
				)

		old_co = res.check_out_date
		res.check_out_date = new_co
		self._record_audit(
			actor,
			"EXTEND_STAY",
			"Reservation",
			booking_id,
			f"Check-out {old_co} -> {new_co}" + (f": {reason.strip()}" if reason.strip() else ""),
		)
		return res

	# ------------------------------------------------------------------
	# Check-In & Check-Out (Bab 10, 11, 17)
	# ------------------------------------------------------------------

	def check_in(self, actor: str, booking_id: str) -> Reservation:
		"""Process check-in atomically: CONFIRMED -> CHECKED-IN and all rooms READY -> OCCUPIED."""
		self._require_role(actor, ("FRONT_OFFICE",))
		res = self._get_reservation(booking_id)
		if res.status != "CONFIRMED":
			raise HopeValidationError(
				f"Check-in hanya dapat diproses untuk reservasi CONFIRMED (saat ini {res.status})."
			)
		allocs = self.get_reservation_rooms(booking_id)
		if not allocs:
			raise HopeValidationError(f"Booking ID {booking_id} tidak memiliki alokasi kamar.")

		# Validate ALL rooms are READY before mutating any state (atomic).
		for rr in allocs:
			room = self.rooms[rr.room_number]
			if room.physical_status != "READY":
				raise HopeValidationError(
					f"Kamar {rr.room_number} berstatus {room.physical_status} dan tidak dapat digunakan untuk check-in."
				)

		now = self._now()
		res.status = "CHECKED-IN"
		res.checked_in_at = now
		res.checked_in_by = actor
		for rr in allocs:
			room = self.rooms[rr.room_number]
			room.physical_status = "OCCUPIED"
			self._record_room_history(
				rr.room_number, "READY", "OCCUPIED", actor, "Check-in", booking_id
			)
		self._record_audit(
			actor,
			"CHECK_IN",
			"Reservation",
			booking_id,
			f"Check-in kamar: {[a.room_number for a in allocs]}",
		)
		return res

	def check_out(self, actor: str, booking_id: str) -> Reservation:
		"""Process check-out atomically: CHECKED-IN -> CHECKED-OUT and all rooms OCCUPIED -> DIRTY."""
		self._require_role(actor, ("FRONT_OFFICE",))
		res = self._get_reservation(booking_id)
		if res.status != "CHECKED-IN":
			raise HopeValidationError(
				f"Check-out hanya dapat diproses untuk reservasi CHECKED-IN (saat ini {res.status})."
			)
		allocs = self.get_reservation_rooms(booking_id)
		for rr in allocs:
			room = self.rooms[rr.room_number]
			if room.physical_status != "OCCUPIED":
				raise HopeValidationError(
					f"Kamar {rr.room_number} tidak sedang OCCUPIED (saat ini {room.physical_status})."
				)

		now = self._now()
		res.status = "CHECKED-OUT"
		res.checked_out_at = now
		res.checked_out_by = actor
		for rr in allocs:
			room = self.rooms[rr.room_number]
			room.physical_status = "DIRTY"
			self._record_room_history(
				rr.room_number, "OCCUPIED", "DIRTY", actor, "Check-out", booking_id
			)
		self._record_audit(
			actor,
			"CHECK_OUT",
			"Reservation",
			booking_id,
			f"Check-out kamar: {[a.room_number for a in allocs]}",
		)
		return res

	# ------------------------------------------------------------------
	# Housekeeping (FO-Centric, Bab 12)
	# ------------------------------------------------------------------

	def get_dirty_rooms_queue(self, actor: str) -> list[MasterRoom]:
		self._require_role(actor, ("FRONT_OFFICE", "HOUSEKEEPING", "OWNER"))
		return self.list_rooms(actor, physical_status="DIRTY")

	def create_housekeeping_report(
		self,
		actor: str,
		room_number: str,
		staff_name: str,
		cleaning_date: date | str,
		start_time: time | str,
		end_time: time | str,
		work_result: str,
		cleanliness_condition: str,
		facility_condition: str,
		notes: str = "",
	) -> HousekeepingReport:
		"""FO inputs Housekeeping report; room remains DIRTY pending FO verification."""
		self._require_role(actor, ("FRONT_OFFICE",))
		room = self.get_room(actor, room_number)
		if room.physical_status != "DIRTY":
			raise HopeValidationError(
				f"Laporan Housekeeping hanya dapat dibuat untuk kamar DIRTY (kamar {room_number} saat ini {room.physical_status})."
			)
		staff_name = (staff_name or "").strip()
		if not staff_name:
			raise HopeValidationError("Nama petugas Housekeeping wajib diisi.")

		c_date = _as_date(cleaning_date, "cleaning_date")
		s_time = _as_time(start_time, "start_time")
		e_time = _as_time(end_time, "end_time")
		if e_time < s_time:
			raise HopeValidationError("Waktu selesai pembersihan tidak boleh sebelum waktu mulai.")

		if work_result not in HK_WORK_RESULTS:
			raise HopeValidationError(f"Hasil pekerjaan HK tidak valid: {work_result}.")
		if cleanliness_condition not in HK_CLEANLINESS:
			raise HopeValidationError(f"Kondisi kebersihan HK tidak valid: {cleanliness_condition}.")
		if facility_condition not in HK_FACILITY:
			raise HopeValidationError(f"Kondisi fasilitas HK tidak valid: {facility_condition}.")

		report_number = self._next_hk_id(c_date.year)
		report = HousekeepingReport(
			report_number=report_number,
			room_number=room_number,
			staff_name=staff_name,
			cleaning_date=c_date,
			start_time=s_time,
			end_time=e_time,
			work_result=work_result,
			cleanliness_condition=cleanliness_condition,
			facility_condition=facility_condition,
			notes=(notes or "").strip(),
			verification_status="Menunggu Verifikasi",
			received_at=self._now(),
		)
		self.housekeeping_reports[report_number] = report
		# Room stays DIRTY until FO explicitly verifies & approves.
		self._record_room_history(
			room_number, "DIRTY", "DIRTY", actor, "Laporan HK diterima", report_number
		)
		self._record_audit(
			actor,
			"CREATE_HK_REPORT",
			"HousekeepingReport",
			report_number,
			f"Kamar {room_number}, petugas {staff_name}",
		)
		return report

	def verify_housekeeping_report(
		self,
		actor: str,
		report_number: str,
		decision: str,
		inspection_result: str,
		rejection_reason: str = "",
	) -> HousekeepingReport:
		"""FO verifies a Housekeeping report: approve -> READY, reject -> stays DIRTY."""
		self._require_role(actor, ("FRONT_OFFICE",))
		report = self.housekeeping_reports.get(report_number)
		if report is None:
			raise HopeValidationError(f"Nomor laporan HK tidak ditemukan: {report_number}.")
		if report.verification_status != "Menunggu Verifikasi":
			raise HopeValidationError(
				f"Laporan HK {report_number} sudah diverifikasi ({report.verification_status})."
			)
		if decision not in ("Disetujui", "Ditolak"):
			raise HopeValidationError(f"Keputusan verifikasi HK tidak valid: {decision}.")
		if inspection_result not in HK_INSPECTION:
			raise HopeValidationError(f"Hasil pemeriksaan FO tidak valid: {inspection_result}.")

		room = self.rooms[report.room_number]
		now = self._now()

		if decision == "Disetujui":
			if room.physical_status != "DIRTY":
				raise HopeValidationError(
					f"Kamar {report.room_number} sudah tidak berstatus DIRTY ({room.physical_status})."
				)
			if inspection_result != "Layak Digunakan":
				raise HopeValidationError(
					"Persetujuan HK mensyaratkan hasil pemeriksaan 'Layak Digunakan'."
				)
			if report.work_result != "Selesai":
				raise HopeValidationError(
					"Tidak dapat menyetujui laporan HK dengan hasil pekerjaan 'Belum Selesai'."
				)
			if report.cleanliness_condition != "Bersih":
				raise HopeValidationError(
					"Tidak dapat menyetujui laporan HK dengan kondisi 'Perlu Dibersihkan Ulang'."
				)
			if report.facility_condition != "Normal":
				raise HopeValidationError(
					"Tidak dapat menyetujui laporan HK saat ada kerusakan fasilitas; buat laporan Maintenance."
				)

			report.verification_status = "Disetujui"
			report.inspection_result = inspection_result
			report.fo_verifier = actor
			report.verified_at = now
			room.physical_status = "READY"
			self._record_room_history(
				report.room_number, "DIRTY", "READY", actor, "Verifikasi FO disetujui", report_number
			)
			self._record_audit(
				actor,
				"VERIFY_HK_APPROVED",
				"HousekeepingReport",
				report_number,
				f"Kamar {report.room_number} DIRTY -> READY",
			)
		else:
			rejection_reason = (rejection_reason or "").strip()
			if not rejection_reason:
				raise HopeValidationError("Alasan penolakan verifikasi HK wajib diisi.")
			report.verification_status = "Ditolak"
			report.inspection_result = inspection_result
			report.fo_verifier = actor
			report.verified_at = now
			report.rejection_reason = rejection_reason
			self._record_room_history(
				report.room_number,
				room.physical_status,
				room.physical_status,
				actor,
				f"Verifikasi FO ditolak: {rejection_reason}",
				report_number,
			)
			self._record_audit(
				actor,
				"VERIFY_HK_REJECTED",
				"HousekeepingReport",
				report_number,
				f"Kamar {report.room_number} tetap {room.physical_status}: {rejection_reason}",
			)
		return report

	# ------------------------------------------------------------------
	# Maintenance (FO-Centric, Bab 13)
	# ------------------------------------------------------------------

	def get_maintenance_queue(self, actor: str) -> list[MaintenanceReport]:
		self._require_role(actor, ("FRONT_OFFICE", "MAINTENANCE", "OWNER"))
		return [
			r for r in self.maintenance_reports.values() if r.fo_verification == "Menunggu"
		]

	def create_maintenance_report(
		self,
		actor: str,
		room_number: str,
		report_date: date | str,
		damage_type: str,
		damage_description: str,
		reporter: str,
		pic_maintenance: str = "",
	) -> MaintenanceReport:
		"""FO logs a maintenance issue and moves room into MAINTENANCE (rejects OCCUPIED)."""
		self._require_role(actor, ("FRONT_OFFICE",))
		room = self.get_room(actor, room_number)
		if room.physical_status == "OCCUPIED":
			raise HopeValidationError(
				f"Kamar {room_number} sedang OCCUPIED; tidak dapat langsung diubah ke MAINTENANCE."
			)
		damage_type = (damage_type or "").strip()
		damage_description = (damage_description or "").strip()
		reporter = (reporter or "").strip()
		if not damage_type or not damage_description or not reporter:
			raise HopeValidationError("Jenis kerusakan, deskripsi, dan pelapor wajib diisi.")

		r_date = _as_date(report_date, "report_date")
		report_number = self._next_mt_id(r_date.year)
		report = MaintenanceReport(
			report_number=report_number,
			room_number=room_number,
			report_date=r_date,
			damage_type=damage_type,
			damage_description=damage_description,
			reporter=reporter,
			pic_maintenance=(pic_maintenance or "").strip(),
			work_status="Belum Dikerjakan",
			completed_date=None,
			repair_result="",
			fo_verification="Menunggu",
		)
		self.maintenance_reports[report_number] = report

		old_status = room.physical_status
		room.physical_status = "MAINTENANCE"
		self._record_room_history(
			room_number, old_status, "MAINTENANCE", actor, f"Laporan kerusakan ({damage_type})", report_number
		)
		self._record_audit(
			actor,
			"CREATE_MAINTENANCE_REPORT",
			"MaintenanceReport",
			report_number,
			f"Kamar {room_number}: {damage_type}",
		)
		return report

	def update_maintenance_report(
		self,
		actor: str,
		report_number: str,
		work_status: str | None = None,
		completed_date: date | str | None = None,
		repair_result: str | None = None,
		pic_maintenance: str | None = None,
	) -> MaintenanceReport:
		"""FO records maintenance progress; room stays MAINTENANCE until FO verifies."""
		self._require_role(actor, ("FRONT_OFFICE",))
		report = self.maintenance_reports.get(report_number)
		if report is None:
			raise HopeValidationError(f"Nomor laporan Maintenance tidak ditemukan: {report_number}.")
		if report.fo_verification != "Menunggu":
			raise HopeValidationError(
				f"Laporan Maintenance {report_number} sudah diverifikasi ({report.fo_verification})."
			)

		if work_status is not None:
			if work_status not in MT_WORK_STATUSES:
				raise HopeValidationError(f"Status pekerjaan Maintenance tidak valid: {work_status}.")
			report.work_status = work_status
		if completed_date is not None:
			c_date = _as_date(completed_date, "completed_date")
			if c_date < report.report_date:
				raise HopeValidationError("Tanggal selesai tidak boleh sebelum tanggal laporan.")
			report.completed_date = c_date
		if repair_result is not None:
			report.repair_result = repair_result.strip()
		if pic_maintenance is not None:
			report.pic_maintenance = pic_maintenance.strip()

		self._record_audit(
			actor,
			"UPDATE_MAINTENANCE_REPORT",
			"MaintenanceReport",
			report_number,
			f"Status={report.work_status}, PIC={report.pic_maintenance}",
		)
		return report

	def verify_maintenance_report(
		self,
		actor: str,
		report_number: str,
		decision: str,
		target_status: str | None = None,
		rejection_reason: str = "",
	) -> MaintenanceReport:
		"""FO verifies Maintenance report: approve -> READY or DIRTY, reject -> stays MAINTENANCE."""
		self._require_role(actor, ("FRONT_OFFICE",))
		report = self.maintenance_reports.get(report_number)
		if report is None:
			raise HopeValidationError(f"Nomor laporan Maintenance tidak ditemukan: {report_number}.")
		if report.fo_verification != "Menunggu":
			raise HopeValidationError(
				f"Laporan Maintenance {report_number} sudah diverifikasi ({report.fo_verification})."
			)
		if decision not in ("Disetujui", "Ditolak"):
			raise HopeValidationError(f"Keputusan verifikasi Maintenance tidak valid: {decision}.")

		room = self.rooms[report.room_number]
		now = self._now()
		if decision == "Disetujui":
			if report.work_status != "Selesai":
				raise HopeValidationError(
					"Tidak dapat menyetujui laporan Maintenance yang belum berstatus 'Selesai'."
				)
			if target_status not in MT_APPROVED_TARGETS:
				raise HopeValidationError(
					"Status tujuan pasca-perbaikan wajib READY atau DIRTY."
				)
			report.fo_verification = "Disetujui"
			report.fo_verifier = actor
			report.verified_at = now
			report.target_status = target_status
			room.physical_status = target_status
			self._record_room_history(
				report.room_number,
				"MAINTENANCE",
				target_status,
				actor,
				f"Verifikasi Maintenance disetujui ({target_status})",
				report_number,
			)
			self._record_audit(
				actor,
				"VERIFY_MAINTENANCE_APPROVED",
				"MaintenanceReport",
				report_number,
				f"Kamar {report.room_number} MAINTENANCE -> {target_status}",
			)
		else:
			rejection_reason = (rejection_reason or "").strip()
			if not rejection_reason:
				raise HopeValidationError("Alasan penolakan verifikasi Maintenance wajib diisi.")
			report.fo_verification = "Ditolak"
			report.fo_verifier = actor
			report.verified_at = now
			report.rejection_reason = rejection_reason
			self._record_room_history(
				report.room_number,
				"MAINTENANCE",
				"MAINTENANCE",
				actor,
				f"Verifikasi Maintenance ditolak: {rejection_reason}",
				report_number,
			)
			self._record_audit(
				actor,
				"VERIFY_MAINTENANCE_REJECTED",
				"MaintenanceReport",
				report_number,
				f"Kamar {report.room_number} tetap MAINTENANCE: {rejection_reason}",
			)
		return report

	# ------------------------------------------------------------------
	# Monthly Calendar & Detail (Bab 8)
	# ------------------------------------------------------------------

	def _reservations_for_room_on_date(
		self,
		room_number: str,
		target_date: date,
	) -> tuple[list[Reservation], list[Reservation]]:
		"""Return (staying_reservations, checkout_only_reservations) for a room/date."""
		staying: list[Reservation] = []
		checkouts: list[Reservation] = []
		for rr in self.reservation_rooms.values():
			if rr.room_number != room_number:
				continue
			res = self.reservations[rr.booking_id]
			if res.status not in INVENTORY_BLOCKING_STATUSES:
				continue
			if res.check_in_date <= target_date < res.check_out_date:
				staying.append(res)
			elif target_date == res.check_out_date:
				checkouts.append(res)
		return staying, checkouts

	def get_monthly_calendar(
		self,
		actor: str,
		year: int,
		month: int,
		building: str | None = None,
		floor: int | None = None,
		room_type: str | None = None,
		view: str | None = None,
		room_number: str | None = None,
	) -> dict[str, Any]:
		self._require_role(actor, ("FRONT_OFFICE", "OWNER"))
		if month < 1 or month > 12:
			raise HopeValidationError(f"Bulan tidak valid: {month}. Harus 1..12.")
		days_in_month = calendar.monthrange(year, month)[1]
		dates = [date(year, month, d) for d in range(1, days_in_month + 1)]
		rooms = self.list_rooms(
			actor,
			building=building,
			floor=floor,
			room_type=room_type,
			view=view,
			room_number=room_number,
		)

		rows: list[dict[str, Any]] = []
		for room in rooms:
			cells: list[dict[str, Any]] = []
			for d in dates:
				staying, checkouts = self._reservations_for_room_on_date(room.room_number, d)
				active = staying[0] if staying else None
				guest = self.guests[active.guest_id] if active else None
				cells.append(
					{
						"date": d.isoformat(),
						"room_number": room.room_number,
						"is_stay_night": active is not None,
						"is_checkout_day": bool(checkouts),
						"available": active is None,
						"booking_id": active.booking_id if active else None,
						"guest_name": guest.full_name if guest else None,
						"reservation_status": active.status if active else None,
						"is_check_in_day": bool(active and active.check_in_date == d),
						"checkout_booking_ids": [c.booking_id for c in checkouts],
					}
				)
			rows.append(
				{
					"room_number": room.room_number,
					"building": room.building,
					"floor": room.floor,
					"view": room.view,
					"room_type": room.room_type,
					"physical_status": room.physical_status,
					"days": cells,
				}
			)

		return {
			"year": year,
			"month": month,
			"days_in_month": days_in_month,
			"dates": [d.isoformat() for d in dates],
			"rooms": rows,
		}

	def get_calendar_cell_detail(
		self,
		actor: str,
		room_number: str,
		target_date: date | str,
	) -> dict[str, Any]:
		"""Return every field specified in Bab 8 when clicking a room/date cell."""
		self._require_role(actor, ("FRONT_OFFICE", "OWNER"))
		room = self.get_room(actor, room_number)
		d = _as_date(target_date, "target_date")
		staying, checkouts = self._reservations_for_room_on_date(room_number, d)
		active = staying[0] if staying else None
		guest = self.guests[active.guest_id] if active else None

		return {
			"date": d.isoformat(),
			"room_number": room.room_number,
			"building": room.building,
			"floor": room.floor,
			"view": room.view,
			"room_type": room.room_type,
			"physical_status": room.physical_status,
			"available": active is None,
			"is_stay_night": active is not None,
			"is_checkout_day": bool(checkouts),
			"booking_id": active.booking_id if active else None,
			"guest_name": guest.full_name if guest else None,
			"guest_phone": guest.phone if guest else None,
			"guest_id_number": guest.id_number if guest else None,
			"check_in_date": active.check_in_date.isoformat() if active else None,
			"check_out_date": active.check_out_date.isoformat() if active else None,
			"guest_count": active.guest_count if active else None,
			"reservation_status": active.status if active else None,
			"payment_status": active.payment_status if active else None,
			"notes": active.notes if active else None,
			"checkout_booking_ids": [c.booking_id for c in checkouts],
		}

	# ------------------------------------------------------------------
	# Dashboard Utama (Bab 15)
	# ------------------------------------------------------------------

	def _count_sold_room_nights(self, start_date: date, end_date: date) -> int:
		sold = 0
		for rr in self.reservation_rooms.values():
			res = self.reservations[rr.booking_id]
			if res.status not in ("HOLD", "CONFIRMED", "CHECKED-IN", "CHECKED-OUT"):
				continue
			overlap_start = max(res.check_in_date, start_date)
			overlap_end = min(res.check_out_date, end_date)
			if overlap_end > overlap_start:
				sold += (overlap_end - overlap_start).days
		return sold

	def get_dashboard(
		self,
		actor: str,
		as_of_date: date | str,
		period_start: date | str | None = None,
		period_end: date | str | None = None,
		hold_reminder_hours: float = 2,
	) -> dict[str, Any]:
		self._require_role(actor, ("FRONT_OFFICE", "OWNER"))
		today = _as_date(as_of_date, "as_of_date")
		p_start = _as_date(period_start, "period_start") if period_start else today
		p_end = _as_date(period_end, "period_end") if period_end else (today + timedelta(days=1))
		if p_end <= p_start:
			raise HopeValidationError("period_end harus setelah period_start.")

		room_counts = Counter(r.physical_status for r in self.rooms.values())
		reservations_all = list(self.reservations.values())

		hk_pending_verification = [
			r.report_number
			for r in self.housekeeping_reports.values()
			if r.verification_status == "Menunggu Verifikasi"
		]
		hk_in_cleaning_rooms = sorted(
			{
				r.room_number
				for r in self.housekeeping_reports.values()
				if r.verification_status == "Menunggu Verifikasi" and r.work_result == "Belum Selesai"
			}
		)
		mt_open = [
			r.report_number
			for r in self.maintenance_reports.values()
			if r.fo_verification == "Menunggu"
		]
		not_ready_rooms = sorted(
			r.room_number for r in self.rooms.values() if r.physical_status != "READY"
		)

		return {
			"as_of_date": today.isoformat(),
			"rooms": {
				"total": len(self.rooms),
				"READY": room_counts.get("READY", 0),
				"DIRTY": room_counts.get("DIRTY", 0),
				"OCCUPIED": room_counts.get("OCCUPIED", 0),
				"MAINTENANCE": room_counts.get("MAINTENANCE", 0),
			},
			"reservations": {
				"created_today": sum(1 for r in reservations_all if r.created_at.date() == today),
				"check_in_today": sum(
					1
					for r in reservations_all
					if r.check_in_date == today and r.status in ("CONFIRMED", "CHECKED-IN")
				),
				"check_out_today": sum(
					1
					for r in reservations_all
					if r.check_out_date == today and r.status in ("CHECKED-IN", "CHECKED-OUT")
				),
				"active": sum(1 for r in reservations_all if r.status in ("CONFIRMED", "CHECKED-IN")),
				"hold": sum(1 for r in reservations_all if r.status == "HOLD"),
				"upcoming": sum(
					1
					for r in reservations_all
					if r.check_in_date > today and r.status in ("HOLD", "CONFIRMED")
				),
				"rooms_sold_period": self._count_sold_room_nights(p_start, p_end),
				"period_start": p_start.isoformat(),
				"period_end": p_end.isoformat(),
			},
			"operations": {
				"hk_waiting_verification_count": len(hk_pending_verification),
				"hk_waiting_verification": hk_pending_verification,
				"rooms_in_cleaning": hk_in_cleaning_rooms,
				"maintenance_open_count": len(mt_open),
				"maintenance_open": mt_open,
				"rooms_not_ready_count": len(not_ready_rooms),
				"rooms_not_ready": not_ready_rooms,
				"hold_reminders": self.get_expiring_holds(actor, within_hours=hold_reminder_hours),
			},
		}

	# ------------------------------------------------------------------
	# 6 Operational Reports (Bab 19 — ZERO FINANCE)
	# ------------------------------------------------------------------

	def report_reservations(
		self,
		actor: str,
		mode: str = "daily",
		target_date: date | str | None = None,
		year: int | None = None,
		month: int | None = None,
	) -> list[dict[str, Any]]:
		self._require_role(actor, ("FRONT_OFFICE", "OWNER"))
		if mode not in ("daily", "monthly"):
			raise HopeValidationError("mode laporan reservasi harus 'daily' atau 'monthly'.")
		if mode == "daily":
			if target_date is None:
				raise HopeValidationError("target_date wajib untuk laporan harian.")
			td = _as_date(target_date, "target_date")
			matched = [r for r in self.reservations.values() if r.check_in_date <= td < r.check_out_date or r.created_at.date() == td]
		else:
			if year is None or month is None or not (1 <= month <= 12):
				raise HopeValidationError("year dan month valid wajib untuk laporan bulanan.")
			first = date(year, month, 1)
			last = date(year, month, calendar.monthrange(year, month)[1])
			matched = [
				r
				for r in self.reservations.values()
				if r.check_in_date <= last and r.check_out_date > first
			]

		return [
			{
				"booking_id": r.booking_id,
				"guest_name": self.guests[r.guest_id].full_name,
				"guest_phone": self.guests[r.guest_id].phone,
				"rooms": [rr.room_number for rr in self.get_reservation_rooms(r.booking_id)],
				"check_in_date": r.check_in_date.isoformat(),
				"check_out_date": r.check_out_date.isoformat(),
				"guest_count": r.guest_count,
				"status": r.status,
				"payment_status": r.payment_status,
				"source": r.source,
			}
			for r in sorted(matched, key=lambda x: (x.check_in_date, x.booking_id))
		]

	def report_occupancy(
		self,
		actor: str,
		start_date: date | str,
		end_date: date | str,
	) -> dict[str, Any]:
		self._require_role(actor, ("FRONT_OFFICE", "OWNER"))
		sd = _as_date(start_date, "start_date")
		ed = _as_date(end_date, "end_date")
		if ed <= sd:
			raise HopeValidationError("end_date harus setelah start_date.")
		nights = (ed - sd).days
		total_rooms = len(self.rooms)
		available_room_nights = total_rooms * nights
		sold_room_nights = self._count_sold_room_nights(sd, ed)
		pct = round((sold_room_nights / available_room_nights) * 100, 2) if available_room_nights else 0.0
		return {
			"start_date": sd.isoformat(),
			"end_date": ed.isoformat(),
			"nights": nights,
			"total_rooms": total_rooms,
			"available_room_nights": available_room_nights,
			"sold_room_nights": sold_room_nights,
			"occupancy_percent": pct,
		}

	def report_checkins_checkouts(
		self,
		actor: str,
		start_date: date | str,
		end_date: date | str,
	) -> dict[str, list[dict[str, Any]]]:
		self._require_role(actor, ("FRONT_OFFICE", "OWNER"))
		sd = _as_date(start_date, "start_date")
		ed = _as_date(end_date, "end_date")
		if ed < sd:
			raise HopeValidationError("end_date tidak boleh sebelum start_date.")

		check_ins: list[dict[str, Any]] = []
		check_outs: list[dict[str, Any]] = []
		for r in self.reservations.values():
			guest = self.guests[r.guest_id]
			rooms = [rr.room_number for rr in self.get_reservation_rooms(r.booking_id)]
			if r.checked_in_at and sd <= r.checked_in_at.date() <= ed:
				check_ins.append(
					{
						"booking_id": r.booking_id,
						"guest_name": guest.full_name,
						"rooms": rooms,
						"checked_in_at": r.checked_in_at.isoformat(),
						"checked_in_by": r.checked_in_by,
					}
				)
			if r.checked_out_at and sd <= r.checked_out_at.date() <= ed:
				check_outs.append(
					{
						"booking_id": r.booking_id,
						"guest_name": guest.full_name,
						"rooms": rooms,
						"checked_out_at": r.checked_out_at.isoformat(),
						"checked_out_by": r.checked_out_by,
					}
				)
		return {"check_ins": check_ins, "check_outs": check_outs}

	def report_room_physical_status(
		self,
		actor: str,
		building: str | None = None,
		floor: int | None = None,
		room_type: str | None = None,
		view: str | None = None,
	) -> list[dict[str, Any]]:
		self._require_role(actor, ("FRONT_OFFICE", "OWNER"))
		rooms = self.list_rooms(actor, building=building, floor=floor, room_type=room_type, view=view)
		return [
			{
				"room_number": r.room_number,
				"building": r.building,
				"floor": r.floor,
				"view": r.view,
				"room_type": r.room_type,
				"physical_status": r.physical_status,
			}
			for r in rooms
		]

	def report_housekeeping_and_maintenance(
		self,
		actor: str,
		start_date: date | str | None = None,
		end_date: date | str | None = None,
	) -> dict[str, list[dict[str, Any]]]:
		self._require_role(actor, ("FRONT_OFFICE", "OWNER"))
		sd = _as_date(start_date, "start_date") if start_date else None
		ed = _as_date(end_date, "end_date") if end_date else None

		hk_rows = [
			{
				"report_number": r.report_number,
				"room_number": r.room_number,
				"staff_name": r.staff_name,
				"cleaning_date": r.cleaning_date.isoformat(),
				"start_time": r.start_time.isoformat(),
				"end_time": r.end_time.isoformat(),
				"work_result": r.work_result,
				"cleanliness_condition": r.cleanliness_condition,
				"facility_condition": r.facility_condition,
				"verification_status": r.verification_status,
				"fo_verifier": r.fo_verifier,
				"inspection_result": r.inspection_result,
				"rejection_reason": r.rejection_reason,
			}
			for r in self.housekeeping_reports.values()
			if (sd is None or r.cleaning_date >= sd) and (ed is None or r.cleaning_date <= ed)
		]

		mt_rows = [
			{
				"report_number": r.report_number,
				"room_number": r.room_number,
				"report_date": r.report_date.isoformat(),
				"damage_type": r.damage_type,
				"damage_description": r.damage_description,
				"reporter": r.reporter,
				"pic_maintenance": r.pic_maintenance,
				"work_status": r.work_status,
				"completed_date": r.completed_date.isoformat() if r.completed_date else None,
				"repair_result": r.repair_result,
				"fo_verification": r.fo_verification,
				"target_status": r.target_status,
				"rejection_reason": r.rejection_reason,
			}
			for r in self.maintenance_reports.values()
			if (sd is None or r.report_date >= sd) and (ed is None or r.report_date <= ed)
		]
		return {"housekeeping": hk_rows, "maintenance": mt_rows}

	def report_guest_and_room_history(
		self,
		actor: str,
		guest_query: str | None = None,
		room_number: str | None = None,
	) -> dict[str, list[dict[str, Any]]]:
		self._require_role(actor, ("FRONT_OFFICE", "OWNER"))
		if guest_query is not None:
			guest_ids = {g.guest_id for g in self.search_guests(actor, guest_query)}
			res_list = [r for r in self.reservations.values() if r.guest_id in guest_ids]
		else:
			res_list = list(self.reservations.values())

		guest_reservations = [
			{
				"booking_id": r.booking_id,
				"guest_name": self.guests[r.guest_id].full_name,
				"guest_phone": self.guests[r.guest_id].phone,
				"rooms": [rr.room_number for rr in self.get_reservation_rooms(r.booking_id)],
				"check_in_date": r.check_in_date.isoformat(),
				"check_out_date": r.check_out_date.isoformat(),
				"status": r.status,
				"payment_status": r.payment_status,
			}
			for r in sorted(res_list, key=lambda x: x.booking_id)
		]

		hist = self.get_room_status_history(actor, room_number=room_number)
		room_history = [
			{
				"history_id": h.history_id,
				"timestamp": h.timestamp.isoformat(),
				"room_number": h.room_number,
				"old_status": h.old_status,
				"new_status": h.new_status,
				"user": h.user,
				"reason": h.reason,
				"reference_id": h.reference_id,
			}
			for h in hist
		]
		return {"guest_reservations": guest_reservations, "room_status_history": room_history}

	# ------------------------------------------------------------------
	# Export (Excel/CSV & PDF-ready HTML) & Backup/Restore (Bab 18)
	# ------------------------------------------------------------------

	@staticmethod
	def export_to_csv(rows: Sequence[Mapping[str, Any]]) -> str:
		"""Export rows to CSV safely (neutralizes Excel formula injection)."""
		if not rows:
			return ""
		fieldnames = list(rows[0].keys())
		buf = io.StringIO()
		writer = csv.DictWriter(buf, fieldnames=fieldnames)
		writer.writeheader()
		for row in rows:
			writer.writerow({k: _safe_csv_cell(row.get(k)) for k in fieldnames})
		return buf.getvalue()

	@staticmethod
	def export_to_html(title: str, rows: Sequence[Mapping[str, Any]]) -> str:
		"""Export rows to an HTML-escaped printable/PDF-ready table."""
		safe_title = html.escape(title)
		if not rows:
			return f"<!doctype html><html><head><meta charset='utf-8'><title>{safe_title}</title></head><body><h1>{safe_title}</h1><p>Tidak ada data.</p></body></html>"
		fieldnames = list(rows[0].keys())
		header = "".join(f"<th>{html.escape(str(k))}</th>" for k in fieldnames)
		body_rows = []
		for row in rows:
			cells = "".join(f"<td>{html.escape('' if row.get(k) is None else str(row.get(k)))}</td>" for k in fieldnames)
			body_rows.append(f"<tr>{cells}</tr>")
		body = "".join(body_rows)
		return (
			f"<!doctype html><html><head><meta charset='utf-8'><title>{safe_title}</title></head>"
			f"<body><h1>{safe_title}</h1><table><thead><tr>{header}</tr></thead><tbody>{body}</tbody></table></body></html>"
		)

	def backup_snapshot(self, actor: str) -> str:
		"""Serialize full system state as JSON for database backup (Bab 18)."""
		self._require_role(actor, ("FRONT_OFFICE", "OWNER"))
		payload = {
			"default_hold_hours": self.default_hold_hours,
			"sequences": {
				"guest": self._seq_guest,
				"booking": self._seq_booking,
				"alloc": self._seq_alloc,
				"hk": self._seq_hk,
				"mt": self._seq_mt,
				"hist": self._seq_hist,
				"audit": self._seq_audit,
			},
			"users": [u.__dict__ for u in self.users.values()],
			"rooms": [r.__dict__ for r in self.rooms.values()],
			"guests": [g.__dict__ for g in self.guests.values()],
			"reservations": [
				{
					**r.__dict__,
					"check_in_date": r.check_in_date.isoformat(),
					"check_out_date": r.check_out_date.isoformat(),
					"hold_expires_at": r.hold_expires_at.isoformat() if r.hold_expires_at else None,
					"created_at": r.created_at.isoformat(),
					"checked_in_at": r.checked_in_at.isoformat() if r.checked_in_at else None,
					"checked_out_at": r.checked_out_at.isoformat() if r.checked_out_at else None,
				}
				for r in self.reservations.values()
			],
			"reservation_rooms": [rr.__dict__ for rr in self.reservation_rooms.values()],
			"housekeeping_reports": [
				{
					**r.__dict__,
					"cleaning_date": r.cleaning_date.isoformat(),
					"start_time": r.start_time.isoformat(),
					"end_time": r.end_time.isoformat(),
					"received_at": r.received_at.isoformat(),
					"verified_at": r.verified_at.isoformat() if r.verified_at else None,
				}
				for r in self.housekeeping_reports.values()
			],
			"maintenance_reports": [
				{
					**r.__dict__,
					"report_date": r.report_date.isoformat(),
					"completed_date": r.completed_date.isoformat() if r.completed_date else None,
					"verified_at": r.verified_at.isoformat() if r.verified_at else None,
				}
				for r in self.maintenance_reports.values()
			],
			"room_status_history": [
				{**h.__dict__, "timestamp": h.timestamp.isoformat()}
				for h in self._room_status_history
			],
			"audit_logs": [
				{**a.__dict__, "timestamp": a.timestamp.isoformat()}
				for a in self._audit_logs
			],
		}
		return json.dumps(payload, ensure_ascii=False, sort_keys=True)

	def restore_snapshot(self, actor: str, snapshot_json: str) -> None:
		"""Restore full system state from backup JSON (FO only)."""
		self._require_role(actor, ("FRONT_OFFICE",))
		try:
			data = json.loads(snapshot_json)
		except json.JSONDecodeError as exc:
			raise HopeValidationError(f"Snapshot JSON tidak valid: {exc}") from exc

		self.default_hold_hours = int(data["default_hold_hours"])
		seq = data["sequences"]
		self._seq_guest = int(seq["guest"])
		self._seq_booking = int(seq["booking"])
		self._seq_alloc = int(seq["alloc"])
		self._seq_hk = int(seq["hk"])
		self._seq_mt = int(seq["mt"])
		self._seq_hist = int(seq["hist"])
		self._seq_audit = int(seq["audit"])

		self.users = {u["username"]: UserAccount(**u) for u in data["users"]}
		self.rooms = {r["room_number"]: MasterRoom(**r) for r in data["rooms"]}
		self.guests = {g["guest_id"]: MasterGuest(**g) for g in data["guests"]}
		self.reservations = {
			r["booking_id"]: Reservation(
				booking_id=r["booking_id"],
				guest_id=r["guest_id"],
				check_in_date=date.fromisoformat(r["check_in_date"]),
				check_out_date=date.fromisoformat(r["check_out_date"]),
				guest_count=r["guest_count"],
				status=r["status"],
				payment_status=r["payment_status"],
				source=r["source"],
				notes=r["notes"],
				hold_expires_at=_as_datetime(r["hold_expires_at"], "hold_expires_at"),
				created_at=datetime.fromisoformat(r["created_at"]),
				created_by=r["created_by"],
				checked_in_at=_as_datetime(r["checked_in_at"], "checked_in_at"),
				checked_in_by=r["checked_in_by"],
				checked_out_at=_as_datetime(r["checked_out_at"], "checked_out_at"),
				checked_out_by=r["checked_out_by"],
			)
			for r in data["reservations"]
		}
		self.reservation_rooms = {
			rr["allocation_id"]: ReservationRoom(**rr) for rr in data["reservation_rooms"]
		}
		self.housekeeping_reports = {
			r["report_number"]: HousekeepingReport(
				report_number=r["report_number"],
				room_number=r["room_number"],
				staff_name=r["staff_name"],
				cleaning_date=date.fromisoformat(r["cleaning_date"]),
				start_time=time.fromisoformat(r["start_time"]),
				end_time=time.fromisoformat(r["end_time"]),
				work_result=r["work_result"],
				cleanliness_condition=r["cleanliness_condition"],
				facility_condition=r["facility_condition"],
				notes=r["notes"],
				verification_status=r["verification_status"],
				received_at=datetime.fromisoformat(r["received_at"]),
				fo_verifier=r["fo_verifier"],
				verified_at=_as_datetime(r["verified_at"], "verified_at"),
				inspection_result=r["inspection_result"],
				rejection_reason=r["rejection_reason"],
			)
			for r in data["housekeeping_reports"]
		}
		self.maintenance_reports = {
			r["report_number"]: MaintenanceReport(
				report_number=r["report_number"],
				room_number=r["room_number"],
				report_date=date.fromisoformat(r["report_date"]),
				damage_type=r["damage_type"],
				damage_description=r["damage_description"],
				reporter=r["reporter"],
				pic_maintenance=r["pic_maintenance"],
				work_status=r["work_status"],
				completed_date=date.fromisoformat(r["completed_date"]) if r["completed_date"] else None,
				repair_result=r["repair_result"],
				fo_verification=r["fo_verification"],
				fo_verifier=r["fo_verifier"],
				verified_at=_as_datetime(r["verified_at"], "verified_at"),
				target_status=r["target_status"],
				rejection_reason=r["rejection_reason"],
			)
			for r in data["maintenance_reports"]
		}
		self._room_status_history = [
			RoomStatusHistory(
				history_id=h["history_id"],
				timestamp=datetime.fromisoformat(h["timestamp"]),
				room_number=h["room_number"],
				old_status=h["old_status"],
				new_status=h["new_status"],
				user=h["user"],
				reason=h["reason"],
				reference_id=h["reference_id"],
			)
			for h in data["room_status_history"]
		]
		self._audit_logs = [
			AuditLogEntry(
				log_id=a["log_id"],
				timestamp=datetime.fromisoformat(a["timestamp"]),
				user=a["user"],
				action=a["action"],
				entity_type=a["entity_type"],
				entity_id=a["entity_id"],
				details=a["details"],
			)
			for a in data["audit_logs"]
		]
