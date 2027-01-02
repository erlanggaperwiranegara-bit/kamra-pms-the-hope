# Copyright (c) 2026, HeyKoala and contributors
# For license information, please see license.txt

import frappe
from frappe.model.document import Document
from frappe.utils import now_datetime


class HopeAuditLog(Document):
	def before_insert(self):
		if not self.created_on:
			self.created_on = now_datetime()
		if not self.actor_user:
			self.actor_user = frappe.session.user

	def validate(self):
		if not self.is_new():
			frappe.throw("Hope Audit Log bersifat immutable dan tidak dapat diubah.")

	def on_trash(self):
		frappe.throw("Hope Audit Log bersifat immutable dan tidak dapat dihapus.")
