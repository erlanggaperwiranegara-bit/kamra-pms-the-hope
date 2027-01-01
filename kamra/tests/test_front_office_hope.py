"""Pure unit + structural checks for The Hope Heritage Front Office module.

Runs cleanly without a live Frappe DB (fast CI check) and validates:
1. Exact 78-room sample distribution matching Master Requirement Bab 4 & 21:
   Timur=38, Barat=40; Lantai 1=19, Lantai 2=34, Lantai 3=25;
   Pool=30, Garden=48; Standar Reguler=58, Standar Exclusive=3,
   Luxury Reguler=4, Luxury Exclusive=13; all flagged is_sample_room_number=1.
2. Exact 5 Public Areas (Taman, Auditorium, Kolam Renang, Area Bermain Anak, Rooftop).
3. OTA_CHANNELS includes Indonesian OTAs Traveloka and Tiket.com.
4. No @require_roles decorator is used anywhere in kamra/front_office_hope.py
   (every whitelisted action uses @require_perm per AGENTS.md & test_rbac).
5. Physical status mapping strictly outputs the 4 official statuses.
"""

from __future__ import annotations

import ast
import collections
import json
import os
import unittest

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


class TestFrontOfficeHopePure(unittest.TestCase):
	def test_01_sample_78_room_distribution_exact(self):
		# Load the generator function directly via AST/module without requiring Frappe
		path = os.path.join(REPO_ROOT, "kamra", "front_office_hope.py")
		with open(path, encoding="utf-8") as f:
			src = f.read()
		tree = ast.parse(src)
		fn_node = next(
			n for n in tree.body
			if isinstance(n, ast.FunctionDef) and n.name == "generate_hope_78_sample_rooms"
		)
		ns: dict = {}
		exec(compile(ast.Module(body=[fn_node], type_ignores=[]), path, "exec"), ns)
		rooms = ns["generate_hope_78_sample_rooms"]()

		self.assertEqual(len(rooms), 78)
		self.assertEqual(len({r["room_number"] for r in rooms}), 78)
		self.assertTrue(all(r["is_sample_room_number"] == 1 for r in rooms))

		by_building = collections.Counter(r["building"] for r in rooms)
		self.assertEqual(by_building, {"Timur": 38, "Barat": 40})

		by_floor = collections.Counter(r["floor"] for r in rooms)
		self.assertEqual(by_floor, {"Lantai 1": 19, "Lantai 2": 34, "Lantai 3": 25})

		by_view = collections.Counter(r["room_view"] for r in rooms)
		self.assertEqual(by_view, {"Pool": 30, "Garden": 48})

		by_type = collections.Counter(r["room_type"] for r in rooms)
		self.assertEqual(
			by_type,
			{
				"Standar Reguler": 58,
				"Standar Exclusive": 3,
				"Luxury Reguler": 4,
				"Luxury Exclusive": 13,
			},
		)

	def test_02_five_public_areas_defined(self):
		path = os.path.join(REPO_ROOT, "kamra", "front_office_hope.py")
		with open(path, encoding="utf-8") as f:
			src = f.read()
		tree = ast.parse(src)
		assign = next(
			n for n in tree.body
			if isinstance(n, ast.Assign)
			and any(isinstance(t, ast.Name) and t.id == "HOPE_PUBLIC_AREAS" for t in n.targets)
		)
		areas = ast.literal_eval(assign.value)
		names = [a["area_name"] for a in areas]
		self.assertEqual(
			names,
			["Taman", "Auditorium", "Kolam Renang", "Area Bermain Anak", "Rooftop"],
		)

	def test_03_all_whitelisted_endpoints_use_require_perm_never_require_roles(self):
		path = os.path.join(REPO_ROOT, "kamra", "front_office_hope.py")
		with open(path, encoding="utf-8") as f:
			tree = ast.parse(f.read())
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

	def test_04_indonesian_otas_and_whatsapp_source_present(self):
		cm_path = os.path.join(REPO_ROOT, "kamra", "channel_manager.py")
		with open(cm_path, encoding="utf-8") as f:
			cm_src = f.read()
		self.assertIn('"Traveloka"', cm_src)
		self.assertIn('"Tiket.com"', cm_src)

		res_path = os.path.join(REPO_ROOT, "kamra", "kamra", "doctype", "reservation", "reservation.json")
		with open(res_path, encoding="utf-8") as f:
			res_meta = json.load(f)
		source_field = next(fl for fl in res_meta["fields"] if fl["fieldname"] == "source")
		self.assertIn("WhatsApp", source_field["options"].splitlines())

	def test_05_room_and_new_doctypes_schema_valid(self):
		room_path = os.path.join(REPO_ROOT, "kamra", "kamra", "doctype", "room", "room.json")
		with open(room_path, encoding="utf-8") as f:
			room_meta = json.load(f)
		fieldnames = {fl["fieldname"] for fl in room_meta["fields"]}
		self.assertTrue({"building", "room_view", "is_sample_room_number"} <= fieldnames)

		for dt in ("public_area", "room_status_log"):
			dt_path = os.path.join(REPO_ROOT, "kamra", "kamra", "doctype", dt, f"{dt}.json")
			self.assertTrue(os.path.exists(dt_path), f"Missing {dt_path}")
			with open(dt_path, encoding="utf-8") as f:
				meta = json.load(f)
			self.assertEqual(meta["doctype"], "DocType")
			self.assertEqual(meta["module"], "Kamra")

	def test_06_physical_status_mapping_four_official_states(self):
		path = os.path.join(REPO_ROOT, "kamra", "front_office_hope.py")
		with open(path, encoding="utf-8") as f:
			src = f.read()
		tree = ast.parse(src)
		fn_node = next(
			n for n in tree.body
			if isinstance(n, ast.FunctionDef) and n.name == "_display_physical_status"
		)
		ns: dict = {}
		exec(compile(ast.Module(body=[fn_node], type_ignores=[]), path, "exec"), ns)
		fn = ns["_display_physical_status"]
		self.assertEqual(fn("Occupied", "Dirty", False), "OCCUPIED")
		self.assertEqual(fn("Vacant", "Out of Order", False), "MAINTENANCE")
		self.assertEqual(fn("Vacant", "Ready", True), "MAINTENANCE")
		self.assertEqual(fn("Vacant", "Ready", False), "READY")
		self.assertEqual(fn("Vacant", "Clean", False), "DIRTY")
		self.assertEqual(fn("Vacant", "Dirty", False), "DIRTY")


if __name__ == "__main__":
	unittest.main()
