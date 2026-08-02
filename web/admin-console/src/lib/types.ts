export type StaffRole = "owner" | "manager" | "staff" | "viewer";

export type AuctionStatus =
  | "draft"
  | "scheduled"
  | "live"
  | "extended"
  | "paused"
  | "closed"
  | "cancelled"
  | "sold"
  | "reserve_not_met";

export type Branch = "Gaborone Main" | "Tlokweng";

export interface AuctionImage {
  url: string;
  storagePath: string;
  order: number;
}

export interface AntiSnipingConfig {
  enabled: boolean;
  triggerWindowSeconds: number;
  extensionSeconds: number;
  maxCumulativeExtensionSeconds: number | null;
  notifyOnExtension: boolean;
  cumulativeExtensionSeconds: number;
}

export interface VerificationConfig {
  requiredTier: "none" | "basic" | "enhanced";
  depositRequired: boolean;
  depositType: "none" | "fixed" | "percentage";
  depositAmount: number | null;
  depositPercentage: number | null;
}

// Full admin-only auction document, as returned by /api/admin/auctions*.
// Timestamps arrive as ISO strings — cleanForJson() on the backend converts every
// Firestore Timestamp with `.toDate().toISOString()` before the response is sent.
export interface Auction {
  id: string;
  auctionNumber: string;
  title: string;
  description: string;
  conditionSummary: string;
  category: string;
  branch: Branch;
  images: AuctionImage[];
  videoUrl: string | null;
  linkedLoanId: string | null;
  linkedItemId: string | null;
  startingPrice: number;
  reserveEnabled: boolean;
  reservePrice: number | null;
  minIncrement: number;
  currentBid: number;
  currentBidderId: string | null;
  bidCount: number;
  uniqueBidderCount: number;
  openAt: string;
  closeAt: string;
  originalCloseAt: string;
  status: AuctionStatus;
  antiSniping: AntiSnipingConfig;
  verification: VerificationConfig;
  winnerCustomerId: string | null;
  winningBidId: string | null;
  paymentDeadline: string | null;
  createdBy: { source: string; uid: string | null };
  publishedAt: string | null;
  cancelledReason: string | null;
  pausedReason?: string | null;
  demo: boolean;
  createdAt: string;
  updatedAt: string;
}

export type BidStatus = "accepted" | "rejected";
export type BidSource = "website" | "whatsapp" | "admin_manual";

export interface Bid {
  id: string;
  auctionId: string;
  auctionNumber: string;
  customerId: string;
  bidderDisplayId: string;
  amount: number;
  status: BidStatus;
  rejectReason: string | null;
  source: BidSource;
  idempotencyKey: string;
  serverTimestamp: string;
  clientSubmittedAt: string | null;
  resultingCurrentBid: number;
  triggeredExtension: boolean;
}

export type PaymentStatus =
  | "pending"
  | "proof_submitted"
  | "under_review"
  | "confirmed"
  | "failed"
  | "expired"
  | "refunded";

export type PaymentMethod = "bank_transfer" | "cash" | "orange_money" | "other";

// Read directly from Firestore (staff-only read, backend-only write) — no admin list
// endpoint exists for this collection, matching firestore.rules' intent that staff read
// these collections client-side and mutate them only through the confirm/ready/collected routes.
export interface PaymentRecord {
  id: string;
  winnerId: string;
  auctionId: string;
  customerId: string;
  amount: number;
  method: PaymentMethod;
  status: PaymentStatus;
  proofUrl: string | null;
  reference: string | null;
  confirmedByUid: string | null;
  confirmedAt: unknown;
  createdAt: unknown;
}

export type CollectionStatus = "pending" | "ready" | "collected" | "overdue";

export interface CollectionRecord {
  id: string;
  winnerId: string;
  auctionId: string;
  customerId: string;
  branch: Branch;
  status: CollectionStatus;
  scheduledAt: unknown;
  collectedAt: unknown;
  collectedByUid: string | null;
  notes: string | null;
}

export interface MessageTemplate {
  id: string;
  name: string;
  category: string;
  metaTemplateName: string | null;
  metaStatus: "draft" | "submitted" | "approved" | "rejected";
  language: string;
  bodyText: string;
  variables: string[];
  buttons: { type: string; text: string }[];
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export type CampaignStatus = "draft" | "scheduled" | "sending" | "sent" | "cancelled";

export interface CampaignStats {
  targeted: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  bidsGenerated: number;
}

export interface Campaign {
  id: string;
  name: string;
  auctionIds: string[];
  segment: { type: "all" | "tag" | "list"; value?: string };
  templateId: string;
  status: CampaignStatus;
  scheduledAt: string | null;
  sentAt: string | null;
  stats: CampaignStats;
  createdByUid: string;
  createdAt: string;
}

export type ActorSource =
  | "customer_website"
  | "customer_whatsapp"
  | "administrator"
  | "automated_process"
  | "amy"
  | "backend_system"
  | "n8n";

export interface ActivityEntry {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  actor: { source: ActorSource; uid?: string | null; whatsappNumber?: string | null };
  createdAt: string;
}
