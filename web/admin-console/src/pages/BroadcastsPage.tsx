import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import type { Auction, Campaign, MessageTemplate } from "../lib/types";
import { formatDateTime, titleCase } from "../lib/format";
import { campaignStatusTone, templateStatusTone } from "../lib/tones";
import { Badge } from "../components/Badge";
import { canManage, useAuth } from "../context/AuthContext";

function renderPreview(template: MessageTemplate | undefined): string {
  if (!template) return "";
  let text = template.bodyText;
  template.variables.forEach((example, index) => {
    text = text.split(`{{${index + 1}}}`).join(example || `{{${index + 1}}}`);
  });
  return text;
}

function TemplatesPanel({
  templates,
  loading,
  error,
  onCreated,
  writeAllowed
}: {
  templates: MessageTemplate[];
  loading: boolean;
  error: string | null;
  onCreated: () => void;
  writeAllowed: boolean;
}) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("auction_alert");
  const [metaTemplateName, setMetaTemplateName] = useState("");
  const [metaStatus, setMetaStatus] = useState<MessageTemplate["metaStatus"]>("draft");
  const [language, setLanguage] = useState("en");
  const [bodyText, setBodyText] = useState("");
  const [variables, setVariables] = useState("");
  const [buttons, setButtons] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !bodyText.trim()) {
      setFormError("Name and message body are required.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await api.post("/admin/templates", {
        name: name.trim(),
        category,
        metaTemplateName: metaTemplateName.trim() || null,
        metaStatus,
        language,
        bodyText,
        variables: variables
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean),
        buttons: buttons
          .split(",")
          .map((b) => b.trim())
          .filter(Boolean)
          .map((text) => ({ type: "QUICK_REPLY", text }))
      });
      setName("");
      setMetaTemplateName("");
      setBodyText("");
      setVariables("");
      setButtons("");
      setShowForm(false);
      onCreated();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Failed to create template.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="card">
      <div className="page-header">
        <h3 className="section-title">Message templates</h3>
        {writeAllowed && (
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => setShowForm((v) => !v)}>
            {showForm ? "Close" : "+ New template"}
          </button>
        )}
      </div>

      {showForm && (
        <form className="inline-panel" onSubmit={(e) => void handleSubmit(e)}>
          {formError && <div className="alert alert-urgent">{formError}</div>}
          <div className="form-grid">
            <div className="field">
              <label htmlFor="tplName">Name</label>
              <input id="tplName" type="text" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="tplCategory">Category</label>
              <input id="tplCategory" type="text" value={category} onChange={(e) => setCategory(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="tplMetaName">Meta template name (optional)</label>
              <input
                id="tplMetaName"
                type="text"
                value={metaTemplateName}
                onChange={(e) => setMetaTemplateName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="tplMetaStatus">Meta status</label>
              <select
                id="tplMetaStatus"
                value={metaStatus}
                onChange={(e) => setMetaStatus(e.target.value as MessageTemplate["metaStatus"])}
              >
                <option value="draft">Draft</option>
                <option value="submitted">Submitted</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="tplLanguage">Language</label>
              <input id="tplLanguage" type="text" value={language} onChange={(e) => setLanguage(e.target.value)} />
            </div>
            <div className="field field-span-2">
              <label htmlFor="tplBody">Message body (use {"{{1}}"}, {"{{2}}"} for variables)</label>
              <textarea id="tplBody" rows={3} value={bodyText} onChange={(e) => setBodyText(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="tplVariables">Example variable values (comma separated)</label>
              <input id="tplVariables" type="text" value={variables} onChange={(e) => setVariables(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="tplButtons">Quick-reply buttons (comma separated labels)</label>
              <input id="tplButtons" type="text" value={buttons} onChange={(e) => setButtons(e.target.value)} />
            </div>
          </div>
          {bodyText && (
            <div className="preview-box">
              <div className="preview-label">Preview</div>
              <div className="preview-bubble">
                {renderPreview({ variables: variables.split(",").map((v) => v.trim()), bodyText } as MessageTemplate)}
              </div>
            </div>
          )}
          <div className="form-actions">
            <button className="btn btn-primary btn-sm" type="submit" disabled={submitting}>
              {submitting ? "Saving…" : "Save template"}
            </button>
          </div>
        </form>
      )}

      {error && <div className="alert alert-urgent">{error}</div>}
      {loading ? (
        <div className="empty-state">Loading templates…</div>
      ) : templates.length === 0 ? (
        <div className="empty-state">No templates yet.</div>
      ) : (
        <div className="scroll-x">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Category</th>
                <th>Language</th>
                <th>Meta status</th>
                <th>Body</th>
              </tr>
            </thead>
            <tbody>
              {templates.map((t) => (
                <tr key={t.id}>
                  <td>{t.name}</td>
                  <td>{t.category}</td>
                  <td className="mono">{t.language}</td>
                  <td>
                    <Badge tone={templateStatusTone(t.metaStatus)}>{t.metaStatus}</Badge>
                  </td>
                  <td className="body-preview-cell">{t.bodyText}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CampaignsPanel({
  campaigns,
  templates,
  auctions,
  loading,
  error,
  onChanged,
  writeAllowed
}: {
  campaigns: Campaign[];
  templates: MessageTemplate[];
  auctions: Auction[];
  loading: boolean;
  error: string | null;
  onChanged: () => void;
  writeAllowed: boolean;
}) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [segmentType, setSegmentType] = useState<"all" | "tag" | "list">("all");
  const [segmentValue, setSegmentValue] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const [selectedAuctionIds, setSelectedAuctionIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const eligibleAuctions = useMemo(
    () => auctions.filter((a) => ["scheduled", "live", "extended"].includes(a.status)),
    [auctions]
  );

  const selectedTemplate = templates.find((t) => t.id === templateId);

  function toggleAuction(id: string) {
    setSelectedAuctionIds((prev) => (prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !templateId) {
      setFormError("Name and template are required.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await api.post("/admin/campaigns", {
        name: name.trim(),
        auctionIds: selectedAuctionIds,
        segment: segmentType === "all" ? { type: "all" } : { type: segmentType, value: segmentValue.trim() },
        templateId,
        scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null
      });
      setName("");
      setTemplateId("");
      setSegmentType("all");
      setSegmentValue("");
      setScheduledAt("");
      setSelectedAuctionIds([]);
      setShowForm(false);
      onChanged();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Failed to create campaign.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSend(campaignId: string) {
    if (!window.confirm("Send this campaign now? This dispatches real WhatsApp messages to every targeted contact.")) {
      return;
    }
    setSendingId(campaignId);
    setSendError(null);
    try {
      await api.post<{ ok: boolean; result: Campaign["stats"] }>(`/admin/campaigns/${campaignId}/send`);
      onChanged();
    } catch (err) {
      setSendError(err instanceof ApiError ? err.message : "Failed to send campaign.");
    } finally {
      setSendingId(null);
    }
  }

  return (
    <div className="card">
      <div className="page-header">
        <h3 className="section-title">Campaigns</h3>
        {writeAllowed && (
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => setShowForm((v) => !v)}>
            {showForm ? "Close" : "+ New campaign"}
          </button>
        )}
      </div>

      {showForm && (
        <form className="inline-panel" onSubmit={(e) => void handleSubmit(e)}>
          {formError && <div className="alert alert-urgent">{formError}</div>}
          <div className="form-grid">
            <div className="field">
              <label htmlFor="campName">Name</label>
              <input id="campName" type="text" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="campTemplate">Template</label>
              <select id="campTemplate" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                <option value="">Select a template…</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="campSegment">Audience</label>
              <select id="campSegment" value={segmentType} onChange={(e) => setSegmentType(e.target.value as typeof segmentType)}>
                <option value="all">All opted-in contacts</option>
                <option value="tag">Tag</option>
                <option value="list">List</option>
              </select>
            </div>
            {segmentType !== "all" && (
              <div className="field">
                <label htmlFor="campSegmentValue">Segment value</label>
                <input
                  id="campSegmentValue"
                  type="text"
                  value={segmentValue}
                  onChange={(e) => setSegmentValue(e.target.value)}
                />
              </div>
            )}
            <div className="field">
              <label htmlFor="campSchedule">Scheduled at (optional)</label>
              <input
                id="campSchedule"
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label>Linked auctions</label>
            <div className="checkbox-list">
              {eligibleAuctions.length === 0 && <div className="dim-text">No live or scheduled auctions.</div>}
              {eligibleAuctions.map((a) => (
                <label key={a.id} className="checkbox-list-item">
                  <input
                    type="checkbox"
                    checked={selectedAuctionIds.includes(a.id)}
                    onChange={() => toggleAuction(a.id)}
                  />
                  {a.auctionNumber} — {a.title}
                </label>
              ))}
            </div>
          </div>

          {selectedTemplate && (
            <div className="preview-box">
              <div className="preview-label">Message preview</div>
              <div className="preview-bubble">{renderPreview(selectedTemplate)}</div>
            </div>
          )}

          <div className="form-actions">
            <button className="btn btn-primary btn-sm" type="submit" disabled={submitting}>
              {submitting ? "Saving…" : "Save campaign"}
            </button>
          </div>
        </form>
      )}

      {sendError && <div className="alert alert-urgent">{sendError}</div>}
      {error && <div className="alert alert-urgent">{error}</div>}
      {loading ? (
        <div className="empty-state">Loading campaigns…</div>
      ) : campaigns.length === 0 ? (
        <div className="empty-state">No campaigns yet.</div>
      ) : (
        <div className="scroll-x">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Status</th>
                <th>Created</th>
                <th>Stats (sent/delivered/read/failed/bids)</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {campaigns.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td>
                    <Badge tone={campaignStatusTone(c.status)}>{c.status}</Badge>
                  </td>
                  <td className="mono">{formatDateTime(c.createdAt)}</td>
                  <td className="mono">
                    {c.stats.sent}/{c.stats.delivered}/{c.stats.read}/{c.stats.failed}/{c.stats.bidsGenerated}
                  </td>
                  <td>
                    {writeAllowed && c.status === "draft" && (
                      <button
                        className="btn btn-primary btn-sm"
                        disabled={sendingId === c.id}
                        onClick={() => void handleSend(c.id)}
                      >
                        {sendingId === c.id ? "Sending…" : "Send now"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function BroadcastsPage() {
  const { staff } = useAuth();
  const writeAllowed = canManage(staff?.role);

  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [auctions, setAuctions] = useState<Auction[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(true);
  const [campaignsLoading, setCampaignsLoading] = useState(true);
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [campaignsError, setCampaignsError] = useState<string | null>(null);

  function loadTemplates() {
    setTemplatesLoading(true);
    api
      .get<{ ok: boolean; templates: MessageTemplate[] }>("/admin/templates")
      .then((res) => setTemplates(res.templates))
      .catch((err: unknown) => setTemplatesError(err instanceof ApiError ? err.message : "Failed to load templates."))
      .finally(() => setTemplatesLoading(false));
  }

  function loadCampaigns() {
    setCampaignsLoading(true);
    api
      .get<{ ok: boolean; campaigns: Campaign[] }>("/admin/campaigns")
      .then((res) => setCampaigns(res.campaigns))
      .catch((err: unknown) => setCampaignsError(err instanceof ApiError ? err.message : "Failed to load campaigns."))
      .finally(() => setCampaignsLoading(false));
  }

  useEffect(() => {
    loadTemplates();
    loadCampaigns();
    api
      .get<{ ok: boolean; auctions: Auction[] }>("/admin/auctions")
      .then((res) => setAuctions(res.auctions))
      .catch(() => {
        // auction linking is optional context for the campaign form; ignore failures
      });
  }, []);

  return (
    <div>
      <div className="page-header">
        <h1>Broadcasts</h1>
      </div>
      <div className="stacked-cards">
        <TemplatesPanel
          templates={templates}
          loading={templatesLoading}
          error={templatesError}
          onCreated={loadTemplates}
          writeAllowed={writeAllowed}
        />
        <CampaignsPanel
          campaigns={campaigns}
          templates={templates}
          auctions={auctions}
          loading={campaignsLoading}
          error={campaignsError}
          onChanged={loadCampaigns}
          writeAllowed={writeAllowed}
        />
      </div>
    </div>
  );
}
