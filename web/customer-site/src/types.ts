export type AuctionStatus =
  | "draft"
  | "scheduled"
  | "live"
  | "extended"
  | "closed"
  | "cancelled"
  | "sold"
  | "reserve_not_met";

export interface AuctionImage {
  url: string;
  storagePath?: string;
  order?: number;
}

// Firestore Timestamps come back as ISO strings from the REST API (server-side cleanForJson)
// and as Firestore Timestamp-like objects ({ toDate(): Date }) from onSnapshot. Every field that
// holds a moment in time is typed to accept both so one normalizer (toMillis in lib/format.ts)
// can be used everywhere regardless of which source produced the auction object.
export type FirestoreMoment = string | { toDate: () => Date } | null | undefined;

export interface PublicAuction {
  id: string;
  auctionNumber: string;
  title: string;
  description: string;
  conditionSummary: string;
  category: string;
  branch: string;
  images: AuctionImage[];
  videoUrl: string | null;
  startingPrice: number;
  currentBid: number;
  minIncrement: number;
  minimumNextBid: number;
  bidCount: number;
  uniqueBidderCount: number;
  openAt: FirestoreMoment;
  closeAt: FirestoreMoment;
  originalCloseAt: FirestoreMoment;
  status: AuctionStatus;
  reserveEnabled: boolean;
  reserveMet: boolean;
  antiSnipingEnabled: boolean;
  demo: boolean;
}

export interface PublicBid {
  bidderDisplayId: string;
  amount: number;
  serverTimestamp: FirestoreMoment;
}

export interface BidSuccessResponse {
  ok: true;
  bid: { id: string; amount: number; bidderDisplayId: string };
  minimumNextBid: number;
  closeAt: FirestoreMoment;
  extended: boolean;
  previousBidderCustomerId: string | null;
}

export interface BidRejectResponse {
  ok: false;
  reason: string;
  message: string;
  minimumValidBid?: number;
  currentBid?: number;
}

export type BidResponse = BidSuccessResponse | BidRejectResponse;
