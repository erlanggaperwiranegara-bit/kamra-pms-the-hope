"""The Hope Heritage — Operational Controls (P0-P3).

Single write path over Kamra's canonical DocTypes:
- Split payments (`Cash` + change, `QRIS` + confirmed flag, `Bank Transfer` +
  target account & proof, `Card`/EDC) delegate to `kamra.api.add_folio_payment`
  and enrich the inserted `Folio Payment` row with shift & cash metadata.
- Security Deposit stays separate from room revenue (`payment_kind='Security Deposit'`).
- Daily FO Shift (Pagi / Sore / Malam) & Cash Handover to Finance reuse
  `Cashier Session` & `Shift Handover`.
- Supervisor PIN overrides (void, refund, discount, override check-in, emergency
  Maintenance -> READY) validate against `Cashier PIN` via
  `kamra.authz.verify_supervisor` and write an immutable `Hope Audit Log` row.
"""

from __future__ import annotations

import json

import frappe
from frappe import _
from frappe.utils import cint, flt, now_datetime

from kamra.authz import ADMIN, assert_property_access, require_perm, verify_supervisor
from kamra.settings import clear_cache, write_kv

BANK_ACCOUNTS_KEY = "hope_bank_accounts"
THERMAL_WIDTH_KEY = "hope_thermal_width"
SHIFT_LABEL_KEY = "hope_shift_labels"
SUPERVISOR_ROLES = {"Front Desk", "Finance", *ADMIN}

DEFAULT_BANK_ACCOUNTS = [
	{"bank": "BCA", "account_no": "123-456-7890", "holder": "The Hope Heritage"},
	{"bank": "Mandiri", "account_no": "139-00-1234567-8", "holder": "The Hope Heritage"},
]


def _read_kv_json(prop: str, key: str, default):
	raw = frappe.db.get_value(
		"Property Setting", {"property": prop, "setting_key": key}, "value"
	)
	if not raw:
		return default
	try:
		return json.loads(raw)
	except Exception:
		return default


def _resolve_property(property: str | None) -> str:
	name = property or frappe.db.get_value("Property", {"property_name": "The Hope Heritage"}, "name")
	if not name:
		frappe.throw("Properti The Hope Heritage belum ditemukan.")
	assert_property_access(name)
	return name


def append_hope_audit(
	property: str,
	action_type: str,
	reason: str = "",
	*,
	supervisor_user: str | None = None,
	target_doctype: str | None = None,
	target_name: str | None = None,
	shift_session: str | None = None,
	payload: dict | None = None,
):
	"""Write an immutable `Hope Audit Log` record (never throws away a failed audit)."""
	if not frappe.db.exists("DocType", "Hope Audit Log"):
		return None
	doc = frappe.get_doc({
		"doctype": "Hope Audit Log",
		"property": property,
		"action_type": action_type,
		"actor_user": frappe.session.user,
		"supervisor_user": supervisor_user,
		"shift_session": shift_session,
		"target_doctype": target_doctype,
		"target_name": target_name,
		"created_on": now_datetime(),
		"reason": (reason or "").strip(),
		"payload_json": json.dumps(payload or {}, default=str),
	})
	doc.insert(ignore_permissions=True)
	return doc.name


def _active_shift_name(prop: str) -> str | None:
	return frappe.db.get_value(
		"Cashier Session",
		{"property": prop, "status": "Open"},
		"name",
		order_by="opened_at desc",
	)


