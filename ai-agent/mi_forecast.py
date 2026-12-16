import numpy as np
from sklearn.ensemble import GradientBoostingRegressor

def predict_7day_mandi_trend(recent_prices: list, rain_prob: float) -> dict:
    """Trains a quick regressor on recent prices & weather factor to forecast 7-day trend."""
    if not recent_prices or len(recent_prices) < 3:
        recent_prices = [2100, 2125, 2150, 2140, 2180]
    
    X = np.array([[i, rain_prob] for i in range(len(recent_prices))])
    y = np.array(recent_prices, dtype=float)
    
    model = GradientBoostingRegressor(n_estimators=50, random_state=42)
    model.fit(X, y)
    
    future_X = np.array([[len(recent_prices) + d, rain_prob] for d in range(1, 8)])
    preds = [round(float(p), 2) for p in model.predict(future_X)]
    
    trend = "बढ़ने की संभावना (Hold)" if preds[-1] > y[-1] else "गिरने या स्थिर रहने की संभावना (Sell)"
    return {
        "current_price": float(y[-1]),
        "day_7_predicted_price": preds[-1],
        "daily_forecast": preds,
        "advice": trend
    }
