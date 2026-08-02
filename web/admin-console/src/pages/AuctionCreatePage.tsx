import { useState } from "react";
import type { FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import type { Auction, AuctionImage, Branch } from "../lib/types";

interface AntiSnipingDraft {
  enabled: boolean;
  triggerWindowSeconds: number;
  extensionSeconds: number;
  maxCumulativeExtensionSeconds: number | "";
  notifyOnExtension: boolean;
}

interface VerificationDraft {
  requiredTier: "none" | "basic" | "enhanced";
  depositRequired: boolean;
  depositType: "none" | "fixed" | "percentage";
  depositAmount: number | "";
  depositPercentage: number | "";
}

function toIsoOrNull(localDatetime: string): string | null {
  if (!localDatetime) return null;
  const date = new Date(localDatetime);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function AuctionCreatePage() {
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [conditionSummary, setConditionSummary] = useState("");
  const [category, setCategory] = useState("general");
  const [branch, setBranch] = useState<Branch>("Gaborone Main");
  const [videoUrl, setVideoUrl] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [startingPrice, setStartingPrice] = useState(0);
  const [minIncrement, setMinIncrement] = useState(50);
  const [reserveEnabled, setReserveEnabled] = useState(false);
  const [reservePrice, setReservePrice] = useState<number | "">("");
  const [openAt, setOpenAt] = useState("");
  const [closeAt, setCloseAt] = useState("");
  const [demo, setDemo] = useState(false);

  const [antiSniping, setAntiSniping] = useState<AntiSnipingDraft>({
    enabled: true,
    triggerWindowSeconds: 120,
    extensionSeconds: 120,
    maxCumulativeExtensionSeconds: 1800,
    notifyOnExtension: true
  });

  const [verification, setVerification] = useState<VerificationDraft>({
    requiredTier: "none",
    depositRequired: false,
    depositType: "none",
    depositAmount: "",
    depositPercentage: ""
  });

  function addImage() {
    setImages((prev) => [...prev, ""]);
  }
  function updateImage(index: number, value: string) {
    setImages((prev) => prev.map((img, i) => (i === index ? value : img)));
  }
  function removeImage(index: number) {
    setImages((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    if (!title.trim()) return setError("Title is required.");
    if (!closeAt) return setError("Close date/time is required.");

    const closeIso = toIsoOrNull(closeAt);
    if (!closeIso) return setError("Close date/time is invalid.");
    const openIso = toIsoOrNull(openAt);

    const imagePayload: AuctionImage[] = images
      .map((url, order) => ({ url: url.trim(), storagePath: "", order }))
      .filter((img) => img.url.length > 0);

    setSubmitting(true);
    try {
      const res = await api.post<{ ok: boolean; auction: Auction }>("/admin/auctions", {
        title: title.trim(),
        description,
        conditionSummary,
        category,
        branch,
        images: imagePayload,
        videoUrl: videoUrl.trim() || null,
        startingPrice,
        reserveEnabled,
        reservePrice: reserveEnabled ? Number(reservePrice) || 0 : null,
        minIncrement,
        openAt: openIso,
        closeAt: closeIso,
        antiSniping: {
          enabled: antiSniping.enabled,
          triggerWindowSeconds: Number(antiSniping.triggerWindowSeconds),
          extensionSeconds: Number(antiSniping.extensionSeconds),
          maxCumulativeExtensionSeconds:
            antiSniping.maxCumulativeExtensionSeconds === "" ? null : Number(antiSniping.maxCumulativeExtensionSeconds),
          notifyOnExtension: antiSniping.notifyOnExtension
        },
        verification: {
          requiredTier: verification.requiredTier,
          depositRequired: verification.depositRequired,
          depositType: verification.depositRequired ? verification.depositType : "none",
          depositAmount:
            verification.depositRequired && verification.depositType === "fixed"
              ? Number(verification.depositAmount) || 0
              : null,
          depositPercentage:
            verification.depositRequired && verification.depositType === "percentage"
              ? Number(verification.depositPercentage) || 0
              : null
        },
        demo
      });
      navigate(`/auctions/${res.auction.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create auction.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="page-header">
        <h1>New auction</h1>
      </div>

      <form className="card" onSubmit={(e) => void handleSubmit(e)}>
        {error && <div className="alert alert-urgent">{error}</div>}

        <h3 className="section-title">Lot details</h3>
        <div className="form-grid">
          <div className="field field-span-2">
            <label htmlFor="title">Title</label>
            <input id="title" type="text" value={title} onChange={(e) => setTitle(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="category">Category</label>
            <input id="category" type="text" value={category} onChange={(e) => setCategory(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="branch">Branch</label>
            <select id="branch" value={branch} onChange={(e) => setBranch(e.target.value as Branch)}>
              <option value="Gaborone Main">Gaborone Main</option>
              <option value="Tlokweng">Tlokweng</option>
            </select>
          </div>
          <div className="field field-span-2">
            <label htmlFor="description">Description</label>
            <textarea id="description" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="field field-span-2">
            <label htmlFor="conditionSummary">Condition summary</label>
            <textarea
              id="conditionSummary"
              rows={2}
              value={conditionSummary}
              onChange={(e) => setConditionSummary(e.target.value)}
            />
          </div>
          <div className="field field-span-2">
            <label htmlFor="videoUrl">Video URL (optional)</label>
            <input id="videoUrl" type="text" value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} />
          </div>
        </div>

        <h3 className="section-title">Images</h3>
        <div className="image-list">
          {images.map((url, index) => (
            <div className="image-row" key={index}>
              <input
                type="text"
                placeholder="https://…"
                value={url}
                onChange={(e) => updateImage(index, e.target.value)}
              />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeImage(index)}>
                Remove
              </button>
            </div>
          ))}
          <button type="button" className="btn btn-ghost btn-sm" onClick={addImage}>
            + Add image URL
          </button>
        </div>

        <h3 className="section-title">Pricing & schedule</h3>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="startingPrice">Starting price (P)</label>
            <input
              id="startingPrice"
              type="number"
              min={0}
              value={startingPrice}
              onChange={(e) => setStartingPrice(Number(e.target.value))}
            />
          </div>
          <div className="field">
            <label htmlFor="minIncrement">Minimum increment (P)</label>
            <input
              id="minIncrement"
              type="number"
              min={1}
              value={minIncrement}
              onChange={(e) => setMinIncrement(Number(e.target.value))}
            />
          </div>
          <div className="field">
            <label htmlFor="openAt">Opens at (blank = immediately)</label>
            <input id="openAt" type="datetime-local" value={openAt} onChange={(e) => setOpenAt(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="closeAt">Closes at</label>
            <input id="closeAt" type="datetime-local" value={closeAt} onChange={(e) => setCloseAt(e.target.value)} required />
          </div>
          <div className="field checkbox-field">
            <label>
              <input
                type="checkbox"
                checked={reserveEnabled}
                onChange={(e) => setReserveEnabled(e.target.checked)}
              />
              Reserve price enabled
            </label>
          </div>
          {reserveEnabled && (
            <div className="field">
              <label htmlFor="reservePrice">Reserve price (P)</label>
              <input
                id="reservePrice"
                type="number"
                min={0}
                value={reservePrice}
                onChange={(e) => setReservePrice(e.target.value === "" ? "" : Number(e.target.value))}
              />
            </div>
          )}
          <div className="field checkbox-field">
            <label>
              <input type="checkbox" checked={demo} onChange={(e) => setDemo(e.target.checked)} />
              Demo lot (never mixed with live data)
            </label>
          </div>
        </div>

        <h3 className="section-title">Anti-sniping</h3>
        <div className="form-grid">
          <div className="field checkbox-field">
            <label>
              <input
                type="checkbox"
                checked={antiSniping.enabled}
                onChange={(e) => setAntiSniping((prev) => ({ ...prev, enabled: e.target.checked }))}
              />
              Enabled
            </label>
          </div>
          <div className="field checkbox-field">
            <label>
              <input
                type="checkbox"
                checked={antiSniping.notifyOnExtension}
                onChange={(e) => setAntiSniping((prev) => ({ ...prev, notifyOnExtension: e.target.checked }))}
              />
              Notify bidders on extension
            </label>
          </div>
          <div className="field">
            <label htmlFor="triggerWindow">Trigger window (seconds before close)</label>
            <input
              id="triggerWindow"
              type="number"
              min={0}
              value={antiSniping.triggerWindowSeconds}
              onChange={(e) => setAntiSniping((prev) => ({ ...prev, triggerWindowSeconds: Number(e.target.value) }))}
            />
          </div>
          <div className="field">
            <label htmlFor="extensionSeconds">Extension length (seconds)</label>
            <input
              id="extensionSeconds"
              type="number"
              min={0}
              value={antiSniping.extensionSeconds}
              onChange={(e) => setAntiSniping((prev) => ({ ...prev, extensionSeconds: Number(e.target.value) }))}
            />
          </div>
          <div className="field">
            <label htmlFor="maxCumulative">Max cumulative extension (seconds, blank = unlimited)</label>
            <input
              id="maxCumulative"
              type="number"
              min={0}
              value={antiSniping.maxCumulativeExtensionSeconds}
              onChange={(e) =>
                setAntiSniping((prev) => ({
                  ...prev,
                  maxCumulativeExtensionSeconds: e.target.value === "" ? "" : Number(e.target.value)
                }))
              }
            />
          </div>
        </div>

        <h3 className="section-title">Verification & deposit</h3>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="requiredTier">Required verification tier</label>
            <select
              id="requiredTier"
              value={verification.requiredTier}
              onChange={(e) =>
                setVerification((prev) => ({ ...prev, requiredTier: e.target.value as VerificationDraft["requiredTier"] }))
              }
            >
              <option value="none">None</option>
              <option value="basic">Basic</option>
              <option value="enhanced">Enhanced</option>
            </select>
          </div>
          <div className="field checkbox-field">
            <label>
              <input
                type="checkbox"
                checked={verification.depositRequired}
                onChange={(e) => setVerification((prev) => ({ ...prev, depositRequired: e.target.checked }))}
              />
              Deposit required
            </label>
          </div>
          {verification.depositRequired && (
            <>
              <div className="field">
                <label htmlFor="depositType">Deposit type</label>
                <select
                  id="depositType"
                  value={verification.depositType}
                  onChange={(e) =>
                    setVerification((prev) => ({ ...prev, depositType: e.target.value as VerificationDraft["depositType"] }))
                  }
                >
                  <option value="fixed">Fixed amount</option>
                  <option value="percentage">Percentage of bid</option>
                </select>
              </div>
              {verification.depositType === "fixed" ? (
                <div className="field">
                  <label htmlFor="depositAmount">Deposit amount (P)</label>
                  <input
                    id="depositAmount"
                    type="number"
                    min={0}
                    value={verification.depositAmount}
                    onChange={(e) =>
                      setVerification((prev) => ({
                        ...prev,
                        depositAmount: e.target.value === "" ? "" : Number(e.target.value)
                      }))
                    }
                  />
                </div>
              ) : (
                <div className="field">
                  <label htmlFor="depositPercentage">Deposit percentage</label>
                  <input
                    id="depositPercentage"
                    type="number"
                    min={0}
                    max={100}
                    value={verification.depositPercentage}
                    onChange={(e) =>
                      setVerification((prev) => ({
                        ...prev,
                        depositPercentage: e.target.value === "" ? "" : Number(e.target.value)
                      }))
                    }
                  />
                </div>
              )}
            </>
          )}
        </div>

        <div className="form-actions">
          <button className="btn btn-primary" type="submit" disabled={submitting}>
            {submitting ? "Creating…" : "Create draft"}
          </button>
        </div>
      </form>
    </div>
  );
}
