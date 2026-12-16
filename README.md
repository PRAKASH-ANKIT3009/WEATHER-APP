# Mausam Saathi — Autonomous AI Kisan & Climate Co-Pilot

**Live App:** https://netlify.app

A full-stack weather intelligence PWA upgraded with a distributed **Python Agentic AI microservice** combining **Model Context Protocol (MCP)** tool servers, **7-day mandi price trend ML forecasting**, **Self-RAG** over verified ICAR/KVK crop advisories, **Groq Vision leaf disease scanning**, and **Microsoft Neural Hindi/English TTS**.

## Agentic AI Architecture (`ai-agent/`)
- **Supervisor & Multi-Step Pipeline (`ai-agent/main.py`):** Extracts user location, crop, soil, and conversation history to orchestrate live weather, mandi ML predictions, and ICAR/KVK retrieval.
- **MCP Tool Server (`ai-agent/mcp_tools.py`):** Fetches real-time 5-day Open-Meteo forecasts and Agmarknet mandi modal prices.
- **Mandi Price ML Forecaster (`ai-agent/ml_forecast.py`):** Predicts 7-day crop price trends adjusted for upcoming rainfall probability.
- **Multimodal & Voice-First UX:** Supports Hindi/English/regional speech input, **Microsoft Swara/Neerja Neural TTS**, **Crop Leaf Photo Disease Diagnosis**, and **1-Click WhatsApp Advisory Sharing**.

---

# Mausam Saathi — HTML/CSS/JavaScript + Node.js + MongoDB

The original dashboard stays in vanilla HTML/CSS/JavaScript. Express and Mongoose provide the API and MongoDB storage.

## Requirements

- Node.js 20 or later
- MongoDB running locally, or a MongoDB Atlas connection URI
- Internet access for Open-Meteo city search and forecast data

## Configure MongoDB

From Git Bash in this project folder:

```bash
cp .env.example .env
notepad .env
```

The example URI works if local MongoDB is installed and running:

```env
MONGODB_URI=mongodb://127.0.0.1:27017/mausam_dost
```

If using MongoDB Atlas, replace it with your cluster connection URI. Add your current IP in the Atlas network access settings and use the database name `mausam_dost`. Keep `.env` private; it is ignored by Git.

## Enable background alerts

Web Push needs VAPID keys and a secure origin (HTTPS, or `localhost` for development). Generate a key pair:

```bash
npm run generate:vapid
```

Copy the printed `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` into `.env`, set `VAPID_SUBJECT` to a contact email, then restart `npm run dev`. In the app, sign in, select a place and allow browser notifications. The in-process monitor runs hourly while the server is awake.

For dependable checks while a free Render service sleeps, set a random `ALERT_CRON_SECRET` on Render and configure these GitHub repository Actions secrets:

- `ALERT_CRON_URL`: `https://YOUR-RENDER-SERVICE.onrender.com/api/alerts/dispatch`
- `ALERT_CRON_SECRET`: the same long random value as the Render environment variable

The included `.github/workflows/weather-alerts.yml` then requests a check every 10 minutes. Add `MONGODB_URI`, both VAPID keys, `VAPID_SUBJECT`, `ALERT_CRON_SECRET`, and `NODE_ENV=production` to Render's environment variables. Never commit secret values.

## Run

```bash
npm install
npm run dev
```

Open <http://localhost:3000>. The same URL is used for the page and the Node API; do not open `index.html` directly.

## Features

- City search and forecast requests go through the Node/Express backend
- Current conditions, seven-day outlook and selectable hourly forecast
- Celsius/Fahrenheit units
- Email/password accounts with scrypt-hashed passwords and HttpOnly database-backed sessions
- Saved cities and push alert subscriptions are scoped to the signed-in account
- Weather-aware outdoor activity score and suggestion
- District/town search and precise device location
- Recent radar map and rainfall forecast outlook
- Farmer task suggestions for irrigation, spraying, and harvesting
- Heat index, UV guidance, and hourly activity windows
- US AQI estimate with simple health guidance
- Crop and growth-stage-aware field work notes
- Premium Hindi/English crop and soil screening, crop-care first steps, and district mandi prices with a clearly labelled recent-trend scenario
- Shareable forecast text and print-to-PDF report
- PWA install entry point, offline app shell, and last-place forecast cache
- Forecast questions and answers in English, Hindi, Bengali, Tamil, Telugu, and Marathi; voice input/output uses browser speech support
- Browser push alerts with user-selected rain threshold and recent delivery history
- Historical 7-day, 30-day, and India-season comparisons

## Data and product limits

- Weather forecasts, geocoding and historical model data use [Open-Meteo](https://open-meteo.com/). Its free API is for non-commercial use; commercial use needs a commercial licence. Historical ERA5 data is delayed by several days and is a model reanalysis, not a local station measurement.
- The radar view uses [RainViewer](https://www.rainviewer.com/). Its current public endpoint provides past radar frames, not future radar nowcasts. The free API is for personal/educational and small community use, with required attribution; commercial use or guaranteed uptime needs an agreement with the provider.
- Forecast notifications are model-based estimates, not official IMD warnings. The farm helper is general guidance and does not account for crop variety, field sensors, soil tests, or local agricultural advisories.
- The farmer helper uses transparent forecast thresholds; for spraying, it flags rain probability above 60% or wind above 15 km/h in the next 24 hours. Use the pesticide label and local advisories.
- Voice input requires a browser that supports Web Speech Recognition and microphone permission. Spoken answers use the device's available speech voices; typed questions and written answers remain available if voice support is missing.
- Air quality uses Open-Meteo's modelled US AQI and particulate estimates; it is not a ground monitor or medical advice. PWA installation prompts vary by browser; supported browsers may show the in-app install prompt, while others use their browser's Install/Add to Home Screen menu.
- Crop screening uses broad crop soil pH/texture ranges and India-wide seasonal baselines, then scopes mandi records to the selected state and district. Enter soil texture/pH from field knowledge or a soil test; GPS does not measure plot soil. Crop-care guidance is for scouting and diagnosis and does not recommend pesticide brands or doses. To enable mandi rates, add `DATA_GOV_IN_API_KEY` to `.env` locally and to the Render backend environment; keep it server-side. The optional seven-day price scenario is a simple trend from reported historical modal prices, not a reliable or guaranteed forecast.
- GitHub scheduled workflows can be delayed by GitHub's scheduler, and free hosting may take time to wake up. Alerts are estimates and are not an emergency-warning service.
- The first account created claims saved places and alert subscriptions that existed before account support was added.
