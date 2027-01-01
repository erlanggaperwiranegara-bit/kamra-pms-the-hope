# Copyright (c) 2026, HeyKoala and contributors
# For license information, please see license.txt

import frappe
from frappe import _
from frappe.model.document import Document
from frappe.utils import now_datetime


class RoomStatusLog(Document):
	def before_insert(self):
		if not self.changed_by:
			self.changed_by = frappe.session.user
		if not self.changed_on:
			self.changed_on = now_datetime()

	def before_save(self):
		if not self.is_new():
			frappe.throw(_("Room Status Log is immutable and cannot be edited."))

	def on_trash(self):
		frappe.throw(_("Room Status Log is immutable and cannot be deleted."))
