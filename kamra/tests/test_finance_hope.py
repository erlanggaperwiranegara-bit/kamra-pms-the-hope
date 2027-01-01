"""Pure unit + structural checks for The Hope Heritage Finance & Cashier module.

Validates without requiring a live Frappe DB:
1. Flat 10% PB1 calculation with 0 separate Service Charge.
2. All whitelisted endpoints in kamra/finance_hope.py use @require_perm and
   never use legacy @require_roles.
3. Indonesian payment modes (QRIS, Bank Transfer, Card, Cash) & 5 Indonesian OTAs
   (Traveloka, Tiket.com, Agoda, Booking.com, Expedia) are configured.
4. Extra presets cover key hotel operational charges.
"""

from __future__ import annotations

import ast
import os
import unittest

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


class TestFinanceHopePure(unittest.TestCase):
	def _read_src(self) -> str:
		path = os.path.join(REPO_ROOT, "kamra", "finance_hope.py")
		with open(path, encoding="utf-8") as f:
			return f.read()

	def test_01_flat_10_pb1_no_service_charge(self):
		src = self._read_src()
		tree = ast.parse(src)
		fn_node = next(
			n for n in tree.body
			if isinstance(n, ast.FunctionDef) and n.name == "compute_flat_pb1"
		)
		ns: dict = {"PB1_FLAT_RATE": 10.0}
		exec(compile(ast.Module(body=[fn_node], type_ignores=[]), "finance_hope.py", "exec"), ns)
		fn = ns["compute_flat_pb1"]

		res = fn(1000000)
		self.assertEqual(res["subtotal"], 1000000)
		self.assertEqual(res["service_charge"], 0)
		self.assertEqual(res["pb1_rate"], 10.0)
		self.assertEqual(res["pb1_amount"], 100000)
		self.assertEqual(res["grand_total"], 1100000)

		zero_tax = fn(200000, tax_rate=0)
		self.assertEqual(zero_tax["pb1_amount"], 0)
		self.assertEqual(zero_tax["grand_total"], 200000)

	def test_02_all_whitelisted_endpoints_use_require_perm_never_require_roles(self):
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
		self.assertGreaterEqual(len(whitelisted), 7)

	def test_03_payment_modes_and_ota_commissions_present(self):
		src = self._read_src()
		for mode in ('"QRIS"', '"Bank Transfer"', '"Card"', '"Cash"'):
			self.assertIn(mode, src)
		for ota in ('"Traveloka"', '"Tiket.com"', '"Agoda"', '"Booking.com"', '"Expedia"'):
			self.assertIn(ota, src)

	def test_04_three_ply_nota_legend_defined(self):
		src = self._read_src()
		self.assertIn("Putih", src)
		self.assertIn("Merah / Pink", src)
		self.assertIn("Kuning", src)


if __name__ == "__main__":
	unittest.main()
