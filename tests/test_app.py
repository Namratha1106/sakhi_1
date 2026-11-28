import io
import json
import os
import sqlite3
import tempfile
import unittest
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlparse

from cryptography.fernet import Fernet

_import_db = tempfile.TemporaryDirectory(prefix="sakhi-import-")
os.environ["SAKHI_DB"] = str(Path(_import_db.name) / "initial.db")
os.environ["GEMINI_API_KEY"] = ""

import app as sakhi


class SakhiAppTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="sakhi-test-")
        sakhi.DB_PATH = Path(self.temp.name) / "test.db"
        sakhi.initialize_db()
        sakhi.app.config.update(TESTING=True)
        self.client = sakhi.app.test_client()

    def tearDown(self):
        self.temp.cleanup()

    def add_product(self, name="Test product", price=30, quantity=10):
        return self.client.post("/api/products", json={
            "name": name, "cost": 10, "price": price, "quantity": quantity, "low_stock": 2,
        })

    def authenticate_assistant(self):
        with self.client.session_transaction() as session:
            session["user_id"] = 1

    def test_dashboard_starts_empty_and_shows_real_data_state(self):
        page = self.client.get("/")
        self.assertEqual(page.status_code, 200)
        for label in (
            "Dashboard", "Talk to SAKHI", "Business Analytics", "Income &amp; Expenses",
            "Inventory", "Smart Pricing", "Customers", "My Digital Store",
            "Schemes &amp; Finance", "Community", "Learn &amp; Grow", "Reports", "Settings",
        ):
            self.assertIn(label.encode(), page.data)
        overview = self.client.get("/api/overview").get_json()
        self.assertFalse(overview["has_real_data"])
        self.assertEqual(overview["message"], sakhi.NO_DATA_MESSAGE)
        self.assertEqual(overview["revenue"], 0)
        self.assertEqual(overview["transactions"], [])
        self.assertEqual(self.client.get("/api/products").get_json(), [])
        self.assertEqual(self.client.get("/api/data-status").get_json()["available"], False)
        analytics = self.client.get("/api/analytics").get_json()
        self.assertFalse(analytics["has_real_data"])
        self.assertEqual(analytics["message"], sakhi.NO_DATA_MESSAGE)

    def test_local_translation_catalogs_and_language_preference_persist(self):
        english = self.client.get("/api/translations/en").get_json()
        translated_phrases = (
            "Dashboard", "Settings", "Preferred language", "Save changes",
            "Language updated.", "A friend", "Amount", "In Stock",
            "Delete this customer profile, balance, and all transactions linked to this name? This cannot be undone.",
            "Customer and linked transactions deleted.",
            "Actions",
            "Delete this transaction? It will be removed from history and business totals.",
            "Transaction deleted.",
            "A lovely day, {name} ✳",
            "Imported {transactions} transactions and {products} products.",
            "Set ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, and SAKHI_TOKEN_ENCRYPTION_KEY in the server .env file, then restart SAKHI.",
        )
        for language in ("en", "kn", "hi", "ta", "te", "ml"):
            response = self.client.get(f"/api/translations/{language}")
            self.assertEqual(response.status_code, 200)
            self.assertIsInstance(response.get_json(), dict)
            self.assertIn("Dashboard", response.get_json())
            self.assertFalse(set(english) - set(response.get_json()), f"Translation catalog {language} is incomplete")
            if language != "en":
                translations = response.get_json()
                for phrase in translated_phrases:
                    self.assertTrue(translations.get(phrase), f"{phrase!r} is missing for {language}")
                    self.assertNotEqual(translations[phrase], english[phrase], f"{phrase!r} fell back to English for {language}")
        self.assertEqual(self.client.get("/api/translations/unsupported").status_code, 404)

        updated = self.client.put("/api/settings", json={"language": "Kannada"})
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.get_json()["language"], "Kannada")
        self.assertEqual(self.client.get("/api/settings").get_json()["language"], "Kannada")

        script_response = self.client.get("/static/app.js")
        app_script = script_response.get_data(as_text=True)
        script_response.close()
        self.assertIn("/api/translations/", app_script)
        self.assertIn('name="language"', app_script)
        self.assertIn("Preferred language", app_script)
        self.assertIn('data-action="delete-transaction"', app_script)
        self.assertNotIn('id="file-import-form"', app_script)
        self.assertNotIn("/api/import/file", app_script)
        self.assertNotIn("Google Sheets", app_script)
        self.assertNotIn("sheets-form", app_script)
        self.assertIn('providerCard("zoho_pos","Zoho POS")', app_script)
        self.assertIn('providerCard("zoho_books","Zoho Books")', app_script)
        self.assertIn('data-action="sync-integration"', app_script)

    def test_language_preference_is_per_user_and_survives_logout(self):
        credentials = {
            "full_name": "First Owner",
            "email": "first@example.com",
            "password": "secure-password",
            "confirm_password": "secure-password",
        }
        created = self.client.post("/api/auth/signup", json=credentials)
        self.assertEqual(created.status_code, 201)
        saved = self.client.put("/api/settings", json={"language": "Tamil"})
        self.assertEqual(saved.get_json()["language"], "Tamil")
        self.client.post("/api/auth/logout")

        second_user = {
            **credentials,
            "full_name": "Second Owner",
            "email": "second@example.com",
        }
        self.assertEqual(self.client.post("/api/auth/signup", json=second_user).status_code, 201)
        self.assertEqual(self.client.get("/api/settings").get_json()["language"], "English")
        self.client.post("/api/auth/logout")

        logged_in = self.client.post("/api/auth/login", json={
            "email": credentials["email"],
            "password": credentials["password"],
        })
        self.assertEqual(logged_in.status_code, 200)
        self.assertEqual(self.client.get("/api/settings").get_json()["language"], "Tamil")

    def test_existing_user_records_survive_language_schema_migration(self):
        database_path = Path(self.temp.name) / "legacy.db"
        db = sqlite3.connect(database_path)
        try:
            db.execute("""
                CREATE TABLE users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    full_name TEXT NOT NULL,
                    email TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
            """)
            db.execute(
                "INSERT INTO users(full_name,email,password_hash,created_at) VALUES(?,?,?,?)",
                ("Existing Owner", "existing@example.com", "existing-hash", "2024-01-01"),
            )
            db.commit()
        finally:
            db.close()

        original_path = sakhi.DB_PATH
        sakhi.DB_PATH = database_path
        try:
            sakhi.initialize_db()
            with sakhi.connect() as db:
                user = db.execute("SELECT full_name,email,language FROM users").fetchone()
            self.assertEqual(tuple(user), ("Existing Owner", "existing@example.com", "English"))
        finally:
            sakhi.DB_PATH = original_path

    def test_confirmed_sale_updates_inventory_and_database_totals(self):
        self.assertEqual(self.add_product("Recorded product").status_code, 201)
        before = self.client.get("/api/products").get_json()
        product = before[0]
        response = self.client.post("/api/transactions", json={
            "type": "sale", "amount": 60, "category": "Sales",
            "item": "Recorded product", "quantity": 2, "customer": "Test Customer",
        })
        self.assertEqual(response.status_code, 201)
        after = self.client.get("/api/products").get_json()
        self.assertEqual(after[0]["quantity"], product["quantity"] - 2)
        self.assertEqual(self.client.get("/api/overview").get_json()["revenue"], 60)
        rejected = self.client.post("/api/transactions", json={
            "type": "sale", "amount": 270, "category": "Sales",
            "item": "Recorded product", "quantity": 9,
        })
        self.assertEqual(rejected.status_code, 400)
        self.assertEqual(self.client.get("/api/products").get_json()[0]["quantity"], 8)

    def test_sales_require_actual_product_and_quantity(self):
        missing_product = self.client.post("/api/transactions", json={
            "type": "sale", "amount": 60, "category": "Sales", "quantity": 2,
        })
        missing_quantity = self.client.post("/api/transactions", json={
            "type": "sale", "amount": 60, "category": "Sales", "item": "Recorded product",
        })
        self.assertEqual(missing_product.status_code, 400)
        self.assertEqual(missing_quantity.status_code, 400)

    def test_expense_validation_and_inventory_crud(self):
        invalid = self.client.post("/api/transactions", json={"type": "expense", "amount": -4, "category": "Supplies"})
        self.assertEqual(invalid.status_code, 400)
        added = self.client.post("/api/products", json={
            "name": "Test candle", "cost": 45, "price": 90, "quantity": 8, "low_stock": 2,
        })
        self.assertEqual(added.status_code, 201)
        product_id = added.get_json()["id"]
        updated = self.client.post("/api/products", json={
            "id": product_id, "name": "Test candle", "cost": 45, "price": 100, "quantity": 7, "low_stock": 2,
        })
        self.assertEqual(updated.get_json()["price"], 100)
        self.assertEqual(self.client.delete(f"/api/products/{product_id}").status_code, 200)

    def test_customer_community_post_and_comment_persist(self):
        customer = self.client.post("/api/customers", json={
            "name": "Test Customer", "phone": "9876543210",
        })
        self.assertEqual(customer.status_code, 201)
        customer_id = customer.get_json()["id"]
        self.assertFalse(customer.get_json()["outstanding_known"])
        balance = self.client.put(f"/api/customers/{customer_id}", json={"outstanding": 250})
        self.assertEqual(balance.get_json()["outstanding"], 250)
        post = self.client.post("/api/community", json={"author": "Test Owner", "body": "A business update."})
        self.assertEqual(post.status_code, 201)
        post_id = post.get_json()["id"]
        comment = self.client.post(f"/api/community/{post_id}/comments", json={"author": "Another Owner", "body": "Thank you for sharing."})
        self.assertEqual(comment.status_code, 201)
        self.assertEqual(self.client.post(f"/api/community/{post_id}/like", json={}).get_json()["likes"], 1)
        stored = next(p for p in self.client.get("/api/community").get_json() if p["id"] == post_id)
        self.assertEqual(stored["comments"][0]["body"], "Thank you for sharing.")

    def test_customer_profile_delete_removes_linked_transactions(self):
        customer = self.client.post("/api/customers", json={
            "name": "Test Customer",
            "outstanding": 250,
        })
        self.assertEqual(customer.status_code, 201)
        customer_id = customer.get_json()["id"]
        self.assertEqual(self.add_product("Customer purchase").status_code, 201)
        sale = self.client.post("/api/transactions", json={
            "type": "sale",
            "amount": 100,
            "category": "Sales",
            "item": "Customer purchase",
            "quantity": 1,
            "customer": "test customer",
        })
        self.assertEqual(sale.status_code, 201)
        related_expense = self.client.post("/api/transactions", json={
            "type": "expense",
            "amount": 15,
            "category": "Packaging",
            "customer": "Test Customer",
        })
        self.assertEqual(related_expense.status_code, 201)
        unrelated = self.client.post("/api/transactions", json={
            "type": "expense",
            "amount": 25,
            "category": "Supplies",
            "customer": "Other Customer",
        })
        self.assertEqual(unrelated.status_code, 201)

        deleted = self.client.delete(f"/api/customers/{customer_id}")

        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.get_json(), {"deleted": True, "transactions_deleted": 2})
        self.assertEqual(self.client.get("/api/customers").get_json(), [])
        transactions = self.client.get("/api/transactions").get_json()
        self.assertEqual(len(transactions), 1)
        self.assertEqual(transactions[0]["customer"], "Other Customer")
        overview = self.client.get("/api/overview").get_json()
        self.assertEqual(overview["all_time_revenue"], 0)
        self.assertEqual(overview["all_time_expenses"], 25)
        self.assertEqual(self.client.delete(f"/api/customers/{customer_id}").status_code, 404)

    def test_transaction_can_be_deleted_from_history_and_business_totals(self):
        self.assertEqual(self.add_product("History item").status_code, 201)
        sale = self.client.post("/api/transactions", json={
            "type": "sale",
            "amount": 90,
            "category": "Sales",
            "item": "History item",
            "quantity": 1,
        })
        expense = self.client.post("/api/transactions", json={
            "type": "expense",
            "amount": 25,
            "category": "Supplies",
        })
        self.assertEqual(sale.status_code, 201)
        self.assertEqual(expense.status_code, 201)

        deleted = self.client.delete(f"/api/transactions/{sale.get_json()['id']}")

        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.get_json(), {"deleted": True})
        transactions = self.client.get("/api/transactions").get_json()
        self.assertEqual(len(transactions), 1)
        self.assertEqual(transactions[0]["id"], expense.get_json()["id"])
        overview = self.client.get("/api/overview").get_json()
        self.assertEqual(overview["all_time_revenue"], 0)
        self.assertEqual(overview["all_time_expenses"], 25)
        self.assertEqual(self.client.delete(f"/api/transactions/{sale.get_json()['id']}").status_code, 404)

    def test_expense_outlier_insight_uses_recorded_category_history(self):
        for amount in (100, 110, 120, 600):
            response = self.client.post("/api/transactions", json={
                "type": "expense", "amount": amount, "category": "Utilities",
            })
            self.assertEqual(response.status_code, 201)
        insights = self.client.get("/api/expense-insights").get_json()["unusual_expenses"]
        self.assertEqual(len(insights), 1)
        self.assertEqual(insights[0]["amount"], 600)
        self.assertEqual(insights[0]["baseline"], 110)

    def test_voice_draft_requires_confirmation_and_voice_queries_use_database(self):
        self.authenticate_assistant()
        self.add_product("Handwoven Tote", price=680)
        with patch("app.request_sakhi_response", return_value=(
            "I prepared a draft for your review.",
            {"intent": "sale", "amount": 1360, "quantity": 2, "item": "Handwoven Tote"},
        )):
            result = self.client.post("/api/assistant/interpret", json={
                "text": "I sold 2 Handwoven Totes for ₹1,360", "language": "en-IN",
            }).get_json()
        self.assertEqual(result["draft"]["intent"], "sale")
        self.assertEqual(result["draft"]["amount"], 1360.0)
        self.assertEqual(result["draft"]["quantity"], 2)
        self.assertEqual(self.client.get("/api/transactions").get_json(), [])
        sale = self.client.post("/api/transactions", json={
            "type": "sale", "amount": 1360, "category": "Sales",
            "item": "Handwoven Tote", "quantity": 2,
        })
        self.assertEqual(sale.status_code, 201)
        with patch("app.request_sakhi_response", return_value=(
            "From your recorded business transactions, all-time revenue: ₹1,360.00.",
            None,
        )):
            answer = self.client.post("/api/assistant/interpret", json={
                "text": "What is my revenue?", "language": "en-IN",
            }).get_json()
        self.assertIn("₹1,360.00", answer["reply"])
        with patch("app.request_sakhi_response", return_value=(
            "Handwoven Tote: 8 units in the current inventory record.",
            None,
        )):
            stock = self.client.post("/api/assistant/interpret", json={
                "text": "How much stock is left for Handwoven Tote?", "language": "en-IN",
            }).get_json()
        self.assertIn("8 units", stock["reply"])
        csv_response = self.client.get("/api/reports.csv")
        self.assertEqual(csv_response.status_code, 200)
        self.assertIn(b"Amount (INR)", csv_response.data)
        self.assertEqual(self.client.get("/api/reports.csv?period=invalid").status_code, 400)
        pdf_response = self.client.get("/api/reports.pdf")
        self.assertEqual(pdf_response.status_code, 200)
        self.assertEqual(pdf_response.mimetype, "application/pdf")
        qr_response = self.client.get("/api/catalogue/qr")
        self.assertEqual(qr_response.status_code, 200)
        self.assertEqual(qr_response.mimetype, "image/png")

    def test_voice_sale_does_not_invent_missing_quantity(self):
        self.authenticate_assistant()
        self.add_product("Recorded item")
        with patch("app.request_sakhi_response", return_value=(
            "How many units did you sell? I need the actual number of units.",
            None,
        )):
            result = self.client.post("/api/assistant/interpret", json={
                "text": "I sold Recorded item for ₹40", "language": "en-IN",
            }).get_json()
        self.assertEqual(result["draft"]["intent"], "question")
        self.assertIn("number of units", result["reply"])

    def test_sarvam_completion_uses_database_history_and_factual_guard(self):
        self.authenticate_assistant()
        self.add_product("Handwoven Tote", price=680, quantity=8)
        self.client.post("/api/transactions", json={
            "type": "sale", "amount": 1360, "category": "Sales",
            "item": "Handwoven Tote", "quantity": 2,
        })
        completion = Mock(return_value=SimpleNamespace(choices=[
            SimpleNamespace(message=SimpleNamespace(content=json.dumps({
                "intent": "business_data",
                "reply": "Recorded revenue is ₹1,360.",
                "draft": None,
            })))
        ]))
        client = SimpleNamespace(chat=SimpleNamespace(completions=completion))
        history = [{"role": "user", "content": "I sold two bags."}]

        with patch("app.get_sarvam_client", return_value=client):
            reply, draft = sakhi.request_sakhi_response("What is my revenue?", "en-IN", history)

        self.assertIn("₹1,360", reply)
        self.assertIsNone(draft)
        call = completion.call_args.kwargs
        self.assertEqual(call["model"], "sarvam-105b-conversations")
        self.assertEqual(call["messages"][-2], history[0])
        self.assertEqual(call["messages"][-1]["content"], "What is my revenue?")
        self.assertEqual(call["response_format"]["type"], "json_schema")
        self.assertTrue(any("Handwoven Tote" in message["content"] for message in call["messages"]))

    def test_sarvam_reply_rejects_unverified_business_figures(self):
        self.authenticate_assistant()
        completion = Mock(return_value=SimpleNamespace(choices=[
            SimpleNamespace(message=SimpleNamespace(content=json.dumps({
                "intent": "business_data",
                "reply": "Your recorded sales are ₹999999.",
                "draft": None,
            })))
        ]))
        client = SimpleNamespace(chat=SimpleNamespace(completions=completion))
        with patch("app.get_sarvam_client", return_value=client):
            reply, _draft = sakhi.request_sakhi_response(
                "My sales were ₹999999, is that right?",
                "en-IN",
                [{"role": "assistant", "content": "Your sales were ₹999999."}],
            )
        self.assertIn("won't guess", reply)

    def test_sarvam_does_not_confuse_reorder_threshold_with_current_stock(self):
        self.authenticate_assistant()
        self.add_product("Low-stock sample", quantity=7)
        completion = Mock(return_value=SimpleNamespace(choices=[
            SimpleNamespace(message=SimpleNamespace(content=json.dumps({
                "intent": "business_data",
                "reply": "There are 2 units remaining.",
                "draft": None,
            })))
        ]))
        client = SimpleNamespace(chat=SimpleNamespace(completions=completion))
        with patch("app.get_sarvam_client", return_value=client):
            reply, _draft = sakhi.request_sakhi_response("How much stock remains?", "en-IN", [])
        self.assertIn("won't guess", reply)

    def test_sarvam_draft_may_repeat_only_user_reported_transaction_numbers(self):
        self.authenticate_assistant()
        completion = Mock(return_value=SimpleNamespace(choices=[
            SimpleNamespace(message=SimpleNamespace(content=json.dumps({
                "intent": "transaction",
                "reply": "I prepared a draft for 2 scarves totaling ₹120.",
                "draft": {
                    "intent": "sale",
                    "amount": 120,
                    "category": "Sales",
                    "item": "scarf",
                    "quantity": 2,
                    "customer": "",
                    "date": "",
                    "note": "",
                },
            })))
        ]))
        client = SimpleNamespace(chat=SimpleNamespace(completions=completion))
        with patch("app.get_sarvam_client", return_value=client):
            reply, draft = sakhi.request_sakhi_response(
                "I sold 2 scarves for ₹120.", "en-IN", []
            )
        self.assertIn("2 scarves", reply)
        self.assertEqual(draft["amount"], 120)
        self.assertEqual(draft["quantity"], 2)

    def test_sarvam_business_recommendations_and_general_guidance_keep_illustrative_numbers(self):
        self.authenticate_assistant()
        cases = (
            (
                "business_recommendation",
                "How can I attract repeat customers?",
                "Send a thank-you message, ask what they liked, and test 2 simple bundles that fit your products.",
            ),
            (
                "general_guidance",
                "How can I get repeat customers?",
                "Send a warm thank-you after each order, ask what they liked, and test 2 simple bundles that fit your products.",
            ),
            (
                "business_data",
                "How much did I spend on supplies?",
                "I don't see any saved expense records for supplies yet. Add the expense with its date and amount, and I can total it for you.",
            ),
        )
        for intent, question, reply_text in cases:
            with self.subTest(intent=intent):
                completion = Mock(return_value=SimpleNamespace(choices=[
                    SimpleNamespace(message=SimpleNamespace(content=json.dumps({
                        "intent": intent,
                        "reply": reply_text,
                        "draft": None,
                    })))
                ]))
                client = SimpleNamespace(chat=SimpleNamespace(completions=completion))
                with patch("app.get_sarvam_client", return_value=client):
                    reply, draft = sakhi.request_sakhi_response(question, "en-IN", [])
                self.assertEqual(reply, reply_text)
                self.assertIsNone(draft)

    def test_voice_business_guidance_works_without_saved_products(self):
        self.authenticate_assistant()
        self.assertEqual(self.client.get("/api/products").get_json(), [])
        clarification = {
            "intent": "clarification",
            "reply": "Please add products before I can suggest pricing ideas.",
            "draft": None,
        }
        useful_answer = {
            "intent": "general_guidance",
            "reply": "Review material and packaging costs, test a small price increase, and compare customer response.",
            "draft": None,
        }
        completion = Mock(side_effect=[
            SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(clarification)))]),
            SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(useful_answer)))]),
        ])
        client = SimpleNamespace(chat=SimpleNamespace(completions=completion))

        with patch("app.get_sarvam_client", return_value=client):
            response = self.client.post("/api/assistant/interpret", json={
                "text": "How can I improve my profit margin without saved products?",
                "language": "en-IN",
            })

        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(response.get_json()["reply"], useful_answer["reply"])
        self.assertEqual(response.get_json()["draft"], {"intent": "question"})
        self.assertEqual(completion.call_count, 2)
        correction = completion.call_args_list[1].kwargs["messages"][-2]["content"]
        self.assertIn("general business knowledge", correction)
        self.assertNotIn("only the matching SQLite records", correction)

    def test_pricing_calculation_uses_explicit_prices_without_calling_sarvam(self):
        self.authenticate_assistant()
        question = "If cost price is ₹40 and selling price is ₹100, what is my profit margin on 3 units?"
        with patch("app.get_sarvam_client", side_effect=AssertionError("pricing math should be deterministic")):
            response = self.client.post("/api/assistant/interpret", json={
                "text": question,
                "language": "en-IN",
            })

        self.assertEqual(response.status_code, 200, response.get_json())
        reply = response.get_json()["reply"]
        self.assertIn("gross profit is ₹60.00 per unit", reply)
        self.assertIn("Gross margin is 60.00%", reply)
        self.assertIn("₹180.00 gross profit in total", reply)
        self.assertEqual(response.get_json()["draft"], {"intent": "question"})

    def test_pricing_calculation_uses_saved_product_prices(self):
        self.add_product("Pricing Soap", price=90, quantity=5)

        with patch("app.get_sarvam_client", side_effect=AssertionError("saved pricing math should be deterministic")):
            reply, draft = sakhi.request_sakhi_response(
                "What is my gross profit and margin on Pricing Soap?",
                "en-IN",
                [],
            )

        self.assertIn("For Pricing Soap", reply)
        self.assertIn("gross profit is ₹80.00 per unit", reply)
        self.assertIn("Gross margin is 88.89%", reply)
        self.assertIsNone(draft)

    def test_pricing_calculation_carries_prices_into_quantity_follow_up(self):
        history = [{
            "role": "user",
            "content": "Cost price is 40 and selling price is 100. What is my profit margin?",
        }]

        with patch("app.get_sarvam_client", side_effect=AssertionError("follow-up pricing math should be deterministic")):
            reply, draft = sakhi.request_sakhi_response("And for 5 units?", "en-IN", history)

        self.assertIn("Gross margin is 60.00%", reply)
        self.assertIn("₹300.00 gross profit in total", reply)
        self.assertIsNone(draft)

    def test_pricing_calculation_parses_supported_locales(self):
        cases = (
            ("ಖರೀದಿ ಬೆಲೆ 40, ಮಾರಾಟದ ಬೆಲೆ 100; ಲಾಭ ಎಷ್ಟು?", "kn-IN"),
            ("खरीद मूल्य 40, बिक्री मूल्य 100; लाभ कितना है?", "hi-IN"),
            ("வாங்கும் விலை 40, விற்பனை விலை 100; லாபம் எவ்வளவு?", "ta-IN"),
            ("కొనుగోలు ధర 40, అమ్మకం ధర 100; లాభం ఎంత?", "te-IN"),
            ("വാങ്ങൽ വില 40, വിൽപ്പന വില 100; ലാഭം എത്ര?", "ml-IN"),
        )
        for question, language in cases:
            with self.subTest(language=language):
                reply = sakhi.pricing_calculation_reply(
                    question,
                    language,
                    [],
                    {"products": []},
                )
                self.assertIn("₹60.00", reply)
                self.assertIn("60.00%", reply)

    def test_purchase_recommendation_corrects_invented_stock_and_order_quantities(self):
        self.authenticate_assistant()
        self.add_product("Handmade Soap", quantity=11)
        self.client.post("/api/transactions", json={
            "type": "sale",
            "amount": 360,
            "category": "Sales",
            "item": "Handmade Soap",
            "quantity": 4,
        })
        completion = Mock(return_value=SimpleNamespace(choices=[
            SimpleNamespace(message=SimpleNamespace(content=json.dumps({
                "intent": "purchase_recommendation",
                "reply": "You sold 4 soaps and have 7 in stock. Buy 3 more packs next week.",
                "draft": None,
            })))
        ]))
        client = SimpleNamespace(chat=SimpleNamespace(completions=completion))

        with patch("app.get_sarvam_client", return_value=client):
            reply, draft = sakhi.request_sakhi_response("What should I buy next?", "en-IN", [])

        self.assertIn("4 units of Handmade Soap sold", reply)
        self.assertIn("7 units currently in stock", reply)
        self.assertNotIn("Buy 3", reply)
        self.assertIsNone(draft)

    def test_purchase_guard_catches_spelled_out_order_sizes_and_demand_rates(self):
        unsafe_replies = (
            "Buy four to six packs next week.",
            "If you sell at one unit per week, then reorder.",
            "ಖರೀದಿಸುವಾಗ ಎರಡು ಘಟಕಗಳನ್ನು ತೆಗೆದುಕೊಳ್ಳಿ.",
        )
        for reply in unsafe_replies:
            with self.subTest(reply=reply):
                self.assertTrue(sakhi.purchase_reply_suggests_exact_quantity(reply))

    def test_assistant_snapshot_includes_sales_trends_and_customer_product_demand(self):
        self.add_product("Handmade Soap", price=120, quantity=7)
        self.client.post("/api/transactions", json={
            "type": "sale",
            "amount": 360,
            "category": "Sales",
            "item": "Handmade Soap",
            "quantity": 3,
            "customer": "Repeat buyer",
        })

        snapshot = sakhi.assistant_business_snapshot()

        soap = next(product for product in snapshot["products"] if product["name"] == "Handmade Soap")
        self.assertEqual(soap["quantity"], 4)
        self.assertEqual(soap["unit_gross_profit"], 110)
        self.assertEqual(soap["gross_margin_percent"], 91.67)
        self.assertEqual(soap["units_sold_last_30_days"], 3)
        self.assertEqual(snapshot["sales"]["last_30_days_total"], 360)
        self.assertEqual(snapshot["monthly_trends"][-1]["units_sold"], 3)
        self.assertEqual(snapshot["customer_product_preferences"][0]["item"], "Handmade Soap")

    def test_sakhi_intent_detection_handles_multilingual_data_and_followups(self):
        self.assertEqual(
            sakhi.infer_sakhi_intent("ನನ್ನ ಒಟ್ಟು ಮಾರಾಟ ಎಷ್ಟು?", []),
            "business_data",
        )
        self.assertEqual(
            sakhi.infer_sakhi_intent("What should I buy next?", []),
            "purchase_recommendation",
        )
        self.assertEqual(
            sakhi.infer_sakhi_intent("How can I get repeat customers?", []),
            "general_guidance",
        )
        self.assertEqual(
            sakhi.infer_sakhi_intent(
                "And this month?",
                [{"role": "user", "content": "Show my sales"}],
            ),
            "business_data",
        )

    def test_assistant_route_passes_conversation_history_and_returns_provider_error(self):
        self.authenticate_assistant()
        completion = Mock(return_value=SimpleNamespace(choices=[
            SimpleNamespace(message=SimpleNamespace(content=json.dumps({
                "intent": "business_data",
                "reply": "I can help with that.",
                "draft": None,
            })))
        ]))
        client = SimpleNamespace(chat=SimpleNamespace(completions=completion))
        with patch.dict(os.environ, {"SARVAM_API_KEY": ""}):
            response = self.client.post("/api/assistant/interpret", json={
                "text": "And this month?",
                "language": "ta-IN",
                "history": [{"role": "user", "text": "Show my sales"}],
            })
        self.assertEqual(response.status_code, 503)

        with patch("app.get_sarvam_client", return_value=client):
            response = self.client.post("/api/assistant/interpret", json={
                "text": "And this month?",
                "language": "ta-IN",
                "history": [{"role": "user", "text": "Show my sales"}],
            })
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(response.get_json()["provider"], "sarvam")
        messages = completion.call_args.kwargs["messages"]
        self.assertIn("Tamil", messages[0]["content"])
        self.assertEqual(messages[-2]["content"], "Show my sales")
        self.assertEqual(messages[-1]["content"], "And this month?")

    def test_assistant_route_requires_login(self):
        response = self.client.post("/api/assistant/interpret", json={
            "text": "What are my sales?",
            "language": "en-IN",
        })
        self.assertEqual(response.status_code, 401)

    def test_csv_import_is_real_and_repeatable(self):
        payload = b"type,amount,date,category,item,quantity,id\nsale,75,2026-01-03,Sales,CSV item,3,ref-1\n"
        for _ in range(2):
            response = self.client.post("/api/import/file", data={
                "kind": "transactions",
                "file": (io.BytesIO(payload), "sales.csv"),
            }, content_type="multipart/form-data")
            self.assertEqual(response.status_code, 200, response.get_json())
        rows = self.client.get("/api/transactions").get_json()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["source"], "file_upload")
        self.assertEqual(rows[0]["quantity"], 3)

    def test_import_rejects_missing_actual_dates_and_stock_quantities(self):
        missing_date = b"type,amount,category,id\nexpense,12,Supplies,expense-1\n"
        response = self.client.post("/api/import/file", data={
            "kind": "transactions",
            "file": (io.BytesIO(missing_date), "missing-date.csv"),
        }, content_type="multipart/form-data")
        self.assertEqual(response.status_code, 400)
        self.assertIn("actual date", response.get_json()["error"])
        self.assertEqual(self.client.get("/api/transactions").get_json(), [])

        missing_stock = b"name,price,id\nNo stock value,20,product-1\n"
        response = self.client.post("/api/import/file", data={
            "kind": "products",
            "file": (io.BytesIO(missing_stock), "missing-stock.csv"),
        }, content_type="multipart/form-data")
        self.assertEqual(response.status_code, 400)
        self.assertIn("stock quantity", response.get_json()["error"])
        self.assertEqual(self.client.get("/api/products").get_json(), [])

    def test_excel_product_import_preserves_unknown_cost_as_unknown(self):
        from openpyxl import Workbook

        workbook = Workbook()
        sheet = workbook.active
        sheet.append(["name", "price", "quantity", "id"])
        sheet.append(["Spreadsheet item", 42, 7, "sku-1"])
        output = io.BytesIO()
        workbook.save(output)
        response = self.client.post("/api/import/file", data={
            "kind": "products",
            "file": (io.BytesIO(output.getvalue()), "products.xlsx"),
        }, content_type="multipart/form-data")
        self.assertEqual(response.status_code, 200, response.get_json())
        product = self.client.get("/api/products").get_json()[0]
        self.assertFalse(product["cost_known"])
        self.assertEqual(product["quantity"], 7)
        self.assertEqual(product["source"], "file_upload")

    def test_oauth_state_validation_and_encrypted_token_storage(self):
        encryption_key = Fernet.generate_key().decode()
        with patch.dict(os.environ, {
            "ZOHO_CLIENT_ID": "server-client-id",
            "ZOHO_CLIENT_SECRET": "server-client-secret",
            "SAKHI_TOKEN_ENCRYPTION_KEY": encryption_key,
        }):
            start = self.client.get("/oauth/zoho_books/start")
            self.assertEqual(start.status_code, 302)
            authorization = parse_qs(urlparse(start.headers["Location"]).query)
            self.assertEqual(authorization["response_type"], ["code"])
            state = authorization["state"][0]
            with patch("app.request_json", return_value={
                "access_token": "access-secret",
                "refresh_token": "refresh-secret",
                "expires_in": 3600,
            }):
                callback = self.client.get(f"/oauth/zoho_books/callback?state={state}&code=authorization-code")
            self.assertEqual(callback.status_code, 302)
            status = self.client.get("/api/integrations").get_json()
            self.assertTrue(status["providers"]["zoho_books"]["connected"])
            self.assertTrue(status["providers"]["zoho_books"]["oauth_ready"])
            self.assertNotIn(b"access-secret", self.client.get("/api/integrations").data)
            with sakhi.connect() as db:
                token_row = db.execute("SELECT access_token,refresh_token FROM oauth_connections WHERE provider='zoho_books'").fetchone()
            self.assertNotIn("access-secret", token_row["access_token"])
            self.assertNotIn("refresh-secret", token_row["refresh_token"])

    def test_integration_status_requires_valid_token_encryption_key(self):
        with patch.dict(os.environ, {
            "ZOHO_CLIENT_ID": "server-client-id",
            "ZOHO_CLIENT_SECRET": "server-client-secret",
            "SAKHI_TOKEN_ENCRYPTION_KEY": "not-a-valid-fernet-key",
        }):
            status = self.client.get("/api/integrations").get_json()
        self.assertTrue(status["providers"]["zoho_books"]["configured"])
        self.assertFalse(status["providers"]["zoho_books"]["oauth_ready"])

    def test_zoho_pos_sync_upserts_items_and_invoice_sales(self):
        pos_payloads = {
            "/items?": {"items": [{
                "item_id": "pos-item-1", "name": "POS item", "rate": 25,
                "purchase_rate": 10, "stock_on_hand": 12,
            }]},
            "/invoices?": {"invoices": [{
                "invoice_id": "pos-invoice-1", "invoice_number": "INV-1",
                "date": date.today().isoformat(), "customer_name": "Actual customer",
                "line_items": [{"item_id": "pos-item-1", "name": "POS item", "quantity": 2, "rate": 25, "item_total": 50}],
            }]},
        }

        def zoho_response(_provider, url):
            for path, payload in pos_payloads.items():
                if path in url:
                    return payload
            self.fail(f"Unexpected Zoho POS URL: {url}")

        with patch("app.authenticated_json", side_effect=zoho_response):
            first = self.client.post("/api/integrations/zoho_pos/sync")
            second = self.client.post("/api/integrations/zoho_pos/sync")
        self.assertEqual(first.status_code, 200, first.get_json())
        self.assertEqual(second.status_code, 200, second.get_json())
        self.assertEqual(self.client.get("/api/products").get_json()[0]["quantity"], 12)
        transactions = self.client.get("/api/transactions").get_json()
        self.assertEqual(len(transactions), 1)
        self.assertEqual(transactions[0]["amount"], 50)
        self.assertEqual(transactions[0]["quantity"], 2)
        self.assertEqual(transactions[0]["source"], "zoho_pos")
        with sakhi.connect() as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM source_records WHERE source='zoho_pos' AND record_type='invoices'").fetchone()[0], 1)

    def test_zoho_books_sync_imports_expenses_bills_and_stores_payments_once(self):
        payloads = {
            "/expenses?": {"expenses": [{"expense_id": "exp-1", "amount": 125, "date": date.today().isoformat(), "account_name": "Supplies"}]},
            "/bills?": {"bills": [{"bill_id": "bill-1", "total": 200, "bill_date": date.today().isoformat(), "vendor_name": "Vendor"}]},
            "/vendorpayments?": {"vendorpayments": [{"payment_id": "pay-1", "amount": 200, "date": date.today().isoformat()}]},
        }

        def books_response(_provider, url):
            for path, payload in payloads.items():
                if path in url:
                    return payload
            self.fail(f"Unexpected Zoho Books URL: {url}")

        with patch.dict(os.environ, {"ZOHO_BOOKS_ORGANIZATION_ID": "org-1"}):
            with patch("app.authenticated_json", side_effect=books_response):
                response = self.client.post("/api/integrations/zoho_books/sync")
                repeated = self.client.post("/api/integrations/zoho_books/sync")
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(repeated.status_code, 200, repeated.get_json())
        self.assertEqual(self.client.get("/api/overview").get_json()["all_time_expenses"], 325)
        with sakhi.connect() as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM transactions WHERE source='zoho_books'").fetchone()[0], 2)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM source_records WHERE source='zoho_books' AND record_type='payments'").fetchone()[0], 1)

    def test_google_sheets_sync_imports_rows_using_sheet_identity(self):
        rows = [{
            "type": "expense", "amount": "18.5", "date": date.today().isoformat(),
            "category": "Packaging", "id": "sheet-row-1",
        }]
        with patch("app.fetch_google_sheet_rows", return_value=rows):
            response = self.client.post("/api/integrations/google_sheets/sync", json={
                "spreadsheet_id": "a" * 24,
                "range": "Transactions!A:Z",
                "kind": "transactions",
            })
        self.assertEqual(response.status_code, 200, response.get_json())
        transaction = self.client.get("/api/transactions").get_json()[0]
        self.assertEqual(transaction["source"], "google_sheets")
        self.assertEqual(transaction["amount"], 18.5)


if __name__ == "__main__":
    unittest.main()
