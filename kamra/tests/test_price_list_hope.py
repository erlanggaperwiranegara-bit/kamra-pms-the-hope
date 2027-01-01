"""Structural checks for the Hope Heritage Master Price List 2027 (no DB needed)."""

import ast
import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = open(os.path.join(ROOT, "kamra", "price_list_hope.py"), encoding="utf-8").read()


def _const(name):
	for n in ast.parse(SRC).body:
		if isinstance(n, ast.Assign) and any(getattr(t, "id", None) == name for t in n.targets):
			return ast.literal_eval(n.value)
	raise AssertionError(name)


class TestPriceList(unittest.TestCase):
	def test_room_prices(self):
		tiers = {t["name"]: (t["weekday"], t["weekend"]) for t in _const("ROOM_TIERS")}
		self.assertEqual(tiers, {
			"Standar Non-AC": (200000, 220000), "Superior Non-AC": (300000, 330000),
			"Deluxe AC": (420000, 460000), "Family Suite AC": (630000, 700000)})

	def test_weekend_is_fri_to_sun(self):
		self.assertEqual(_const("WEEKEND_DAYS"), "fri,sat,sun")

	def test_room_total_is_78(self):
		self.assertEqual(sum(t["target_rooms"] for t in _const("ROOM_TIERS")), 78)

	def test_rbac(self):
		self.assertNotIn("require_roles", SRC)
		self.assertIn('@require_perm("Property", "configure")', SRC)

	def test_flat_pb1(self):
		self.assertEqual(_const("PB1_PERCENT"), 10)


if __name__ == "__main__":
	unittest.main()
