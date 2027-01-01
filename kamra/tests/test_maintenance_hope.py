"""Pure unit + structural checks for The Hope Heritage Maintenance module.

Validates without requiring a live Frappe DB:
1. Default Preventive Maintenance schedules cover all 5 Public Areas + Gedung Timur & Barat.
2. Preventive due-date classification: OVERDUE (< 0d), DUE_SOON (0..3d), SCHEDULED (> 3d).
3. Ticket sort order prioritizes active FO Lock Requests & Urgent items first, then Resolved
   (Menunggu ACC FO), then Closed.
4. Repair cost validation rejects negative values.
5. All whitelisted endpoints use @require_perm and never legacy @require_roles.
"""

from __future__ import annotations

import ast
import os
import unittest
from datetime import date

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


def _getdate(val):
	if isinstance(val, date):
		return val
	return date.fromisoformat(str(val)[:10])


class TestMaintenanceHopePure(unittest.TestCase):
	def _read_src(self) -> str:
		path = os.path.join(REPO_ROOT, "kamra", "maintenance_hope.py")
		with open(path, encoding="utf-8") as f:
			return f.read()

	def _exec_helpers(self) -> dict:
		src = self._read_src()
		tree = ast.parse(src)
		wanted = {
			"PRIORITY_RANK",
			"STATUS_RANK",
			"DEFAULT_PREVENTIVE_SCHEDULES",
			"compute_preventive_due_status",
			"ticket_sort_key",
			"validate_repair_cost",
		}
		nodes = []
		for n in tree.body:
			if isinstance(n, ast.FunctionDef) and n.name in wanted:
				nodes.append(n)
			elif isinstance(n, ast.Assign):
				if any(isinstance(t, ast.Name) and t.id in wanted for t in n.targets):
					nodes.append(n)
			elif isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name) and n.target.id in wanted:
				nodes.append(n)
		ns: dict = {
			"date": date,
			"getdate": _getdate,
			"nowdate": lambda: "2027-01-10",
			"cint": lambda v: int(v or 0),
			"flt": lambda v: float(v or 0),
		}
		exec(compile(ast.Module(body=nodes, type_ignores=[]), "maintenance_hope.py", "exec"), ns)
		return ns

	def test_01_default_preventive_schedules_cover_all_5_areas_and_buildings(self):
		ns = self._exec_helpers()
		schedules = ns["DEFAULT_PREVENTIVE_SCHEDULES"]
		area_matches = {s.get("area_match") for s in schedules if s.get("area_match")}
		self.assertEqual(
			area_matches,
			{"Taman", "Auditorium", "Kolam Renang", "Area Bermain Anak", "Rooftop"},
		)
		buildings = {s.get("building") for s in schedules if s.get("building")}
		self.assertIn("Gedung Timur", buildings)
		self.assertIn("Gedung Barat", buildings)
		self.assertGreaterEqual(len(schedules), 8)

	def test_02_preventive_due_status_classification(self):
		ns = self._exec_helpers()
		fn = ns["compute_preventive_due_status"]
		today = date(2027, 1, 10)
		self.assertEqual(fn(date(2027, 1, 8), today), ("OVERDUE", -2))
		self.assertEqual(fn(date(2027, 1, 10), today), ("DUE_SOON", 0))
		self.assertEqual(fn(date(2027, 1, 13), today), ("DUE_SOON", 3))
		self.assertEqual(fn(date(2027, 1, 25), today), ("SCHEDULED", 15))

	def test_03_ticket_sort_prioritizes_lock_requests_and_urgent(self):
		ns = self._exec_helpers()
		fn = ns["ticket_sort_key"]
		rows = [
			{"name": "T4", "status": "Closed", "priority": "Urgent", "lock_requested": 0, "creation": "2027-01-01 08:00"},
			{"name": "T3", "status": "Resolved", "priority": "High", "lock_requested": 0, "creation": "2027-01-01 09:00"},
			{"name": "T2", "status": "Open", "priority": "Medium", "lock_requested": 0, "creation": "2027-01-01 10:00"},
			{"name": "T1", "status": "Open", "priority": "High", "lock_requested": 1, "creation": "2027-01-01 11:00"},
		]
		ordered = [r["name"] for r in sorted(rows, key=fn)]
		self.assertEqual(ordered, ["T1", "T2", "T3", "T4"])

	def test_04_validate_repair_cost_rejects_negative(self):
		ns = self._exec_helpers()
		fn = ns["validate_repair_cost"]
		self.assertEqual(fn(0), 0.0)
		self.assertEqual(fn("350000"), 350000.0)
		with self.assertRaises(ValueError):
			fn(-5000)

	def test_05_all_whitelisted_endpoints_use_require_perm_not_require_roles(self):
		tree = ast.parse(self._read_src())
		whitelisted = []
		for node in tree.body:
			if isinstance(node, ast.FunctionDef):
				decs = [ast.unparse(d) for d in node.decorator_list]
				if any("whitelist" in d for d in decs):
					whitelisted.append(node.name)
					self.assertTrue(
						any("require_perm" in d for d in decs),
						f"{node.name} missing @require_perm",
					)
					self.assertFalse(
						any("require_roles" in d for d in decs),
						f"{node.name} must not use legacy @require_roles",
					)
		self.assertGreaterEqual(len(whitelisted), 8)


if __name__ == "__main__":
	unittest.main()
