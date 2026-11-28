import os
import tempfile
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).with_name(".env"), override=False)


def main():
    def report(label, reply):
        printable = reply.encode("ascii", "backslashreplace").decode("ascii")
        print(f"{label}: {printable}")

    with tempfile.TemporaryDirectory(prefix="sakhi-sarvam-smoke-") as directory:
        os.environ["SAKHI_DB"] = str(Path(directory) / "smoke.db")
        from app import app

        with app.test_client() as client:
            signup = client.post("/api/auth/signup", json={
                "full_name": "SAKHI smoke test",
                "email": "sakhi-smoke@example.com",
                "password": "smoke-test-password",
                "confirm_password": "smoke-test-password",
            })
            if signup.status_code != 201:
                raise RuntimeError(f"Could not create temporary smoke-test account: {signup.get_json()}")

            product = client.post("/api/products", json={
                "name": "SAKHI smoke item",
                "cost": 50,
                "price": 125,
                "quantity": 11,
                "low_stock": 2,
            })
            if product.status_code != 201:
                raise RuntimeError(f"Could not create temporary smoke-test product: {product.get_json()}")
            sale = client.post("/api/transactions", json={
                "type": "sale",
                "amount": 500,
                "category": "Sales",
                "item": "SAKHI smoke item",
                "quantity": 4,
                "customer": "SAKHI test customer",
            })
            if sale.status_code != 201:
                raise RuntimeError(f"Could not create temporary smoke-test sale: {sale.get_json()}")

            history = []

            def ask(question):
                response = client.post("/api/assistant/interpret", json={
                    "text": question,
                    "language": "en-IN",
                    "history": history[-12:],
                })
                if response.status_code != 200:
                    raise RuntimeError(
                        f"Sarvam assistant request failed ({response.status_code}): "
                        f"{response.get_json()}"
                    )
                reply = response.get_json()["reply"]
                history.extend([
                    {"role": "user", "content": question},
                    {"role": "assistant", "content": reply},
                ])
                return reply

            records_reply = ask(
                "What are my recorded sales total and the remaining stock of SAKHI smoke item?"
            )
            if "500" not in records_reply or "7" not in records_reply:
                raise RuntimeError(
                    "The live assistant did not return the expected SQLite test figures: "
                    f"{records_reply}"
                )
            report("Records", records_reply)

            customer_reply = ask("And which customer bought that item?")
            if "SAKHI test customer" not in customer_reply:
                raise RuntimeError(
                    "The live assistant did not use the customer record in the follow-up: "
                    f"{customer_reply}"
                )
            report("Follow-up", customer_reply)

            for label, question in (
                ("Recommendation", "Given those sales and stock levels, what should I buy next?"),
                ("General guidance", "How can I encourage repeat orders from home-based customers?"),
            ):
                reply = ask(question)
                if not reply.strip() or "can't find that figure in your saved records" in reply.lower():
                    raise RuntimeError(f"The live assistant gave an unhelpful {label.lower()} answer: {reply}")
                report(label, reply)

            multilingual_questions = (
                ("kn-IN", "ನನ್ನ ಒಟ್ಟು ಮಾರಾಟ ಎಷ್ಟು?", (0x0C80, 0x0CFF)),
                ("hi-IN", "मेरी कुल बिक्री कितनी है?", (0x0900, 0x097F)),
                ("ta-IN", "எனது மொத்த விற்பனை எவ்வளவு?", (0x0B80, 0x0BFF)),
                ("te-IN", "నా మొత్తం అమ్మకాలు ఎంత?", (0x0C00, 0x0C7F)),
            )
            for language, question, (script_start, script_end) in multilingual_questions:
                response = client.post("/api/assistant/interpret", json={
                    "text": question,
                    "language": language,
                    "history": [],
                })
                if response.status_code != 200:
                    raise RuntimeError(
                        f"Sarvam assistant request failed ({response.status_code}): "
                        f"{response.get_json()}"
                    )
                reply = response.get_json()["reply"]
                if "500" not in reply or not any(
                    script_start <= ord(character) <= script_end for character in reply
                ):
                    raise RuntimeError(
                        f"The assistant did not return the saved sales total in {language}: {reply}"
                    )
                report(language, reply)


if __name__ == "__main__":
    main()
