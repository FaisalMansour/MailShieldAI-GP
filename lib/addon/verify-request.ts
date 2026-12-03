import { OAuth2Client, type TokenPayload } from "google-auth-library";

/**
 * Rule 8: every add-on request carries a Google-signed ID token. Google's HTTP
 * add-on docs sample verifies the Authorization bearer token with the endpoint
 * URL as audience and checks that it belongs to the add-on's service account
 * (Marketplace SDK > HTTP deployments > Service Account Email).
 */
type Ticket = { getPayload(): TokenPayload | undefined };
export type VerifyIdToken = (options: {
  idToken: string;
  audience: string;
}) => Promise<Ticket>;

const GOOGLE_ISSUERS = ["accounts.google.com", "https://accounts.google.com"];
const client = new OAuth2Client();
const defaultVerify: VerifyIdToken = (options) => client.verifyIdToken(options);

function checkedPayload(
  ticket: Ticket,
  audience: string,
  now: number,
): TokenPayload {
  const payload = ticket.getPayload();
  if (!payload) throw new Error("ADDON_UNAUTHORIZED");
  // google-auth-library already checks these; keep them explicit so a
  // misbehaving verifier can never let a request through.
  if (!GOOGLE_ISSUERS.includes(payload.iss))
    throw new Error("ADDON_UNAUTHORIZED");
  if (payload.aud !== audience) throw new Error("ADDON_UNAUTHORIZED");
  if (!payload.exp || payload.exp * 1000 <= now)
    throw new Error("ADDON_UNAUTHORIZED");
  if (payload.email_verified !== true || !payload.email)
    throw new Error("ADDON_UNAUTHORIZED");
  return payload;
}

/** Verifies the system ID token Google sends in the Authorization header. */
export async function verifyAddonRequest(
  authorization: string | null,
  expected: { audience: string; serviceAccount: string },
  verify: VerifyIdToken = defaultVerify,
  now = Date.now(),
) {
  const match = /^Bearer ([A-Za-z0-9._-]+)$/.exec(authorization || "");
  if (!match || !expected.audience || !expected.serviceAccount)
    throw new Error("ADDON_UNAUTHORIZED");
  try {
    const ticket = await verify({
      idToken: match[1],
      audience: expected.audience,
    });
    const payload = checkedPayload(ticket, expected.audience, now);
    if (payload.email!.toLowerCase() !== expected.serviceAccount.toLowerCase())
      throw new Error("ADDON_UNAUTHORIZED");
  } catch {
    throw new Error("ADDON_UNAUTHORIZED");
  }
}

/**
 * Verifies the event's userIdToken and returns the user's verified email.
 * Its audience is the add-on's OAuth client ID (gcloud workspace-add-ons
 * get-authorization). Returns null when the event carries no user token.
 */
export async function verifyAddonUser(
  userIdToken: string | null,
  expected: { clientId: string },
  verify: VerifyIdToken = defaultVerify,
  now = Date.now(),
) {
  if (!userIdToken) return null;
  if (!expected.clientId) throw new Error("ADDON_UNAUTHORIZED");
  try {
    const ticket = await verify({
      idToken: userIdToken,
      audience: expected.clientId,
    });
    return checkedPayload(ticket, expected.clientId, now).email!.toLowerCase();
  } catch {
    throw new Error("ADDON_UNAUTHORIZED");
  }
}
