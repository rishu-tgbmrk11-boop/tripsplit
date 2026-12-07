"use client";
import {
  BedDouble,
  Bus,
  Car,
  CircleEllipsis,
  Footprints,
  Motorbike,
  Plane,
  Ship,
  ShoppingBag,
  Ticket,
  TrainFront,
  Utensils,
  CarTaxiFront,
  type LucideIcon,
} from "lucide-react";
import type { TravelMode } from "@/lib/dto";
import type { Category } from "@/lib/engine";

export const MODE_ICON: Record<TravelMode, LucideIcon> = {
  car: Car,
  bus: Bus,
  train: TrainFront,
  flight: Plane,
  bike: Motorbike,
  walk: Footprints,
  auto: CarTaxiFront,
  ferry: Ship,
};

export const CATEGORY_ICON: Record<Category, LucideIcon> = {
  stay: BedDouble,
  food: Utensils,
  transport: Car,
  activities: Ticket,
  shopping: ShoppingBag,
  other: CircleEllipsis,
};

/** Chart + chip colours per category (consistent everywhere). */
export const CATEGORY_COLOR: Record<Category, string> = {
  stay: "#5b5bf0",
  food: "#f7861b",
  transport: "#0ea5e9",
  activities: "#10b981",
  shopping: "#ec4899",
  other: "#94a3b8",
};

export const CATEGORY_BG: Record<Category, string> = {
  stay: "bg-brand-50 text-brand-600",
  food: "bg-saffron-50 text-saffron-600",
  transport: "bg-sky-50 text-sky-600",
  activities: "bg-emerald-50 text-emerald-600",
  shopping: "bg-pink-50 text-pink-600",
  other: "bg-zinc-100 text-zinc-500",
};