def _compute_shift_totals(prop: str, session_name: str) -> dict:
	"""Compute real-time receipts from `Folio Payment` rows tagged with this shift
	(plus any `Cashier Transaction` paid-outs / drops)."""
	sess = frappe.db.get_value(
		"Cashier Session",
		session_name,
		["name", "user", "business_date", "status", "opening_float", "opened_at",
		 "paid_outs", "drops", "petty_cash", "counted_cash", "variance"],
		as_dict=True,
	)
	if not sess:
		return {}

	labels = _read_kv_json(prop, SHIFT_LABEL_KEY, {}) or {}
	shift_label = labels.get(session_name) or "Shift FO"

	payments = frappe.get_all(
		"Folio Payment",
		filters={"parenttype": "Folio", "shift_session": session_name, "is_voided": 0},
		fields=["mode", "amount", "payment_kind"],
	)
	cash = qris = transfer = card = other = refunds = deposit_held = 0.0
	for p in payments:
		amt = flt(p.amount)
		if p.payment_kind == "Refund":
			refunds += abs(amt)
			if p.mode == "Cash":
				cash -= abs(amt)
			continue
		if p.payment_kind == "Security Deposit":
			deposit_held += amt
		if p.mode == "Cash":
			cash += amt
		elif p.mode in ("QRIS", "UPI"):
			qris += amt
		elif p.mode == "Bank Transfer":
			transfer += amt
		elif p.mode == "Card":
			card += amt
		else:
			other += amt

	petty = 0.0
	drops = 0.0
	if frappe.db.exists("DocType", "Cashier Transaction"):
		for tx in frappe.get_all(
			"Cashier Transaction",
			filters={"session": session_name},
			fields=["kind", "amount"],
		):
			t = (tx.kind or "").lower()
			if t == "drop":
				drops += flt(tx.amount)
			elif t in ("petty cash", "paid out"):
				petty += flt(tx.amount)

	petty = max(petty, flt(sess.petty_cash or 0) + flt(sess.paid_outs or 0))
	drops = max(drops, flt(sess.drops or 0))
	opening = flt(sess.opening_float or 0)
	expected_cash = round(opening + cash - petty - drops)
	user_name = frappe.db.get_value("User", sess.user, "full_name") or sess.user

	return {
		"session": sess.name,
		"shift_name": shift_label,
		"user": sess.user,
		"user_name": user_name,
		"business_date": str(sess.business_date),
		"opened_at": str(sess.opened_at)[:16] if sess.opened_at else "",
		"status": sess.status,
		"opening_float": round(opening),
		"cash": round(cash),
		"qris": round(qris),
		"bank_transfer": round(transfer),
		"card": round(card),
		"other": round(other),
		"refunds": round(refunds),
		"deposit_held": round(deposit_held),
		"petty_cash": round(petty),
		"cash_drops": round(drops),
		"expected_cash": expected_cash,
		"payment_count": len(payments),
		"total_non_cash": round(qris + transfer + card + other),
		"total_collected": round(cash + qris + transfer + card + other),
	}


@frappe.whitelist()
@require_perm("Folio", "view_folio")
def hope_shift_status(property: str | None = None):
	"""Return active FO shift with real-time Finance handover totals, bank master
	accounts, thermal printer width, recent handovers, and supervisor candidates."""
	prop = _resolve_property(property)
	sess_name = _active_shift_name(prop)
	active = _compute_shift_totals(prop, sess_name) if sess_name else None

	handovers = []
	if frappe.db.exists("DocType", "Shift Handover"):
		handovers = frappe.get_all(
			"Shift Handover",
			filters={"property": prop},
			fields=[
				"name", "shift", "shift_date", "status", "handed_over_to",
				"opening_cash", "cash_collected", "payouts", "closing_cash", "handover_notes",
			],
			order_by="creation desc",
			limit=10,
		)

	audit_recent = []
	if frappe.db.exists("DocType", "Hope Audit Log"):
		audit_recent = frappe.get_all(
			"Hope Audit Log",
			filters={"property": prop},
			fields=["name", "action_type", "actor_user", "supervisor_user", "reason", "target_name", "created_on"],
			order_by="created_on desc",
			limit=20,
		)

	supervisors = []
	for u in frappe.get_all("User", filters={"enabled": 1}, fields=["name", "full_name"]):
		roles = set(frappe.get_roles(u.name))
		if roles & {"Hotel Admin", "System Manager", "Administrator", "Finance"}:
			supervisors.append({
				"user": u.name,
				"full_name": u.full_name or u.name,
				"has_pin": bool(frappe.db.exists("Cashier PIN", u.name)),
			})

	return {
		"property": prop,
		"active_shift": active,
		"bank_accounts": _read_kv_json(prop, BANK_ACCOUNTS_KEY, DEFAULT_BANK_ACCOUNTS),
		"thermal_width": _read_kv_json(prop, THERMAL_WIDTH_KEY, "80mm"),
		"handovers": handovers,
		"audit_logs": audit_recent,
		"supervisors": supervisors,
	}


