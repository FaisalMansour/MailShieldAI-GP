import { assertMailboxMatches } from "../authorization";
import { isLegacyBroadConnection } from "../gmail/scopes";

/** The Gmail connection fields linking needs. */
export type AddonConnection = {
  id: string;
  userId: string;
  mailboxEmail: string;
  status: string;
  grantedScopes: string;
  monitoringError: string | null;
};

export type AddonLink =
  | { kind: "LINKED"; userId: string; connectionId: string }
  | { kind: "NOT_LINKED" }
  | { kind: "RECONNECT" }
  | { kind: "LEGACY" };

/**
 * Maps the Google account using the add-on to a MailShield user. The verified
 * email from the event's userIdToken must equal a connection's mailboxEmail.
 * Only LINKED may lead to any email data.
 */
export async function linkAddonUser(
  verifiedEmail: string | null,
  findByMailbox: (email: string) => Promise<AddonConnection | null>,
): Promise<AddonLink> {
  if (!verifiedEmail) return { kind: "NOT_LINKED" };
  const connection = await findByMailbox(verifiedEmail);
  if (!connection) return { kind: "NOT_LINKED" };
  try {
    assertMailboxMatches(verifiedEmail, connection.mailboxEmail);
  } catch {
    return { kind: "NOT_LINKED" };
  }
  if (
    connection.monitoringError === "LEGACY_GMAIL_SCOPE" ||
    isLegacyBroadConnection(connection.grantedScopes)
  )
    return { kind: "LEGACY" };
  if (connection.status !== "CONNECTED") return { kind: "RECONNECT" };
  return {
    kind: "LINKED",
    userId: connection.userId,
    connectionId: connection.id,
  };
}
