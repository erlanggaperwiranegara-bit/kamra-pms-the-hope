"""Pure unit + structural checks for kamra/checkin_gate_hope.py (3 Lampu Hijau)."""

from __future__ import annotations

import ast
import os
import sys
import types
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PATH = os.path.join(ROOT, "kamra", "checkin_gate_hope.py")


def _load_compute():
	fake_frappe = types.SimpleNamespace(
		_=lambda s: s,
		whitelist=lambda *a, **kw: (lambda fn: fn),
		session=types.SimpleNamespace(user="Administrator"),
		db=types.SimpleNamespace(),
		utils=types.SimpleNamespace(cint=int, flt=float, now_datetime=lambda: None),
	)
	fake_utils = types.SimpleNamespace(cint=int, flt=float, now_datetime=lambda: None)
	fake_authz = types.SimpleNamespace(
		assert_property_access=lambda p: None,
		require_perm=lambda *a, **kw: (lambda fn: fn),
		verify_supervisor=lambda *a: "admin",
	)
	fake_ops = types.SimpleNamespace(append_hope_audit=lambda *a, **kw: None)
	mods = {
		"frappe": fake_frappe,
		"frappe.utils": fake_utils,
		"kamra.authz": fake_authz,
		"kamra.hope_ops": fake_ops,
	}
	old = {k: sys.modules.get(k) for k in mods}
	sys.modules.update(mods)
	try:
		with open(PATH, encoding="utf-8") as f:
			src = f.read()
		ns: dict = {}
		exec(compile(src, PATH, "exec"), ns)
		return ns["compute_gate_lights"]
	finally:
		for k, v in old.items():
			if v is None:
				sys.modules.pop(k, None)
			else:
				sys.modules[k] = v


class TestCheckInGateHope(unittest.TestCase):
	def test_walk_in_routing_order(self):
		fn = _load_compute()
		r = fn(
			total=220000, paid=0, remaining=220000, ota_prepaid=False,
			rooms_required=1, rooms_ready_assigned=0, rooms_assigned=0,
			has_id=False, has_phone_or_flag=False, terms_accepted=False, has_signature=False,
			mode="walk_in",
		)
		self.assertEqual(r["order"], ["room", "money", "guest"])
		self.assertEqual(r["first_pending"], "room")
		self.assertFalse(r["all_green"])

	def test_ota_prepaid_skips_money_to_room(self):
		fn = _load_compute()
		r = fn(
			total=500000, paid=0, remaining=500000, ota_prepaid=True,
			rooms_required=1, rooms_ready_assigned=0, rooms_assigned=1,
			has_id=False, has_phone_or_flag=True, terms_accepted=False, has_signature=False,
			mode="single",
		)
		self.assertEqual(r["money"], "green")
		self.assertEqual(r["room"], "red")
		self.assertEqual(r["guest"], "yellow")
		self.assertEqual(r["first_pending"], "room")

	def test_group_partial_rooms_is_yellow_and_all_green_unlocks(self):
		fn = _load_compute()
		partial = fn(
			total=1500000, paid=500000, remaining=1000000, ota_prepaid=False,
			rooms_required=3, rooms_ready_assigned=2, rooms_assigned=2,
			has_id=True, has_phone_or_flag=True, terms_accepted=True, has_signature=True,
			mode="group",
		)
		self.assertEqual(partial["money"], "yellow")
		self.assertEqual(partial["room"], "yellow")
		self.assertEqual(partial["guest"], "green")
		self.assertFalse(partial["all_green"])

		done = fn(
			total=1500000, paid=1500000, remaining=0, ota_prepaid=False,
			rooms_required=3, rooms_ready_assigned=3, rooms_assigned=3,
			has_id=True, has_phone_or_flag=True, terms_accepted=True, has_signature=True,
			mode="group",
		)
		self.assertTrue(done["all_green"])

	def test_rbac_uses_require_perm_only(self):
		with open(PATH, encoding="utf-8") as f:
			src = f.read()
		self.assertNotIn("require_roles", src)
		tree = ast.parse(src)
		wl = 0
		for n in ast.walk(tree):
			if isinstance(n, ast.FunctionDef):
				decs = [
					d.func.attr if isinstance(d, ast.Call) and isinstance(d.func, ast.Attribute)
					else d.attr if isinstance(d, ast.Attribute)
					else d.func.id if isinstance(d, ast.Call) and isinstance(d.func, ast.Name)
					else getattr(d, "id", "")
					for d in n.decorator_list
				]
				if "whitelist" in decs:
					wl += 1
					self.assertIn("require_perm", decs, f"{n.name} missing @require_perm")
		self.assertEqual(wl, 4)


if __name__ == "__main__":
	unittest.main()
