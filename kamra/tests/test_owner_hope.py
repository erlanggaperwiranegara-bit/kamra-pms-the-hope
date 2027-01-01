"""Pure unit + structural checks for The Hope Heritage Owner Executive 360° module."""

from __future__ import annotations

import ast
import os
import unittest
from datetime import date, timedelta

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


def _getdate(val):
	if isinstance(val, date):
		return val
	return date.fromisoformat(str(val)[:10])


class TestOwnerHopePure(unittest.TestCase):
	def _read_src(self) -> str:
		path = os.path.join(REPO_ROOT, "kamra", "owner_hope.py")
		with open(path, encoding="utf-8") as f:
			return f.read()

	def _exec_helpers(self) -> dict:
		src = self._read_src()
		tree = ast.parse(src)
		wanted = {
			"period_date_range",
			"compute_occupancy_metrics",
			"build_executive_alerts",
		}
		nodes = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in wanted]
		ns: dict = {
			"date": date,
			"timedelta": timedelta,
			"getdate": _getdate,
			"nowdate": lambda: "2027-01-15",
			"cint": lambda v: int(v or 0),
			"flt": lambda v: float(v or 0),
		}
		exec(compile(ast.Module(body=nodes, type_ignores=[]), "owner_hope.py", "exec"), ns)
		return ns

	def test_01_period_date_ranges(self):
		ns = self._exec_helpers()
		fn = ns["period_date_range"]
		today = date(2027, 1, 15)
		self.assertEqual(fn("today", today), (date(2027, 1, 15), date(2027, 1, 15), "Hari Ini"))
		self.assertEqual(fn("7d", today), (date(2027, 1, 9), date(2027, 1, 15), "7 Hari Terakhir"))
		self.assertEqual(fn("month", today), (date(2027, 1, 1), date(2027, 1, 15), "Bulan Ini (MTD)"))

	def test_02_occupancy_adr_revpar_calculations(self):
		ns = self._exec_helpers()
		fn = ns["compute_occupancy_metrics"]
		occ, adr, revpar = fn(39, 78, 39_000_000)
		self.assertEqual(occ, 50.0)
		self.assertEqual(adr, 1_000_000.0)
		self.assertEqual(revpar, 500_000.0)
		self.assertEqual(fn(0, 0, 0), (0.0, 0.0, 0.0))

	def test_03_executive_alerts_prioritization(self):
		ns = self._exec_helpers()
		fn = ns["build_executive_alerts"]
		alerts = fn({
			"holds_overdue": 2,
			"maint_lock_requests": 1,
			"hk_urgent_b2b": 3,
			"rooms_pending_fo": 4,
			"areas_pending_fo": 1,
			"maint_waiting_fo": 1,
			"preventive_overdue": 2,
			"unpaid_arrivals_today": 1,
		})
		self.assertEqual(len(alerts), 6)
		self.assertEqual(alerts[0]["severity"], "critical")
		self.assertEqual(alerts[0]["route"], "/fo-hope")
		self.assertEqual(alerts[1]["severity"], "critical")
		self.assertEqual(alerts[1]["route"], "/maintenance-hope")
		self.assertEqual(fn({}), [])

	def test_04_whitelisted_endpoints_use_require_perm_not_require_roles(self):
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
		self.assertGreaterEqual(len(whitelisted), 1)


if __name__ == "__main__":
	unittest.main()
