import base64
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

_import_db = tempfile.TemporaryDirectory(prefix="sakhi-voice-import-")
os.environ.setdefault("SAKHI_DB", str(Path(_import_db.name) / "initial.db"))

import app as sakhi


class SakhiVoiceBusinessTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="sakhi-voice-test-")
        sakhi.DB_PATH = Path(self.temp.name) / "test.db"
        sakhi.initialize_db()
        sakhi.app.config.update(TESTING=True)
        self.client = sakhi.app.test_client()
        with self.client.session_transaction() as session:
            session["user_id"] = 1

    def tearDown(self):
        self.temp.cleanup()

    def _mock_sarvam(self, payload):
        completion = Mock(return_value=SimpleNamespace(choices=[
            SimpleNamespace(message=SimpleNamespace(content=json.dumps(payload)))
        ]))
        return SimpleNamespace(chat=SimpleNamespace(completions=completion))

    def test_sale_unit_price_calculation_plural_match_confirm_and_undo(self):
        self.client.post("/api/products", json={
            "name": "Lipstick", "cost": 150, "price": 300, "quantity": 10, "low_stock": 2,
        })
        client = self._mock_sarvam({
            "intent": "transaction",
            "reply": "I'll record a sale of 2 Lipsticks at ₹300 each (₹600 total) and update your stock. Confirm?",
            "draft": {
                "intent": "sale",
                "amount": 600,
                "unit_price": 300,
                "category": "Sales",
                "item": "lipsticks",
                "quantity": 2,
                "customer": "",
                "date": "",
                "note": "",
            },
        })
        with patch("app.get_sarvam_client", return_value=client):
            res = self.client.post("/api/assistant/interpret", json={
                "text": "A customer bought 2 lipsticks for ₹300 each.",
                "language": "en-IN",
                "history": [],
            })
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertEqual(data["draft"]["intent"], "sale")
        self.assertEqual(data["draft"]["amount"], 600)
        self.assertEqual(data["draft"]["item"], "Lipstick")
        self.assertEqual(data["draft"]["quantity"], 2)

        # Spoken confirmation executes transaction and updates Dashboard/Analytics/Inventory
        confirm = self.client.post("/api/assistant/interpret", json={
            "text": "Yes",
            "language": "en-IN",
            "history": [],
            "pending_draft": data["draft"],
            "idempotency_key": "sale-req-1",
        })
        self.assertEqual(confirm.status_code, 200)
        cdata = confirm.get_json()
        self.assertTrue(cdata["action_executed"])
        action_id = cdata["action_id"]

        self.assertEqual(self.client.get("/api/overview").get_json()["revenue"], 600)
        self.assertEqual(self.client.get("/api/analytics?period=daily").get_json()["best_sellers"][0]["units"], 2)
        self.assertEqual(self.client.get("/api/products").get_json()[0]["quantity"], 8)

        # Duplicate confirmation with same idempotency key does NOT duplicate
        dup = self.client.post("/api/assistant/confirm", json={
            "draft": data["draft"],
            "language": "en-IN",
            "idempotency_key": "sale-req-1",
        })
        self.assertEqual(dup.status_code, 200)
        self.assertTrue(dup.get_json()["duplicate_prevented"])
        self.assertEqual(self.client.get("/api/overview").get_json()["revenue"], 600)
        self.assertEqual(self.client.get("/api/products").get_json()[0]["quantity"], 8)

        # Voice undo reverses the sale and restores stock back to 10
        undo = self.client.post("/api/assistant/interpret", json={
            "text": "Undo that",
            "language": "en-IN",
            "history": [],
            "last_action_id": action_id,
        })
        self.assertEqual(undo.status_code, 200)
        self.assertEqual(undo.get_json()["control"], "undo_action")
        self.assertEqual(self.client.get("/api/overview").get_json()["revenue"], 0)
        self.assertEqual(self.client.get("/api/products").get_json()[0]["quantity"], 10)

        # Second undo leaves unrelated valid records untouched
        valid_tx = self.client.post("/api/transactions", json={
            "type": "expense", "amount": 50, "category": "Supplies",
        })
        self.assertEqual(valid_tx.status_code, 201)
        undo2 = self.client.post("/api/assistant/interpret", json={
            "text": "Undo that",
            "language": "en-IN",
            "history": [],
        })
        self.assertEqual(undo2.get_json()["control"], "undo_none")
        self.assertEqual(len(self.client.get("/api/transactions").get_json()), 1)

    def test_purchase_expense_inventory_and_customer_payment_actions(self):
        self.client.post("/api/products", json={
            "name": "Soap", "cost": 20, "price": 50, "quantity": 5, "low_stock": 2,
        })
        self.client.post("/api/products", json={
            "name": "Shampoo", "cost": 80, "price": 150, "quantity": 4, "low_stock": 2,
        })
        self.client.post("/api/customers", json={
            "name": "Ananya", "outstanding": 2500,
        })

        # 1. Purchase 20 soaps for 500
        client = self._mock_sarvam({
            "intent": "transaction",
            "reply": "I will record a ₹500 purchase expense and add 20 units to Soap. Confirm?",
            "draft": {
                "intent": "purchase",
                "amount": 500,
                "unit_price": None,
                "category": "Inventory Purchase",
                "item": "soaps",
                "quantity": 20,
                "customer": "",
                "date": "",
                "note": "",
            },
        })
        with patch("app.get_sarvam_client", return_value=client):
            res = self.client.post("/api/assistant/interpret", json={
                "text": "I purchased 20 soaps for ₹500.", "language": "en-IN", "history": [],
            }).get_json()
        self.assertEqual(res["draft"]["intent"], "purchase")
        self.assertEqual(res["draft"]["item"], "Soap")
        c1 = self.client.post("/api/assistant/confirm", json={
            "draft": res["draft"], "idempotency_key": "purchase-1",
        })
        self.assertEqual(c1.status_code, 201)
        products = {p["name"]: p for p in self.client.get("/api/products").get_json()}
        self.assertEqual(products["Soap"]["quantity"], 25)
        self.assertEqual(products["Soap"]["cost"], 25)
        self.assertEqual(self.client.get("/api/overview").get_json()["expenses"], 500)

        # 2. Add 10 shampoos to inventory
        client = self._mock_sarvam({
            "intent": "transaction",
            "reply": "I will add 10 units to Shampoo inventory. Confirm?",
            "draft": {
                "intent": "inventory_add",
                "amount": None,
                "unit_price": None,
                "category": "Inventory",
                "item": "shampoos",
                "quantity": 10,
                "customer": "",
                "date": "",
                "note": "",
            },
        })
        with patch("app.get_sarvam_client", return_value=client):
            res2 = self.client.post("/api/assistant/interpret", json={
                "text": "Add 10 shampoos to my inventory.", "language": "en-IN", "history": [],
            }).get_json()
        self.assertEqual(res2["draft"]["intent"], "inventory_add")
        self.assertEqual(res2["draft"]["item"], "Shampoo")
        c2 = self.client.post("/api/assistant/confirm", json={
            "draft": res2["draft"], "idempotency_key": "inv-1",
        })
        self.assertEqual(c2.status_code, 201)
        products = {p["name"]: p for p in self.client.get("/api/products").get_json()}
        self.assertEqual(products["Shampoo"]["quantity"], 14)

        # 3. Customer payment: "I received ₹2,000 from a customer" (auto-resolves single owing customer, asks if multiple)
        client = self._mock_sarvam({
            "intent": "transaction",
            "reply": "Record ₹2,000 payment from Ananya?",
            "draft": {
                "intent": "customer_payment",
                "amount": 2000,
                "unit_price": None,
                "category": "Customer Payment",
                "item": "",
                "quantity": None,
                "customer": "",
                "date": "",
                "note": "",
            },
        })
        with patch("app.get_sarvam_client", return_value=client):
            res3 = self.client.post("/api/assistant/interpret", json={
                "text": "I received ₹2,000 from a customer.", "language": "en-IN", "history": [],
            }).get_json()
        self.assertEqual(res3["draft"]["intent"], "customer_payment")
        self.assertEqual(res3["draft"]["customer"], "Ananya")
        c3 = self.client.post("/api/assistant/confirm", json={
            "draft": res3["draft"], "idempotency_key": "pay-1",
        })
        self.assertEqual(c3.status_code, 201)
        customers = self.client.get("/api/customers").get_json()
        self.assertEqual(customers[0]["outstanding"], 500)
        self.assertEqual(customers[0]["payments_received"], 2000)

        # 4. Delete last message reverses only that payment, keeping earlier records intact
        del_msg = self.client.post("/api/assistant/interpret", json={
            "text": "Delete my last message",
            "language": "en-IN",
            "history": [],
            "last_action_id": c3.get_json()["action_id"],
        })
        self.assertEqual(del_msg.status_code, 200)
        self.assertEqual(del_msg.get_json()["control"], "delete_last_message")
        customers = self.client.get("/api/customers").get_json()
        self.assertEqual(customers[0]["outstanding"], 2500)
        self.assertEqual(customers[0]["payments_received"], 0)
        self.assertEqual(self.client.get("/api/overview").get_json()["expenses"], 500)

    def test_ambiguous_customer_payment_asks_instead_of_guessing(self):
        self.client.post("/api/customers", json={"name": "Ananya", "outstanding": 2500})
        self.client.post("/api/customers", json={"name": "Meera", "outstanding": 1800})
        client = self._mock_sarvam({
            "intent": "transaction",
            "reply": "Preparing payment.",
            "draft": {
                "intent": "customer_payment",
                "amount": 2000,
                "unit_price": None,
                "category": "Customer Payment",
                "item": "",
                "quantity": None,
                "customer": "",
                "date": "",
                "note": "",
            },
        })
        with patch("app.get_sarvam_client", return_value=client):
            res = self.client.post("/api/assistant/interpret", json={
                "text": "I received ₹2,000 from a customer.", "language": "en-IN", "history": [],
            }).get_json()
        self.assertEqual(res["draft"], {"intent": "question"})
        self.assertIn("Which customer", res["reply"])
        self.assertIn("Ananya", res["reply"])
        self.assertIn("Meera", res["reply"])

    def test_stt_and_tts_endpoints_with_mocked_sarvam(self):
        audio_b64 = base64.b64encode(b"RIFF0000WAVE").decode("ascii")
        client = SimpleNamespace(
            speech_to_text=SimpleNamespace(
                transcribe=Mock(return_value=SimpleNamespace(transcript="I spent ₹500 on packaging", language_code="en-IN"))
            ),
            text_to_speech=SimpleNamespace(
                convert=Mock(return_value=SimpleNamespace(audios=[audio_b64]))
            ),
        )
        with patch("app.get_sarvam_client", return_value=client):
            stt = self.client.post("/api/assistant/stt", data={
                "language": "en-IN",
                "audio": (io.BytesIO(b"fake-webm-bytes"), "speech.webm", "audio/webm"),
            }, content_type="multipart/form-data")
            self.assertEqual(stt.status_code, 200)
            self.assertEqual(stt.get_json()["transcript"], "I spent ₹500 on packaging")

            tts = self.client.post("/api/assistant/tts", json={
                "text": "Saved! Recorded Packaging expense of ₹500.",
                "language": "en-IN",
            })
            self.assertEqual(tts.status_code, 200)
            self.assertEqual(tts.get_json()["audio_base64"], audio_b64)


if __name__ == "__main__":
    unittest.main()