@frappe.whitelist(methods=["POST"])
@require_perm("Folio", "bill")
def hope_open_shift(
	property: str | None = None,
	shift_name: str = "Pagi",
	opening_float: float = 0,
):
	"""Open a daily FO Shift (`Pagi` / `Sore` / `Malam`) backed by `Cashier Session`."""
	prop = _resolve_property(property)
	existing = _active_shift_name(prop)
	if existing:
		return {"ok": True, "already_open": True, "shift": _compute_shift_totals(prop, existing)}

	from kamra.cashier import open_session
	s_label = (shift_name or "Pagi").strip()
	if s_label not in ("Pagi", "Sore", "Malam"):
		s_label = "Pagi"
	sess = open_session(property=prop, opening_float=max(0.0, flt(opening_float or 0)))
	sess_name = sess["name"] if isinstance(sess, dict) else sess.name

	labels = _read_kv_json(prop, SHIFT_LABEL_KEY, {}) or {}
	labels[sess_name] = s_label
	write_kv(prop, SHIFT_LABEL_KEY, labels)
	clear_cache(prop)

	append_hope_audit(
		prop, "shift_open", f"Buka Shift {s_label} dengan modal awal Rp{round(flt(opening_float)):,}".replace(",", "."),
		target_doctype="Cashier Session", target_name=sess_name, shift_session=sess_name,
		payload={"shift_name": s_label, "opening_float": flt(opening_float)},
	)
	return {"ok": True, "shift": _compute_shift_totals(prop, sess_name)}


@frappe.whitelist(methods=["POST"])
@require_perm("Folio", "bill")
def hope_shift_cash_movement(
	session: str,
	kind: str,
	amount: float,
	reason: str,
):
	"""Record Petty Cash expense or Cash Drop (setor brankas / titip Finance)."""
	sess = frappe.get_doc("Cashier Session", session)
	assert_property_access(sess.property)
	if sess.status != "Open":
		frappe.throw("Shift sudah ditutup.")
	amt = flt(amount or 0)
	if amt <= 0:
		frappe.throw("Nominal harus lebih dari Rp0.")
	note = (reason or "").strip()
	if not note:
		frappe.throw("Alasan / keterangan wajib diisi.")

	kind_norm = (kind or "").strip().lower()
	if kind_norm in ("petty", "petty_cash", "kas_kecil"):
		frappe.db.set_value("Cashier Session", session, "petty_cash", flt(sess.petty_cash or 0) + amt)
		txn_label = "Petty Cash"
	elif kind_norm in ("drop", "cash_drop", "setor_brankas", "setor_finance"):
		frappe.db.set_value("Cashier Session", session, "drops", flt(sess.drops or 0) + amt)
		txn_label = "Cash Drop"
	else:
		frappe.throw("Jenis mutasi kas tidak valid (petty_cash / cash_drop).")

	if frappe.db.exists("DocType", "Cashier Transaction"):
		frappe.get_doc({
			"doctype": "Cashier Transaction",
			"session": session,
			"property": sess.property,
			"kind": "Drop" if txn_label == "Cash Drop" else "Petty Cash",
			"mode": "Cash",
			"amount": amt,
			"notes": note,
			"posted_by": frappe.session.user,
			"posted_at": now_datetime(),
		}).insert(ignore_permissions=True)

	append_hope_audit(
		sess.property, f"shift_{txn_label.lower().replace(' ', '_')}", note,
		target_doctype="Cashier Session", target_name=session, shift_session=session,
		payload={"amount": amt, "kind": txn_label},
	)
	return {"ok": True, "shift": _compute_shift_totals(sess.property, session)}


