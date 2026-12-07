import type { TravelMode } from "./dto";
import type { Category } from "./engine/types";

export const MODE_LABEL: Record<TravelMode, string> = {
  car: "Car / Cab",
  bus: "Bus",
  train: "Train",
  flight: "Flight",
  bike: "Bike / Scooter",
  walk: "Walk",
  auto: "Auto-rickshaw",
  ferry: "Ferry / Boat",
};

/** Rough door-to-door speeds (km/h) and fixed overheads (min) used for travel-time estimates. */
export const MODE_SPEED: Record<TravelMode, { kmh: number; overheadMin: number; roadFactor: number }> = {
  car: { kmh: 50, overheadMin: 0, roadFactor: 1.3 },
  bus: { kmh: 40, overheadMin: 20, roadFactor: 1.3 },
  train: { kmh: 55, overheadMin: 30, roadFactor: 1.25 },
  flight: { kmh: 650, overheadMin: 150, roadFactor: 1.05 },
  bike: { kmh: 40, overheadMin: 0, roadFactor: 1.3 },
  walk: { kmh: 4.5, overheadMin: 0, roadFactor: 1.25 },
  auto: { kmh: 25, overheadMin: 0, roadFactor: 1.3 },
  ferry: { kmh: 25, overheadMin: 30, roadFactor: 1.1 },
};

/** Approximate CO2 per passenger-km (kg), for the eco comparison. Indicative values. */
export const MODE_CO2_KG_PER_KM: Record<TravelMode, number> = {
  car: 0.12,
  bus: 0.03,
  train: 0.02,
  flight: 0.15,
  bike: 0.05,
  walk: 0,
  auto: 0.07,
  ferry: 0.1,
};

export const CATEGORY_LABEL: Record<Category, string> = {
  stay: "Stay",
  food: "Food",
  transport: "Transport",
  activities: "Activities",
  shopping: "Shopping",
  other: "Other",
};

/** Guess a category from an expense title (deterministic keyword match; user can change it). */
export function guessCategory(title: string): Category | null {
  const t = title.toLowerCase();
  const rules: [Category, RegExp][] = [
    ["stay", /hotel|hostel|stay|room|airbnb|oyo|resort|homestay|camp|tent|guest ?house|lodge|haveli/],
    ["food", /dinner|lunch|breakfast|food|meal|snack|chai|tea|coffee|cafe|restaurant|dhaba|thali|drinks?|beer|water|juice|lassi|kachori|biryani|pizza|swiggy|zomato|ice ?cream|sweets?/],
    ["transport", /cab|taxi|uber|ola|rapido|auto|rickshaw|train|bus|flight|fuel|petrol|diesel|toll|parking|metro|scooter|bike|rental|car|tempo|ferry|boat|ticket.*(train|bus|flight)/],
    ["activities", /ticket|entry|fort|museum|palace|safari|tour|guide|ride|camel|show|park|temple|boating|trek|activity|adventure|zipline|paragliding|puja|light ?show/],
    ["shopping", /shop|souvenir|market|bazaar|clothes|dress|gift|saree|jewel|bangle|handicraft|shoes/],
  ];
  for (const [cat, re] of rules) if (re.test(t)) return cat;
  return null;
}
