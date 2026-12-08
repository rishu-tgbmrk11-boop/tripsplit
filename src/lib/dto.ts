/** Shapes the API sends to the browser. Shared by server and client. */
import type { Category, SplitType } from "./engine/types";

export const TRAVEL_MODES = ["car", "bus", "train", "flight", "bike", "walk", "auto", "ferry"] as const;
export type TravelMode = (typeof TRAVEL_MODES)[number];

export interface TripDTO {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  currency: string;
  timezone: string;
  inviteCode: string;
  status: "active" | "closed";
  closedAt: string | null;
  isDemo: boolean;
  budgetPaise: number | null;
  rev: number;
  version: number;
  createdAt: string;
}

export interface MemberDTO {
  id: string;
  name: string;
  role: "admin" | "member";
  upiId: string | null;
  /** null = on the trip from the start. */
  joinedAt: string | null;
  leftAt: string | null;
  claimed: boolean;
  order: number;
  version: number;
  /** When this person joined the trip in the app (recorded by the system). */
  createdAt: string;
}

export interface StopDTO {
  id: string;
  name: string;
  position: string;
  lat: number | null;
  lon: number | null;
  placeDetail: string | null;
  arriveAt: string | null;
  departAt: string | null;
  notes: string | null;
  version: number;
  updatedAt: string;
  updatedBy: string | null;
}

export interface LegDTO {
  fromStopId: string;
  toStopId: string;
  mode: TravelMode;
  notes: string | null;
  version: number;
  updatedBy: string | null;
}

export interface ExpenseDTO {
  id: string;
  title: string;
  amount: number;
  category: Category;
  occurredAt: string;
  paidBy: string;
  splitType: SplitType;
  participantMode: "all" | "some";
  participants: string[];
  exactShares: Record<string, number> | null;
  shareWeights: Record<string, number> | null;
  includeOverride: string[];
  isPlanned: boolean;
  stopId: string | null;
  notes: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  /** Paid in another currency; `amount` is then the converted amount in the trip currency. */
  fx?: ExpenseFx | null;
  /** Saved on this phone while offline, not on the server yet. */
  pending?: boolean;
  /** Shown at once while the first send is on its way (pending, but not offline). */
  sending?: boolean;
}

export interface ExpenseFx {
  currency: string;
  /** Amount as paid, in hundredths of that currency. */
  amount: number;
  /** Trip-currency units per 1 unit of that currency, x 1,000,000. */
  rateMicro: number;
}

export interface TransferDTO {
  id: string;
  fromId: string;
  toId: string;
  amount: number;
  occurredAt: string;
  method: string;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
  pending?: boolean;
  sending?: boolean;
}

export interface ActivityDTO {
  id: number;
  memberId: string | null;
  kind: string;
  message: string;
  createdAt: string;
}

export interface Snapshot {
  trip: TripDTO;
  me: { memberId: string; role: "admin" | "member" };
  members: MemberDTO[];
  /** Ordered by position (route order), deleted stops excluded. */
  stops: StopDTO[];
  legs: LegDTO[];
  /** Not deleted, ordered by occurredAt desc. */
  expenses: ExpenseDTO[];
  transfers: TransferDTO[];
  activity: ActivityDTO[];
  serverTime: string;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}
