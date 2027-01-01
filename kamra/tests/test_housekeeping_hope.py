"""Pure unit + structural checks for The Hope Heritage Housekeeping module.

Validates without requiring a live Frappe DB:
1. Mandatory 6-point room checklist & specific checklists for all 5 Public Areas.
2. Incomplete checklists are strictly rejected with missing item labels.
3. Priority bucket ordering: Back-to-Back (1) > FO Rejected (2) > Dirty Reguler (3)
   > Pending FO Verify (4) > Ready (5) > Occupied (6) > Maintenance (7).
4. All whitelisted endpoints use @require_perm and never @require_roles.
"""

from __future__ import annotations

import ast
import json
import os
import unittest

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


class TestHousekeepingHopePure(unittest.TestCase):
	def _read_src(self) -> str:
		path = os.path.join(REPO_ROOT, "kamra", "housekeeping_hope.py")
		with open(path, encoding="utf-8") as f:
			return f.read()

	def _exec_helpers(self) -> dict:
		src = self._read_src()
		tree = ast.parse(src)
		wanted = {
			"ROOM_CHECKLIST_ITEMS",
			"AREA_CHECKLIST_ITEMS",
			"DEFAULT_AREA_CHECKLIST",
			"checklist_for_area",
			"validate_mandatory_checklist",
			"room_priority_bucket",
		}
		nodes = []
		for n in tree.body:
			if isinstance(n, ast.FunctionDef) and n.name in wanted:
				nodes.append(n)
			elif isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name) and n.target.id in wanted:
				nodes.append(n)
		ns: dict = {"json": json}
		exec(compile(ast.Module(body=nodes, type_ignores=[]), "housekeeping_hope.py", "exec"), ns)
		return ns

	def test_01_room_and_five_area_checklists_defined(self):
		ns = self._exec_helpers()
		self.assertEqual(len(ns["ROOM_CHECKLIST_ITEMS"]), 6)
		areas = ns["AREA_CHECKLIST_ITEMS"]
		self.assertEqual(
			set(areas.keys()),
			{"Taman", "Auditorium", "Kolam Renang", "Area Bermain Anak", "Rooftop"},
		)
		for name, items in areas.items():
			self.assertGreaterEqual(len(items), 4, f"{name} should have at least 4 checklist items")

	def test_02_mandatory_checklist_validation_rejects_partial(self):
		ns = self._exec_helpers()
		items = ns["ROOM_CHECKLIST_ITEMS"]
		fn = ns["validate_mandatory_checklist"]

		missing_all = fn(items, [])
		self.assertEqual(len(missing_all), 6)

		partial_keys = [i["key"] for i in items[:-1]]
		missing_one = fn(items, partial_keys)
		self.assertEqual(len(missing_one), 1)
		self.assertEqual(missing_one[0], items[-1]["label"])

		all_keys = [i["key"] for i in items]
		self.assertEqual(fn(items, all_keys), [])
		self.assertEqual(fn(items, json.dumps(all_keys)), [])

	def test_03_priority_queue_ordering_without_sla(self):
		ns = self._exec_helpers()
		fn = ns["room_priority_bucket"]

		r_b2b = fn(occupancy_status="Vacant", housekeeping_status="Dirty", has_arrival_today=True, was_fo_rejected=False)
		r_rej = fn(occupancy_status="Vacant", housekeeping_status="Dirty", has_arrival_today=False, was_fo_rejected=True)
		r_reg = fn(occupancy_status="Vacant", housekeeping_status="Dirty", has_arrival_today=False, was_fo_rejected=False)
		r_ver = fn(occupancy_status="Vacant", housekeeping_status="Clean", has_arrival_today=False, was_fo_rejected=False)
		r_rdy = fn(occupancy_status="Vacant", housekeeping_status="Ready", has_arrival_today=False, was_fo_rejected=False)
		r_occ = fn(occupancy_status="Occupied", housekeeping_status="Dirty", has_arrival_today=False, was_fo_rejected=False)
		r_mnt = fn(occupancy_status="Vacant", housekeeping_status="Out of Order", has_arrival_today=False, was_fo_rejected=False)

		self.assertEqual([r_b2b[0], r_rej[0], r_reg[0], r_ver[0], r_rdy[0], r_occ[0], r_mnt[0]], [1, 2, 3, 4, 5, 6, 7])
		self.assertEqual(r_b2b[1], "URGENT_BACK_TO_BACK")
		self.assertEqual(r_rej[1], "FO_REJECTED")

	def test_04_all_whitelisted_endpoints_use_require_perm_never_require_roles(self):
		tree = ast.parse(self._read_src())
		whitelisted = []
		for node in ast.walk(tree):
			if not isinstance(node, ast.FunctionDef):
				continue
			dec_names = []
			for d in node.decorator_list:
				func = d.func if isinstance(d, ast.Call) else d
				if isinstance(func, ast.Attribute):
					dec_names.append(func.attr)
				elif isinstance(func, ast.Name):
					dec_names.append(func.id)
			self.assertNotIn("require_roles", dec_names, f"{node.name} must not use require_roles")
			if "whitelist" in dec_names:
				whitelisted.append(node.name)
				self.assertIn("require_perm", dec_names, f"{node.name} missing @require_perm")
		self.assertGreaterEqual(len(whitelisted), 6)


if __name__ == "__main__":
	unittest.main()
