import { notFound, redirect } from "next/navigation";
import {
  ArrowLeft,
  Paperclip,
  Link2,
  ShieldAlert,
  BrainCircuit,
  Trash2,
  ScanSearch,
} from "lucide-react";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import {
  CHECK_VERSION,
  normalizeStoredLinks,
  type AnalysisEmail,
} from "@/lib/analysis/types";
import { runDeterministicChecks } from "@/lib/analysis/deterministic";
import { isInconclusiveHeaderCheck } from "@/lib/analysis/inconclusive";
import { systemLabels } from "@/lib/analysis/sender-trust";
import type { TrustSignal } from "@/lib/analysis/types";
import Link from "next/link";
import { analysisProviderConfigured } from "@/lib/analysis/provider-config";

export const dynamic = "force-dynamic";

const deepCheckNotices: Record<string, { text: string; error?: boolean }> = {
  "deep-check-complete": {
    text: "Deep check complete. The full message was read once, analyzed, and discarded. Its body was not stored.",
  },
  "deep-check-denied": {
    text: "You did not allow one-time read access, so the message was not read.",
    error: true,
  },
  "deep-check-agreement-required": {
    text: "Tick the agreement box before running a deep check.",
    error: true,
  },
  "deep-check-not-available": {
    text: "Deep check is only available for emails imported from a connected Gmail account.",
    error: true,
  },
  "deep-check-scope-conflict": {
    text: "Google returned a token that also included header-only access, which cannot read full messages. Nothing was read. Try the deep check again.",
    error: true,
  },
  "gmail-scope-not-granted": {
    text: "Read access was not granted for the deep check. Nothing was read.",
    error: true,
  },
  "mailbox-mismatch": {
    text: "The Google account you approved does not match this mailbox. Nothing was read.",
    error: true,
  },
  "gmail-not-connected": {
    text: "Reconnect Gmail before running a deep check.",
    error: true,
  },
  "analysis-consent-required": {
    text: "Enable AI analysis consent on the workspace before running a deep check.",
    error: true,
  },
  "ai-not-configured": {
    text: "AI analysis is not configured, so a deep check cannot run.",
    error: true,
  },
  "daily-analysis-limit-reached": {
    text: "Your daily analysis limit has been reached. Nothing was read.",
    error: true,
  },
  "analysis-already-running": {
    text: "This message is already being analyzed. Try the deep check again shortly.",
    error: true,
  },
  "deep-check-failed": {
    text: "The deep check did not finish. The message body was not stored. You can try again.",
    error: true,
  },
};

function scopeLabel(scope: string) {
  if (scope === "HEADERS_ONLY") return "Headers only";
  if (scope === "DEEP_CHECK") return "Deep check (full message, read once)";
  return "Full message";
}

/**
 * Opens the email in Gmail. authuser picks the right account when several
 * are signed in; the fragment opens the conversation by its API thread ID.
 */
function gmailMessageUrl(mailbox: string | undefined, threadId: string) {
  const account = mailbox ? `?authuser=${encodeURIComponent(mailbox)}` : "";
  return `https://mail.google.com/mail/${account}#all/${encodeURIComponent(threadId)}`;
}

