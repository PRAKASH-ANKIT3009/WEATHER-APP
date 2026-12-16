import os
import io
import json
from datetime import datetime
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from groq import Groq
import edge_tts
from dotenv import load_dotenv

from mcp_tools import mcp
from ml_forecast import predict_7day_mandi_trend

load_dotenv(dotenv_path="../.env")
app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/health")
async def health_check():
    return {"status": "ok", "service": "Mausam Saathi AI Co-Pilot"}

def detect_crop_from_query(query: str, default_crop: str) -> str:
    q = query.lower()
    mapping = {
        "makka": "Maize", "मक्का": "Maize", "maize": "Maize",
        "gehu": "Wheat", "गेहूं": "Wheat", "wheat": "Wheat",
        "dhan": "Rice", "धान": "Rice", "rice": "Rice",
        "aloo": "Potato", "allu": "Potato", "alu": "Potato", "आलू": "Potato", "potato": "Potato",
        "tamatar": "Tomato", "टमाटर": "Tomato", "tomato": "Tomato",
        "sarso": "Mustard", "सरसों": "Mustard", "mustard": "Mustard",
        "chana": "Chickpea", "चना": "Chickpea",
        "pyaj": "Onion", "pyaz": "Onion", "प्याज": "Onion", "onion": "Onion"
    }
    for key, val in mapping.items():
        if key in q:
            return val
    return default_crop

def detect_city_from_query(query: str, default_loc: str, lat: float, lon: float):
    q = query.lower()
    cities = {
        "patna": ("Patna", "Bihar", 25.59, 85.13),
        "पटना": ("Patna", "Bihar", 25.59, 85.13),
        "gaya": ("Gaya", "Bihar", 24.79, 85.00),
        "muzaffarpur": ("Muzaffarpur", "Bihar", 26.12, 85.39),
        "bhagalpur": ("Bhagalpur", "Bihar", 25.24, 86.98),
        "samastipur": ("Samastipur", "Bihar", 25.86, 85.78),
        "khagaria": ("Khagaria", "Bihar", 25.50, 86.47),
        "sasaram": ("Sasaram", "Bihar", 24.95, 84.01),
        "ranchi": ("Ranchi", "Jharkhand", 23.34, 85.31),
        "lucknow": ("Lucknow", "Uttar Pradesh", 26.85, 80.95),
    }
    for key, (city, st, c_lat, c_lon) in cities.items():
        if key in q:
            return city, st, c_lat, c_lon
    return default_loc, "Bihar", lat, lon

async def fetch_mcp_and_ml_node(state: dict) -> dict:
    crop = detect_crop_from_query(state["query"], state["crop"])
    city, st, lat, lon = detect_city_from_query(state["query"], state["location"], state["lat"], state["lon"])
    state["crop"] = crop
    state["location"] = city
    state["state"] = st

    weather = await mcp.tools["get_live_weather_forecast"](lat, lon)
    rain_list = weather.get("precipitation_probability_max", [10, 10])
    temp_list = weather.get("temperature_2m_max", [22, 22])
    rain_24h = rain_list[0] if rain_list else 10

    weather_summary = (
        f"{city} में आज अधिकतम तापमान {temp_list[0]}°C और बारिश की संभावना {rain_list[0]}% है; "
        f"कल तापमान {temp_list[1] if len(temp_list) > 1 else temp_list[0]}°C और बारिश {rain_list[1] if len(rain_list) > 1 else rain_24h}% संभावित है।"
    )

    mandi_records = await mcp.tools["get_mandi_prices"](st, crop)
    prices = [float(r.get("modal_price", 1650)) for r in mandi_records if r.get("modal_price")]
    ml_forecast = predict_7day_mandi_trend(prices, rain_24h)
    return {**state, "weather_summary": weather_summary, "ml_price_data": ml_forecast}

