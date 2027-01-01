"""Pure structural checks for The Hope Heritage 2D/3D Floorplan (no DB needed)."""

from __future__ import annotations

import ast
import collections
import os
import sys
import types
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PATH = os.path.join(ROOT, "kamra", "floorplan_hope.py")


def _load_slots():
	# Stub frappe & kamra.authz/settings so pure geometry builds without a live site
	fake_frappe = types.SimpleNamespace(
		whitelist=lambda *a, **kw: (lambda fn: fn),
		session=types.SimpleNamespace(user="Administrator"),
	)
	fake_authz = types.SimpleNamespace(
		ADMIN=("System Manager", "Hotel Admin", "Administrator"),
		assert_property_access=lambda p: None,
		require_perm=lambda *a, **kw: (lambda fn: fn),
	)
	fake_settings = types.SimpleNamespace(clear_cache=lambda p: None, write_kv=lambda *a: None)
	old = {k: sys.modules.get(k) for k in ("frappe", "kamra.authz", "kamra.settings")}
	sys.modules["frappe"] = fake_frappe
	sys.modules["kamra.authz"] = fake_authz
	sys.modules["kamra.settings"] = fake_settings
	try:
		ns: dict = {}
		with open(PATH, encoding="utf-8") as f:
			src = f.read()
		exec(compile(src, PATH, "exec"), ns)
		return ns
	finally:
		for k, v in old.items():
			if v is None:
				sys.modules.pop(k, None)
			else:
				sys.modules[k] = v


class TestFloorplanHope(unittest.TestCase):
	def test_pdf_slot_totals_and_buildings(self):
		ns = _load_slots()
		slots = ns["ARCHITECTURAL_SLOTS"]
		self.assertEqual(len(slots), 85)
		self.assertEqual(len({s["slot_id"] for s in slots}), 85)
		self.assertEqual(collections.Counter(s["building"] for s in slots), {"Barat": 39, "Timur": 46})
		self.assertEqual(
			collections.Counter(s["floor"] for s in slots),
			{"B1": 3, "L1": 22, "L2": 34, "L3": 26},
		)
		self.assertEqual(
			collections.Counter(s["unit_type"] for s in slots),
			{"A": 71, "B": 6, "C": 8},
		)

	def test_default_mapping_gives_78_active_and_7_non_room(self):
		ns = _load_slots()
		slots = ns["ARCHITECTURAL_SLOTS"]
		rooms = []
		for bld, fl, cnt in [
			("Barat", "Lantai 1", 10),
			("Barat", "Lantai 2", 17),
			("Barat", "Lantai 3", 13),
			("Timur", "Lantai 1", 9),
			("Timur", "Lantai 2", 17),
			("Timur", "Lantai 3", 12),
		]:
			for i in range(cnt):
				rooms.append({"name": f"THH-{bld[0]}{fl[-1]}{i + 1:02d}", "building": bld, "floor": fl})
		mapping = ns["_compute_default_slot_rooms"](slots, rooms)
		assigned = [v for v in mapping.values() if v is not None]
		unassigned = [v for v in mapping.values() if v is None]
		self.assertEqual(len(assigned), 78)
		self.assertEqual(len(unassigned), 7)

	def test_rbac_uses_require_perm_only(self):
		with open(PATH, encoding="utf-8") as f:
			src = f.read()
		tree = ast.parse(src)
		self.assertNotIn("require_roles", src)
		wl = 0
		for n in ast.walk(tree):
			if isinstance(n, ast.FunctionDef):
				decs = [d.func.attr if isinstance(d, ast.Call) and isinstance(d.func, ast.Attribute)
				        else d.attr if isinstance(d, ast.Attribute)
				        else d.func.id if isinstance(d, ast.Call) and isinstance(d.func, ast.Name)
				        else getattr(d, "id", "") for d in n.decorator_list]
				if "whitelist" in decs:
					wl += 1
					self.assertIn("require_perm", decs, f"{n.name} missing @require_perm")
		self.assertGreaterEqual(wl, 2)


if __name__ == "__main__":
	unittest.main()
