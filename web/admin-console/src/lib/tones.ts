export type Tone = "neutral" | "brass" | "success" | "warning" | "urgent" | "dim";

export function auctionStatusTone(status: string): Tone {
  switch (status) {
    case "live":
    case "sold":
      return "success";
    case "extended":
    case "paused":
    case "reserve_not_met":
      return "warning";
    case "cancelled":
      return "urgent";
    case "scheduled":
      return "brass";
    default:
      return "dim";
  }
}

export function paymentStatusTone(status: string): Tone {
  switch (status) {
    case "confirmed":
      return "success";
    case "failed":
    case "expired":
      return "urgent";
    case "under_review":
      return "warning";
    case "proof_submitted":
      return "brass";
    default:
      return "dim";
  }
}

export function collectionStatusTone(status: string): Tone {
  switch (status) {
    case "collected":
      return "success";
    case "overdue":
      return "urgent";
    case "ready":
      return "brass";
    default:
      return "dim";
  }
}

export function campaignStatusTone(status: string): Tone {
  switch (status) {
    case "sent":
      return "success";
    case "sending":
      return "warning";
    case "cancelled":
      return "urgent";
    case "scheduled":
      return "brass";
    default:
      return "dim";
  }
}

export function templateStatusTone(status: string): Tone {
  switch (status) {
    case "approved":
      return "success";
    case "rejected":
      return "urgent";
    case "submitted":
      return "warning";
    default:
      return "dim";
  }
}

export const ACTOR_SOURCE_TONE: Record<string, Tone> = {
  customer_website: "brass",
  customer_whatsapp: "success",
  administrator: "neutral",
  automated_process: "warning",
  amy: "dim",
  backend_system: "dim",
  n8n: "dim"
};
