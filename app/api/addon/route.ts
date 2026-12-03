import { NextResponse } from "next/server";
import { handleAddonEvent } from "@/lib/addon/actions";
import { messageCard, render } from "@/lib/addon/cards";
import { addonConfig } from "@/lib/addon/config";
import { traceAddonRequest } from "@/lib/addon/diagnostics";
import { parseAddonEvent } from "@/lib/addon/event";
import { addonDeps } from "@/lib/addon/store";
import {
  verifyAddonRequest,
  verifyAddonUser,
} from "@/lib/addon/verify-request";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The Gmail add-on's single HTTP endpoint: panel trigger, homepage and every
 * button. Requests without a valid Google signature get an empty 401 (rule 8).
 * Nothing here logs tokens or email content, and tokens are used only for
 * this request (rule 6).
 */
export async function POST(request: Request) {
  const config = addonConfig();
  if (!config.configured) return new NextResponse(null, { status: 503 });
  try {
    await verifyAddonRequest(request.headers.get("authorization"), {
      audience: config.endpoint,
      serviceAccount: config.serviceAccount,
    });
  } catch {
    return new NextResponse(null, { status: 401 });
  }
  let event;
  let raw: unknown;
  try {
    raw = await request.json();
    event = parseAddonEvent(raw);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  let email: string | null;
  try {
    email = await verifyAddonUser(event.userIdToken, {
      clientId: config.clientId,
    });
  } catch {
    return new NextResponse(null, { status: 401 });
  }
  try {
    const response = await handleAddonEvent(event, email, addonDeps(config));
    if (config.probeEnabled) traceAddonRequest(raw, event, response);
    return NextResponse.json(response);
  } catch {
    return NextResponse.json(
      render(
        messageCard(
          "MailShield could not load this check. Try again in a moment.",
          config.appUrl,
        ),
        event.isAction,
      ),
    );
  }
}