def self_rag_node(state: dict) -> dict:
    with open("data/kvk_notes.txt", "r", encoding="utf-8") as f:
        docs = [line.strip() for line in f.read().split("\n") if line.strip()]
    relevant = [d for d in docs if any(w in d.lower() for w in [state["crop"].lower(), state["soil"].lower(), "पीले", "yellow", "सिंचाई", "rain"])]
    context = "\n".join(relevant) if relevant else "\n".join(docs[:2])
    return {**state, "rag_context": context}

def get_available_chat_models(client: Groq) -> list:
    excluded = ("whisper", "guard", "tts", "orpheus", "safeguard", "embed", "vision-preview")
    try:
        all_ids = [
            m.id for m in client.models.list().data
            if not any(bad in m.id.lower() for bad in excluded)
        ]
        def rank(mid: str) -> int:
            m = mid.lower()
            if "120b" in m or "70b" in m:
                return 0
            if "32b" in m or "maverick" in m:
                return 1
            if "scout" in m or "17b" in m or "20b" in m:
                return 2
            return 3
        return sorted(all_ids, key=rank)
    except Exception:
        return ["meta-llama/llama-4-scout-17b-16e-instruct"]

def synthesize_node(state: dict) -> dict:
    api_key = os.getenv("GROQ_API_KEY", "").strip()
    if not api_key:
        return {**state, "final_answer": "⚠️ .env फाइल में GROQ_API_KEY नहीं मिली।", "suggestions": []}
    groq_client = Groq(api_key=api_key)
    models = get_available_chat_models(groq_client)
    ml = state["ml_price_data"]
    today_str = datetime.now().strftime("%d %B %Y")

    history_text = ""
    for msg in state.get("history", [])[-4:]:
        role_label = "किसान" if msg.get("role") == "user" else "AI सलाहकार"
        history_text += f"{role_label}: {msg.get('text', '')}\n"

    system_msg = (
        "आप भारत के किसानों के लिए एक अनुभवी कृषि वैज्ञानिक और मौसम सलाहकार (Mausam Saathi AI Kisan Co-Pilot) हैं। "
        "यदि किसान पिछले जवाब से जुड़ा कोई फॉलो-अप या स्पष्टीकरण (clarification) पूछता है, तो पिछली बातचीत के आधार पर सरल भाषा में समझाएं। "
        "हमेशा वैध JSON ऑब्जेक्ट में ही उत्तर दें जिसमें दो keys हों: 'answer' (पूरा स्पष्ट हिंदी/अंग्रेजी उत्तर) और 'suggestions' (किसान के पूछने लायक 3 छोटे अगले संभावित प्रश्न)।"
        "किसान यदि भोजपुरी, मैथिली, अवधी या देसी हिंदी में सवाल पूछे, तो उसे पूरी तरह समझकर आसान और सम्मानजनक हिंदी/स्थानीय लहजे में उत्तर दें।"
    )
    user_msg = f"""
आज की तारीख: {today_str}
पिछली बातचीत (Memory):
{history_text if history_text else "कोई पिछली बातचीत नहीं।"}

किसान का नया प्रश्न: "{state['query']}"
स्थान: {state['location']}, {state['state']} | फसल: {state['crop']} | मिट्टी: {state['soil']}
लाइव मौसम डेटा: {state['weather_summary']}
मंडी भाव (ML मॉडल): वर्तमान भाव ₹{ml['current_price']}/क्विंटल, 7-दिन अनुमान ₹{ml['day_7_predicted_price']}/क्विंटल ({ml['advice']})
ICAR/KVK सलाह: {state['rag_context']}

कृपया केवल इस JSON फॉर्मेट में उत्तर दें:
{{
  "answer": "यहाँ किसान के सवाल का पूरा, स्पष्ट और व्यावहारिक उत्तर लिखें...",
  "suggestions": [
    "अगला संभावित सवाल 1?",
    "अगला संभावित सवाल 2?",
    "अगला संभावित सवाल 3?"
  ]
}}
"""
    for model_id in models[:5]:
        try:
            chat = groq_client.chat.completions.create(
                model=model_id,
                messages=[
                    {"role": "system", "content": system_msg},
                    {"role": "user", "content": user_msg}
                ],
                response_format={"type": "json_object"},
                temperature=0.25,
                max_tokens=1500
            )
            raw = chat.choices[0].message.content.strip()
            parsed = json.loads(raw)
            ans = parsed.get("answer", "").strip()
            suggs = parsed.get("suggestions", [])[:3]
            if ans:
                return {**state, "final_answer": ans, "suggestions": suggs}
        except Exception:
            continue
    return {**state, "final_answer": "⚠️ कृपया दोबारा प्रयास करें।", "suggestions": []}

