"""Pure unit + structural checks for kamra/hope_ops.py (P0-P3)."""

from __future__ import annotations

import ast
import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


class TestHopeOps(unittest.TestCase):
	def _read(self, rel: str) -> str:
		with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
			return f.read()

	def test_rbac_uses_require_perm_only(self):
		src = self._read("kamra/hope_ops.py")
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
		self.assertGreaterEqual(wl, 6)

	def test_audit_log_is_immutable(self):
		src = self._read("kamra/kamra/doctype/hope_audit_log/hope_audit_log.py")
		self.assertIn("def validate", src)
		self.assertIn("def on_trash", src)
		self.assertIn("immutable", src.lower())

	def test_deposit_state_syncs_full_payment_policy(self):
		src = self._read("kamra/api.py")
		self.assertIn("require_full_payment_at_checkin", src)
		self.assertIn('"remaining":', src)

	def test_fo_verify_blocks_dirty_and_maintenance_bypass(self):
		src = self._read("kamra/front_office_hope.py")
		self.assertIn("supervisor_override", src)
		self.assertIn("Kamar {0} masih DIRTY", src)
		self.assertIn("reject_reason", src)


if __name__ == "__main__":
	unittest.main()
