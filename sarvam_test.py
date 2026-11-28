import os
import httpx
from dotenv import load_dotenv
from sarvamai import SarvamAI

load_dotenv()

api_key = os.getenv("SARVAM_API_KEY")
if not api_key:
    raise ValueError("SARVAM_API_KEY not found in environment variables")

http_client = httpx.Client(verify=False)

client = SarvamAI(
    api_subscription_key=api_key,
    httpx_client=http_client
)

response = client.chat.completions(
    model="sarvam-105b-conversations",
    messages=[{"role": "user", "content": "Hello, can you introduce yourself?"}]
)

print(response.choices[0].message.content)