class CopilotRequest(BaseModel):
    query: str
    location: str = "Patna"
    state: str = "Bihar"
    crop: str = "Rice"
    soil: str = "Loam"
    language: str = "hi"
    lat: float = 25.59
    lon: float = 85.13
    history: list = []

class TTSRequest(BaseModel):
    text: str
    language: str = "hi"

@app.post("/api/kisan-copilot")
async def run_copilot(req: CopilotRequest):
    try:
        state = req.model_dump()
        state = await fetch_mcp_and_ml_node(state)
        state = self_rag_node(state)
        state = synthesize_node(state)
        return {
            "answer": state["final_answer"],
            "suggestions": state.get("suggestions", []),
            "ml_forecast": state["ml_price_data"]
        }
    except Exception as e:
        return {"answer": f"⚠️ AI Agent Error: {str(e)}", "suggestions": []}

@app.post("/api/tts")
async def generate_natural_tts(req: TTSRequest):
    clean_text = req.text.replace("*", "").replace("#", "").replace("•", "").strip()[:1500]
    voice = "en-IN-NeerjaNeural" if req.language == "en" else "hi-IN-SwaraNeural"
    communicate = edge_tts.Communicate(clean_text, voice, rate="+0%")
    audio_stream = io.BytesIO()
    async for chunk in communicate.stream():
        if chunk["type"] == "audio":
            audio_stream.write(chunk["data"])
    audio_stream.seek(0)
    return StreamingResponse(audio_stream, media_type="audio/mpeg")

class LeafScanRequest(BaseModel):
    image_base64: str
    crop: str = "Unknown"
    location: str = "Bihar"
    language: str = "hi"

@app.post("/api/analyze-leaf")
async def analyze_crop_leaf(req: LeafScanRequest):
    api_key = os.getenv("GROQ_API_KEY", "").strip()
    if not api_key:
        return {"diagnosis": "⚠️ GROQ_API_KEY सेट नहीं है।"}
    groq_client = Groq(api_key=api_key)
    
    prompt = (
        f"आप एक अनुभवी भारतीय कृषि वैज्ञानिक हैं। यह {req.crop} फसल की पत्ती की फोटो है (स्थान: {req.location})। "
        f"भाषा '{req.language}' में ठीक 3 छोटे बिंदुओं में बताएं:\n"
        "1. 🔍 संभावित रोग या पोषक तत्व की कमी:\n"
        "2. 💊 ICAR/KVK प्रमाणित प्राथमिक उपचार (बिना किसी खतरनाक ब्रांड नाम के):\n"
        "3. 🛡️ बचाव और सिंचाई सावधानी (अंत में लिखें: नज़दीकी KVK केंद्र से दवा की सही मात्रा पुष्ट करें)।"
    )
    try:
        chat = groq_client.chat.completions.create(
            model="meta-llama/llama-4-scout-17b-16e-instruct",
            messages=[
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {"type": "image_url", "image_url": {"url": req.image_base64}}
                    ]
                }
            ],
            temperature=0.2,
            max_tokens=800
        )
        return {"diagnosis": chat.choices[0].message.content.strip()}
    except Exception as e:
        return {"diagnosis": f"⚠️ फोटो विश्लेषण में त्रुटि: {str(e)}"}

