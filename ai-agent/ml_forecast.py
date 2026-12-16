def predict_7day_mandi_trend(recent_prices: list, rain_prob: float) -> dict:
    if not recent_prices or len(recent_prices) < 3:
        recent_prices = [2100.0, 2125.0, 2150.0, 2140.0, 2180.0]
    y = [float(p) for p in recent_prices]
    n = len(y)
    x = list(range(n))
    mean_x = sum(x) / n
    mean_y = sum(y) / n
    denom = sum((xi - mean_x) ** 2 for xi in x) or 1.0
    slope = sum((x[i] - mean_x) * (y[i] - mean_y) for i in range(n)) / denom
    weather_adj = -1.5 if rain_prob > 60 else 1.2
    preds = [round(y[-1] + (slope + weather_adj) * d, 2) for d in range(1, 8)]
    trend = "बढ़ने की संभावना (Hold)" if preds[-1] > y[-1] else "गिरने या स्थिर रहने की संभावना (Sell)"
    return {
        "current_price": y[-1],
        "day_7_predicted_price": preds[-1],
        "daily_forecast": preds,
        "advice": trend
    }
