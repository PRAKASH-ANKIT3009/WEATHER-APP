import os
import httpx
from dotenv import load_dotenv

load_dotenv(dotenv_path="../.env")

class MCPToolServer:
    def __init__(self, name: str):
        self.name = name
        self.tools = {}

    def tool(self):
        def decorator(func):
            self.tools[func.__name__] = func
            return func
        return decorator

mcp = MCPToolServer("MausamSaathi-MCP")

@mcp.tool()
async def get_live_weather_forecast(lat: float, lon: float) -> dict:
    url = (
        f"https://open-meteo.com"
        f"?latitude={lat}&longitude={lon}&daily=temperature_2m_max,precipitation_probability_max,windspeed_10m_max&timezone=auto"
    )
    try:
        async with httpx.AsyncClient() as client:
            res = await client.get(url, timeout=10.0)
            return res.json().get("daily", {})
    except Exception as e:
        return {"error": str(e), "precipitation_probability_max": [20]}

@mcp.tool()
async def get_mandi_prices(state: str, commodity: str) -> list:
    api_key = os.getenv("DATA_GOV_IN_API_KEY", "")
    if not api_key:
        return [{"market": "Local Mandi", "modal_price": 2180, "note": "Fallback data"}]
    url = (
        f"https://data.gov.in"
        f"?api-key={api_key}&format=json&filters[state]={state}&filters[commodity]={commodity}&limit=5"
    )
    try:
        async with httpx.AsyncClient() as client:
            res = await client.get(url, timeout=10.0)
            return res.json().get("records", [])
    except Exception:
        return [{"market": "Local Mandi", "modal_price": 2180, "note": "Fallback data"}]
