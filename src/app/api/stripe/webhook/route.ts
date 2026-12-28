import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { planFromSubscriptionStatus } from "@/lib/billing/plans";
import { BillingConfigError, getStripe } from "@/lib/billing/stripe";

type ProfileBillingFields = Record<string, string | boolean | null>;

function idOf(
  value: string | { id: string } | null | undefined,
): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

function toIso(unixSeconds: number | null | undefined): string | null {
  return unixSeconds ? new Date(unixSeconds * 1000).toISOString() : null;
}

/**
 * Extracts the billing state we persist from a Stripe subscription.
 * Period boundaries live on the subscription item since API 2025-03-31.
 */
function subscriptionFields(sub: Stripe.Subscription): ProfileBillingFields {
  const item = sub.items?.data?.[0];
  return {
    plan: planFromSubscriptionStatus(sub.status),
    stripe_subscription_id: sub.id,
    subscription_status: sub.status,
    stripe_price_id: item?.price?.id ?? null,
    current_period_start: toIso(item?.current_period_start),
    current_period_end: toIso(item?.current_period_end),
    cancel_at_period_end: sub.cancel_at_period_end ?? false,
  };
}

export async function POST(request: Request) {
  const signature = request.headers.get("stripe-signature");
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!signature || !webhookSecret) {
    return NextResponse.json(
      { error: "Missing webhook signature or secret" },
      { status: 400 },
    );
  }

  // Signature verification needs the exact raw body, not parsed JSON.
  const body = await request.text();

  let event: Stripe.Event;
  let stripe: Stripe;
  try {
    stripe = getStripe();
    event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
  } catch (err) {
    if (err instanceof BillingConfigError) {
      return NextResponse.json({ error: "Billing not configured" }, { status: 500 });
    }
    console.warn("Stripe signature verification failed");
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  const received = () => NextResponse.json({ received: true });
  try {
    let customer: string | null;
    let subscription: string | null;
    let reference: string | null = null;
    let sub: Stripe.Subscription | undefined;
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        if (session.mode !== "subscription") return received();
        customer = idOf(session.customer);
        subscription = idOf(session.subscription);
        reference = session.client_reference_id;
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        sub = event.data.object;
        customer = idOf(sub.customer);
        subscription = sub.id;
        break;
      case "invoice.paid":
      case "invoice.payment_failed": {
        const invoice = event.data.object;
        customer = idOf(invoice.customer);
        subscription = idOf(invoice.parent?.subscription_details?.subscription);
        if (!subscription) return received(); // One-off invoices confer no access.
        break;
      }
      default:
        return received();
    }
    if (!subscription || !customer) throw new Error("Incomplete event");

    const admin = createAdminClient();
    let refreshedAfter: string | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      sub ??= await stripe.subscriptions.retrieve(subscription);
      if (idOf(sub.customer) !== customer || sub.id !== subscription) {
        throw new Error("Subscription mismatch");
      }
      const fields = subscriptionFields(sub);
      if (event.type === "customer.subscription.deleted") {
        Object.assign(fields, {
          plan: "free", stripe_subscription_id: null, subscription_status: "canceled",
          stripe_price_id: null, current_period_start: null, current_period_end: null,
          cancel_at_period_end: false,
        });
      }
      const result: { error: unknown; data: { status?: string; after?: string } | null } = await admin.rpc("apply_stripe_event", {
        p_id: event.id,
        p_type: event.type,
        p_customer: customer,
        p_reference: reference,
        p_subscription: subscription,
        p_sub_created: toIso(sub.created),
        p_fields: { ...fields, billing_event_at: toIso(event.created) },
        p_refreshed_after: refreshedAfter,
      });
      if (result.error) break;
      const outcome = result.data;
      if (outcome?.status === "retry") break;
      if (outcome?.status === "duplicate") {
        return NextResponse.json({ received: true, duplicate: true });
      }
      if (outcome?.status === "applied" || outcome?.status === "stale") return received();
      if (outcome?.status !== "refresh" || typeof outcome.after !== "string") break;
      refreshedAfter = outcome.after;
      sub = undefined;
    }
  } catch {
    // A failure before commit leaves no claim. A lost response after commit
    // will be recognized by the same event ID on the next delivery.
  }
  console.error(`Stripe processing failed for ${event.type} (${event.id})`);
  return NextResponse.json({ error: "Handler failed" }, { status: 500 });
}