@frappe.whitelist(methods=["POST"])
@require_perm("Folio", "bill")
def hope_close_and_handover_shift(
	session: str,
	counted_cash: float,
	handed_over_to: str = "",
	handover_notes: str = "",
	issues_checklist: str = "",
	logbook_notes: str = "",
	lost_found_notes: str = "",
):
	"""Close active FO Shift and record daily Cash Handover to Finance / next shift."""
	sess = frappe.get_doc("Cashier Session", session)
	assert_property_access(sess.property)
	if sess.status != "Open":
		frappe.throw("Shift sudah ditutup sebelumnya.")

	totals = _compute_shift_totals(sess.property, session)
	counted = round(flt(counted_cash or 0))
	expected = round(flt(totals["expected_cash"]))
	variance = counted - expected

	summary_notes = "\n".join(x for x in [
		f"Shift {totals['shift_name']} · Kas diharapkan: Rp{expected:,} · Fisik disetor: Rp{counted:,} · Selisih: Rp{variance:,}".replace(",", "."),
		f"Non-Tunai: QRIS Rp{totals['qris']:,} | Transfer Rp{totals['bank_transfer']:,} | EDC Rp{totals['card']:,}".replace(",", "."),
		f"Uang Jaminan ditahan: Rp{totals['deposit_held']:,}".replace(",", ".") if totals["deposit_held"] else "",
		f"Penerima Finance/Shift: {handed_over_to}" if handed_over_to else "",
		f"Area/Kamar Bermasalah: {issues_checklist}" if issues_checklist else "",
		f"Logbook Kejadian/Komplain: {logbook_notes}" if logbook_notes else "",
		f"Lost & Found: {lost_found_notes}" if lost_found_notes else "",
		f"Catatan: {handover_notes}" if handover_notes else "",
	] if x)

	from kamra.cashier import close_session
	close_session(session=session, counted_cash=counted, notes=summary_notes)

	if frappe.db.exists("DocType", "Shift Handover"):
		ho = frappe.get_doc({
			"doctype": "Shift Handover",
			"property": sess.property,
			"shift": totals["shift_name"],
			"shift_date": totals["business_date"],
			"status": "Submitted",
			"handed_over_to": handed_over_to or "Tim Finance",
			"opening_cash": totals["opening_float"],
			"cash_collected": totals["cash"],
			"payouts": totals["petty_cash"] + totals["cash_drops"],
			"closing_cash": counted,
			"handover_notes": summary_notes,
		})
		ho.insert(ignore_permissions=True)

	append_hope_audit(
		sess.property, "shift_close_handover", summary_notes,
		target_doctype="Cashier Session", target_name=session, shift_session=session,
		payload={"expected_cash": expected, "counted_cash": counted, "variance": variance,
		         "qris": totals["qris"], "transfer": totals["bank_transfer"], "card": totals["card"],
		         "handed_over_to": handed_over_to},
	)
	return {"ok": True, "expected_cash": expected, "counted_cash": counted,
	        "variance": variance, "totals": totals}


@frappe.whitelist(methods=["POST"])
@require_perm("Folio", "bill")
def hope_receive_payment(
	reservation: str | None = None,
	folio: str | None = None,
	amount: float = 0,
	mode: str = "Cash",
	payment_kind: str = "Payment",
	cash_received: float = 0,
	reference: str | None = None,
	target_account: str | None = None,
	proof_url: str | None = None,
	qris_confirmed: int = 0,
	card_network: str | None = None,
	card_last4: str | None = None,
	idempotency_key: str | None = None,
):
	"""Canonical fast split-payment endpoint for Booking Baru, Kedatangan Hari Ini,
	and In-House cards. Always appends a new `Folio Payment` row (never overwrites)."""
	from kamra.api import add_folio_payment
	from kamra.finance_hope import finance_ensure_folio

	amt = round(flt(amount or 0))
	if amt <= 0:
		frappe.throw("Nominal pembayaran harus lebih dari Rp0.")

	if not folio:
		if not reservation:
			frappe.throw("Pilih reservasi atau folio terlebih dahulu.")
		ensured = finance_ensure_folio(reservation)
		folio = ensured["folio"]

	folio_doc = frappe.get_doc("Folio", folio)
	assert_property_access(folio_doc.property)
	prop = folio_doc.property

	# Require active FO shift when policy enabled
	shift_session = _active_shift_name(prop)

	mode_clean = (mode or "Cash").strip()
	if mode_clean not in ("Cash", "QRIS", "Bank Transfer", "Card"):
		frappe.throw("Metode pembayaran harus Cash, QRIS, Bank Transfer, atau Card.")

	change_given = 0.0
	cash_rec = 0.0
	if mode_clean == "Cash":
		cash_rec = round(flt(cash_received or amt))
		if cash_rec < amt:
			frappe.throw("Uang diterima tidak boleh lebih kecil dari nominal yang dibayar.")
		change_given = cash_rec - amt
	elif mode_clean == "QRIS" and not cint(qris_confirmed):
		frappe.throw("Centang konfirmasi 'Dana sudah masuk di mutasi/merchant' untuk pembayaran QRIS.")

	kind_clean = payment_kind if payment_kind in ("Payment", "Advance", "Security Deposit") else "Payment"
	res_id = reservation or folio_doc.reservation

	# Delegate write to Kamra's single payment writer
	add_folio_payment(
		folio=folio,
		mode=mode_clean,
		amount=amt,
		reference=(reference or "").strip() or None,
		kind=kind_clean,
		idempotency_key=idempotency_key or None,
		card_network=(card_network or "").strip() or None,
		card_last4=(card_last4 or "").strip() or None,
	)

	# Enrich the newly inserted Folio Payment row with Hope audit/shift/cash/invoice_no details
	from frappe.model.naming import make_autoname
	year = str(now_datetime())[:4]
	pay_invoice_no = make_autoname(f"INV-{year}-.#####")
	new_fp = frappe.db.get_value(
		"Folio Payment",
		{"parent": folio, "parenttype": "Folio"},
		"name",
		order_by="idx desc",
	)
	if new_fp:
		frappe.db.set_value("Folio Payment", new_fp, {
			"invoice_no": pay_invoice_no,
			"cash_received": cash_rec,
			"change_given": change_given,
			"target_account": (target_account or "").strip(),
			"proof_url": (proof_url or "").strip(),
			"qris_confirmed": 1 if cint(qris_confirmed) else 0,
			"shift_session": shift_session,
			"created_by_user": frappe.session.user,
		})

	# Keep Reservation.advance_paid synced for Payment/Advance (NEVER for Security Deposit)
	if res_id and kind_clean != "Security Deposit":
		non_dep_paid = sum(
			flt(p.amount)
			for p in frappe.get_all(
				"Folio Payment",
				filters={"parent": folio, "parenttype": "Folio", "is_voided": 0},
				fields=["amount", "payment_kind"],
			)
			if p.payment_kind in ("Payment", "Advance")
		)
		frappe.db.set_value("Reservation", res_id, "advance_paid", max(0.0, round(non_dep_paid)))

	append_hope_audit(
		prop, f"payment_{kind_clean.lower().replace(' ', '_')}",
		f"{mode_clean} Rp{amt:,}" + (f" (ref: {reference})" if reference else ""),
		target_doctype="Folio", target_name=folio, shift_session=shift_session,
		payload={"reservation": res_id, "mode": mode_clean, "amount": amt,
		         "cash_received": cash_rec, "change_given": change_given,
		         "target_account": target_account, "payment_kind": kind_clean},
	)

	# Return fresh single-source-of-truth balance summary
	from kamra.api import _deposit_state
	res_doc = frappe.get_doc("Reservation", res_id) if res_id else None
	dep = _deposit_state(res_doc) if res_doc else None
	return {
		"ok": True,
		"folio": folio,
		"payment_row": new_fp,
		"invoice_no": pay_invoice_no,
		"amount": amt,
		"change_given": change_given,
		"shift_session": shift_session,
		"deposit": dep,
	}