function stringList(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

export default async function RealEmailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const session = await auth();
  if (!session?.user.id) redirect("/");
  const { id } = await params;
  const [email, user] = await Promise.all([
    prisma.storedEmail.findFirst({
      where: { id, userId: session.user.id, expiresAt: { gt: new Date() } },
      include: {
        attachments: true,
        gmailConnection: { select: { mailboxEmail: true } },
        reports: {
          orderBy: { version: "desc" },
          include: {
            evidence: true,
            findings: true,
            corrections: { orderBy: { createdAt: "desc" } },
          },
        },
      },
    }),
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { analysisEnabled: true },
    }),
  ]);
  if (!email) notFound();
  const recipients = email.recipients as {
    to?: string[];
    cc?: string[];
    bcc?: string[];
  };
  const links = normalizeStoredLinks(email.extractedLinks);
  const headers = email.selectedHeaders as Record<string, string | null>;
  const headersOnly = email.contentScope === "HEADERS_ONLY";
  const normalized: AnalysisEmail = {
    contentScope: headersOnly ? "HEADERS_ONLY" : "FULL",
    source: email.source,
    gmailLabels: systemLabels(email.gmailLabels),
    sender: email.sender,
    replyTo: email.replyTo,
    subject: email.subject,
    body: email.plainTextBody,
    links,
    attachments: email.attachments.map((item) => ({
      fileName: item.fileName,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
    })),
    headers,
  };
  const deterministic = runDeterministicChecks(normalized);
  const report = email.reports[0];
  const displayedFindings = report?.findings || deterministic.findings;
  const inconclusive = report
    ? isInconclusiveHeaderCheck(report, report.findings)
    : false;
  const displayedTrust: TrustSignal[] = report
    ? Array.isArray(report.trustSignals)
      ? (report.trustSignals as TrustSignal[])
      : []
    : deterministic.trustSignals;
  const correction = report?.corrections.find((item) => !item.revertedAt);
  const notice = (await searchParams).notice;
  const statusLabel = email.processingStatus.replaceAll("_", " ").toLowerCase();
  const aiConfigured = analysisProviderConfigured();
  const deepNotice = notice ? deepCheckNotices[notice] : undefined;
  const canDeepCheck =
    email.source === "GMAIL" && Boolean(email.gmailMessageId);
  const deepCheckBlocked = !user?.analysisEnabled || !aiConfigured;
  const gmailUrl = canDeepCheck
    ? gmailMessageUrl(
        email.gmailConnection?.mailboxEmail,
        email.gmailThreadId || email.gmailMessageId!,
      )
    : null;
  return (
    <main className="email-detail-shell">
      <Link className="back-link" href="/#emails">
        <ArrowLeft size={16} />
        All emails
      </Link>
      <div className="page-heading report-heading">
        <div>
          <p className="eyebrow">
            {email.source === "EML_UPLOAD" ? "EML UPLOAD" : "REAL GMAIL IMPORT"}{" "}
            · PHASE 3
          </p>
          <h1>{email.subject || "(No subject)"}</h1>
          <p>
            {email.receivedAt?.toLocaleString("en-GB", { timeZone: "UTC" }) ||
              "Received time unavailable"}{" "}
            UTC
          </p>
        </div>
        {report && inconclusive ? (
          <span className="badge inconclusive">
            Inconclusive · {report.finalScore} / 100
          </span>
        ) : report ? (
          <span className={`badge ${report.severity.toLowerCase()}`}>
            {report.finalScore} / 100 · {report.severity}
          </span>
        ) : (
          <span className="badge unknown">{statusLabel}</span>
        )}
      </div>
      {notice === "analysis-complete" && (
        <div className="notice" role="status">
          Analysis completed and version {report?.version} was stored.
        </div>
      )}
      {deepNotice && (
        <div
          className={`notice${deepNotice.error ? " error" : ""}`}
          role={deepNotice.error ? "alert" : "status"}
        >
          {deepNotice.text}
        </div>
      )}
      {notice === "correction-saved" && (
        <div className="notice" role="status">
          Marked as not a threat. The original report remains unchanged.
        </div>
      )}
      {notice === "correction-undone" && (
        <div className="notice" role="status">
          The user correction was undone.
        </div>
      )}
      {email.contentTruncated && (
        <div className="notice error">
          This message was only partially stored. {email.parseNote}
        </div>
      )}

      <div className="action-row report-actions">
        {!report && email.processingStatus === "FAILED" ? (
          <form action={`/api/analysis/${email.id}`} method="post">
            <button
              className="button primary"
              type="submit"
              disabled={!user?.analysisEnabled || !aiConfigured}
            >
              <BrainCircuit size={16} />
              Retry analysis now
            </button>
          </form>
        ) : report ? (
          <form action={`/api/analysis/${email.id}`} method="post">
            <input type="hidden" name="mode" value="reanalyze" />
            <button
              className="button"
              type="submit"
              disabled={!user?.analysisEnabled || !aiConfigured}
            >
              Reanalyze with current version
            </button>
          </form>
        ) : (
          <span className="badge unknown">
            {email.processingStatus === "QUEUED" ||
            email.processingStatus === "ANALYZING"
              ? "Automatic analysis in progress"
              : user?.analysisEnabled && aiConfigured
                ? "Automatic analysis pending"
                : "Automatic analysis disabled"}
          </span>
        )}
        {report && (
          <>
            <form action={`/api/reports/${report.id}/correction`} method="post">
              <button className="button" type="submit">
                {correction
                  ? "Undo not-a-threat correction"
                  : "Mark as not a threat"}
              </button>
            </form>
            <form action={`/api/reports/${report.id}/delete`} method="post">
              <button className="button danger" type="submit">
                <Trash2 size={15} />
                Delete stored report
              </button>
            </form>
          </>
        )}
        {email.source === "EML_UPLOAD" && (
          <form action={`/api/eml/${email.id}/delete`} method="post">
            <button className="button danger" type="submit">
              <Trash2 size={15} />
              Delete uploaded email
            </button>
          </form>
        )}
      </div>
      {canDeepCheck && (
        <section className="panel report-section" id="deep-check">
          <h2>
            <ScanSearch size={18} /> Deep check
          </h2>
          <p>
            MailShield monitors your Gmail using <strong>headers only</strong>:
            sender, reply-to, subject, and authentication results. It has not
            read this message&apos;s body, links, or attachments.
          </p>
          <p>
            To check the full message, open it in Gmail and use the MailShield
            add-on in the side panel. Turn on <strong>deep check</strong> there
            and Google asks you to allow read access. Google itself limits that
            access to the email you have open (and its conversation); MailShield
            reads only the open email, analyzes it, and discards the body. Turn
            deep check off and MailShield returns the access to Google. By
            default it turns off after every check.
          </p>
          {gmailUrl && (
            <a
              className="button primary"
              href={gmailUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ScanSearch size={16} />
              Open in Gmail to deep check
            </a>
          )}
          <p className="section-caption">
            When the check finishes in Gmail,{" "}
            <a href={`/emails/${email.id}#deep-check`}>reload this page</a> to
            see the new report. No add-on? Download the message from Gmail as an
            .eml file and upload it on the{" "}
            <Link href="/#upload">workspace</Link> instead.
          </p>
          {deepCheckBlocked && (
            <p className="section-caption">
              Deep check needs AI analysis consent and a configured AI provider.
            </p>
          )}
        </section>
      )}
      {!aiConfigured && (
        <div className="notice error">
          AI analysis is not configured. The deterministic findings below are
          available without an API call.
        </div>
      )}
      {!user?.analysisEnabled && (
        <div className="notice error">
          Enable explicit AI analysis consent on the workspace before analyzing
          this message.
        </div>
      )}
      {correction && (
        <div className="notice">
          User correction: marked as not a threat. This annotation does not
          overwrite the original report and did not retrain the model.
        </div>
      )}

      {report && (
        <>
          <section className="panel report-section report-overview">
            <div className="report-topline">
              <div>
                <p className="eyebrow">STORED ANALYSIS REPORT</p>
                <h2>{report.classification.replaceAll("_", " ")}</h2>
              </div>
              <span
                className={`badge ${inconclusive ? "inconclusive" : report.severity.toLowerCase()}`}
              >
                {inconclusive ? "INCONCLUSIVE" : report.severity}
              </span>
            </div>
            {inconclusive && (
              <p className="inconclusive-note" role="note">
                The score is low, but MailShield found a warning sign in the
                headers and has not read the body, links, or attachments. Do not
                treat this message as safe yet
                {canDeepCheck ? ": run a deep check above." : "."}
              </p>
            )}
            <p>{report.overview}</p>
            <dl className="metadata">
              <dt>Confidence</dt>
              <dd>{report.confidence}</dd>
              <dt>AI assessment</dt>
              <dd>{report.aiScore} / 100</dd>
              <dt>Rule contribution (risk − trust)</dt>
              <dd>
                {report.deterministicContribution > 0 ? "+" : ""}
                {report.deterministicContribution} points
              </dd>
              <dt>Final displayed score</dt>
              <dd>{report.finalScore} / 100</dd>
              <dt>Status</dt>
              <dd>
                {report.humanReviewRecommended
                  ? "Human review recommended"
                  : "Completed"}
              </dd>
              <dt>Content analyzed</dt>
              <dd>
                {scopeLabel(report.analysisScope)}
                {report.deepCheckConsentAt &&
                  ` · consent given ${report.deepCheckConsentAt.toLocaleString(
                    "en-GB",
                    { timeZone: "UTC" },
                  )} UTC`}
              </dd>
              <dt>Report history</dt>
              <dd>
                Version {report.version} of {email.reports.length}
              </dd>
            </dl>
            <p className="section-caption">
              The score is an estimated risk indicator, not a verified
              probability or guarantee of safety.
            </p>
          </section>
          <div className="report-grid">
            <div>
              <section className="panel report-section">
                <h2>Observed evidence</h2>
                {report.evidence.length ? (
                  report.evidence.map((item) => (
                    <div className="evidence-card" key={item.id}>
                      <strong>
                        {item.source.replaceAll("_", " ")} · {item.label}
                      </strong>
                      <code className="url-text">{item.exactValue}</code>
                    </div>
                  ))
                ) : (
                  <p>No evidence items were returned.</p>
                )}
              </section>
              <section className="panel report-section">
                <h2>AI interpretations</h2>
                {stringList(report.interpretations).map((item) => (
                  <p key={item}>• {item}</p>
                ))}
                <h3>Possible attack method</h3>
                <p>{report.attackMethod}</p>
              </section>
              <section className="panel report-section">
                <h2>Suspicious locations</h2>
                {stringList(report.suspiciousLocations).length ? (
                  stringList(report.suspiciousLocations).map((item) => (
                    <p key={item}>• {item}</p>
                  ))
                ) : (
                  <p>No specific suspicious location was identified.</p>
                )}
              </section>
            </div>
            <div>
              <section className="panel report-section">
                <h2>Recommended actions</h2>
                {stringList(report.recommendedActions).map((item) => (
                  <p key={item}>• {item}</p>
                ))}
              </section>
              <section className="panel report-section limitations">
                <h2>Limitations</h2>
                {stringList(report.limitations).map((item) => (
                  <p key={item}>• {item}</p>
                ))}
              </section>
              <section className="panel report-section">
                <h2>Technical details</h2>
                <dl className="metadata">
                  <dt>Model</dt>
                  <dd>{report.modelIdentifier}</dd>
                  <dt>Prompt</dt>
                  <dd>{report.promptVersion}</dd>
                  <dt>Checks</dt>
                  <dd>{report.checkVersion}</dd>
                  <dt>Scoring</dt>
                  <dd>{report.scoringVersion}</dd>
                  <dt>Analyzed</dt>
                  <dd>
                    {report.analyzedAt.toLocaleString("en-GB", {
                      timeZone: "UTC",
                    })}{" "}
                    UTC
                  </dd>
                  <dt>Token usage</dt>
                  <dd>
                    {report.inputTokens ?? "Unknown"} input ·{" "}
                    {report.outputTokens ?? "Unknown"} output
                  </dd>
                </dl>
              </section>
            </div>
          </div>
        </>
      )}

      <div className="report-grid">
        <div>
          <section className="panel report-section">
            <h2>Message details</h2>
            <dl className="metadata">
              <dt>From</dt>
              <dd>{email.sender || "Unknown"}</dd>
              <dt>Reply-to</dt>
              <dd>{email.replyTo || "Not provided"}</dd>
              <dt>To</dt>
              <dd>{recipients.to?.join(", ") || "Not provided"}</dd>
              <dt>Cc</dt>
              <dd>{recipients.cc?.join(", ") || "None"}</dd>
              <dt>Subject</dt>
              <dd>{email.subject || "(No subject)"}</dd>
            </dl>
            {headersOnly ? (
              <p className="section-caption">
                <ShieldAlert size={14} /> Header-only mode: MailShield never
                fetched this message&apos;s body. A deep check reads it once
                with your approval and does not store it.
              </p>
            ) : (
              <>
                <div className="safe-label">
                  <ShieldAlert size={14} />
                  Server-converted plain text · remote content never loaded
                </div>
                <pre className="email-body">{email.plainTextBody}</pre>
              </>
            )}
          </section>
        </div>
        <div>
          <section className="panel report-section">
            <h2>Deterministic security findings</h2>
            <p className="section-caption">
              Explainable local checks, version{" "}
              {report?.checkVersion || CHECK_VERSION}. These do not require the
              AI provider.
            </p>
            {displayedFindings.length ? (
              displayedFindings.map((item, index) => (
                <div className="evidence-card" key={`${item.checkId}-${index}`}>
                  <span className={`badge ${item.severity.toLowerCase()}`}>
                    {item.severity}
                  </span>
                  <strong>{item.checkId}</strong>
                  <p>{item.explanation}</p>
                  <code className="url-text">{item.supportingValue}</code>
                  <small>Source: {item.sourceField}</small>
                </div>
              ))
            ) : (
              <p>
                No deterministic indicator fired. This is not a guarantee that
                the message is safe.
              </p>
            )}
          </section>
          <section className="panel report-section">
            <h2>Verified trust signals</h2>
            <p className="section-caption">
              Facts MailShield verified itself. They lower the risk score; they
              never come from the AI.
            </p>
            {displayedTrust.length ? (
              displayedTrust.map((item) => (
                <div className="evidence-card" key={item.signalId}>
                  <span className="badge low">−{item.points}</span>
                  <strong>{item.signalId}</strong>
                  <p>{item.explanation}</p>
                  <code className="url-text">{item.supportingValue}</code>
                </div>
              ))
            ) : (
              <p>
                No trust signal applied. Unknown or unauthenticated senders get
                no credit, but this alone does not raise the risk.
              </p>
            )}
          </section>
          <section className="panel report-section">
            <h2>
              <Link2 size={18} /> Extracted URLs and hosts
            </h2>
            <p className="section-caption">
              Non-clickable text. MailShield did not visit these destinations.
            </p>
            {headersOnly ? (
              <p>
                Not read in header-only mode. A deep check reports any
                suspicious links in its findings.
              </p>
            ) : links.length ? (
              links.map((link, index) => (
                <div className="evidence-card" key={`${link.url}-${index}`}>
                  <code className="url-text">{link.url}</code>
                  {link.visibleText && (
                    <small>Visible text: {link.visibleText}</small>
                  )}
                </div>
              ))
            ) : (
              <p>No URLs extracted.</p>
            )}
            <h3>Hostnames</h3>
            {deterministic.urlHostnames.length ? (
              deterministic.urlHostnames.map((host) => (
                <code className="url-text" key={host}>
                  {host}
                </code>
              ))
            ) : (
              <p>None.</p>
            )}
            <h2 className="section-gap">
              <Paperclip size={18} /> Attachment metadata
            </h2>
            {headersOnly ? (
              <p>Not read in header-only mode.</p>
            ) : email.attachments.length ? (
              email.attachments.map((item) => (
                <div className="attachment" key={item.id}>
                  <Paperclip size={18} />
                  <div>
                    <strong>{item.fileName}</strong>
                    <small>
                      {item.mimeType} · {item.sizeBytes.toLocaleString()} bytes
                    </small>
                  </div>
                </div>
              ))
            ) : (
              <p>No attachments.</p>
            )}
            <p className="section-caption">
              Attachment contents were not stored, opened, executed, or
              malware-scanned.
            </p>
          </section>
          <section className="panel report-section">
            <h2>Authentication-result evidence</h2>
            <dl className="metadata">
              <dt>SPF</dt>
              <dd>{deterministic.authentication.spf}</dd>
              <dt>DKIM</dt>
              <dd>{deterministic.authentication.dkim}</dd>
              <dt>DMARC</dt>
              <dd>{deterministic.authentication.dmarc}</dd>
              <dt>Message-ID</dt>
              <dd>{headers.messageId || "Unknown"}</dd>
              <dt>Return-Path</dt>
              <dd>{headers.returnPath || "Unknown"}</dd>
            </dl>
            <p className="section-caption">
              {deterministic.authentication.trustLimitation}
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