@frappe.whitelist(methods=["POST"])
@require_perm("Folio", "bill")
def hope_supervisor_action(
	property: str | None,
	action_type: str,
	supervisor: str,
	pin: str,
	reason: str,
	target_doctype: str,
	target_name: str,
):
	"""Verify Supervisor PIN + mandatory reason, log immutable `Hope Audit Log`,
	and execute privileged override (Check-In belum lunas / Maintenance->READY)."""
	prop = _resolve_property(property)
	note = (reason or "").strip()
	if not note:
		frappe.throw("Alasan tertulis wajib diisi untuk tindakan override Supervisor.")
	approved_by = verify_supervisor(prop, supervisor, pin)
	shift_session = _active_shift_name(prop)

	append_hope_audit(
		prop, action_type, note,
		supervisor_user=approved_by,
		target_doctype=target_doctype,
		target_name=target_name,
		shift_session=shift_session,
	)

	if action_type == "override_maintenance_ready" and target_doctype == "Room":
		from kamra.front_office_hope import fo_verify_room
		return fo_verify_room(
			room=target_name,
			decision="approve",
			reason=f"[Override Supervisor {approved_by}] {note}",
			target_after_maintenance="Ready",
			supervisor_override=1,
		)

	return {"ok": True, "approved_by": approved_by, "action_type": action_type}


@frappe.whitelist(methods=["POST"])
@require_perm("Property", "configure")
def hope_save_printer_and_banks(
	property: str | None = None,
	thermal_width: str = "80mm",
	bank_accounts=None,
):
	"""Configure default Thermal width (`58mm` / `80mm`) and transfer bank accounts."""
	prop = _resolve_property(property)
	width = "58mm" if thermal_width == "58mm" else "80mm"
	write_kv(prop, THERMAL_WIDTH_KEY, width)
	if bank_accounts is not None:
		parsed = json.loads(bank_accounts) if isinstance(bank_accounts, str) else bank_accounts
		if isinstance(parsed, list):
			write_kv(prop, BANK_ACCOUNTS_KEY, parsed)
	clear_cache(prop)
	return {"ok": True, "thermal_width": width}
