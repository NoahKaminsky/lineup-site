import { NextResponse } from "next/server";
import { createEmailLayout, escapeHtml, sendEmail } from "@/app/lib/email";
import { sendSmsToProfileIfOptedIn } from "@/app/lib/sms";
import { sendPushToUser } from "@/app/lib/push";
import { getAuthenticatedUser, getServiceSupabase } from "@/app/lib/serverSupabase";
import { getSiteUrl } from "@/app/lib/siteUrl";
import { demoBookingFromOffer } from "@/app/lib/demoShop";

type EmailProfile = {
  id: string;
  email: string | null;
  full_name: string | null;
  phone_number: string | null;
  sms_notifications_enabled: boolean | null;
};

function formatDate(dateString?: string | null) {
  if (!dateString) return null;

  return new Date(`${dateString}T00:00:00`).toLocaleDateString("en-CA", {
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatTime(timeString?: string | null) {
  if (!timeString) return null;

  const [hourString, minuteString = "00"] = String(timeString).slice(0, 5).split(":");
  const hour = Number(hourString);

  if (Number.isNaN(hour)) return null;

  const suffix = hour >= 12 ? "PM" : "AM";
  const twelveHour = hour % 12 || 12;

  return `${twelveHour}:${minuteString} ${suffix}`;
}

function formatMoney(value?: number | string | null) {
  if (value === null || value === undefined || value === "") return null;

  const numericValue = Number(value);

  if (Number.isNaN(numericValue)) return String(value);

  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD",
    minimumFractionDigits: Number.isInteger(numericValue) ? 0 : 2,
    maximumFractionDigits: Number.isInteger(numericValue) ? 0 : 2,
  }).format(numericValue);
}

function detailRow(label: string, value: string | null | undefined) {
  if (!value) return "";

  return `
    <tr>
      <td style="padding:12px 0;border-bottom:1px solid #eeeeee;color:#737373;font-size:14px;">
        ${escapeHtml(label)}
      </td>
      <td align="right" style="padding:12px 0;border-bottom:1px solid #eeeeee;color:#111111;font-size:14px;font-weight:600;">
        ${escapeHtml(value)}
      </td>
    </tr>
  `;
}

async function getEmailProfile(
  supabase: ReturnType<typeof getServiceSupabase>,
  userId: string
): Promise<EmailProfile> {
  const { data: profile } = await supabase
    .from("profiles")
    .select("id, email, full_name, phone_number, sms_notifications_enabled")
    .eq("id", userId)
    .maybeSingle();

  let email = typeof profile?.email === "string" ? profile.email : null;

  if (!email) {
    const { data: authUser } = await supabase.auth.admin.getUserById(userId);
    email = authUser?.user?.email || null;
  }

  return {
    id: profile?.id || userId,
    email,
    full_name: profile?.full_name || null,
    phone_number: profile?.phone_number || null,
    sms_notifications_enabled: profile?.sms_notifications_enabled ?? null,
  };
}

export async function POST(req: Request) {
  try {
    // Emails/texts the customer — only the professional who sent this offer
    // may trigger it.
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

    const { offerId } = await req.json();

    if (!offerId || typeof offerId !== "string") {
      return NextResponse.json({ error: "Missing offerId" }, { status: 400 });
    }

    const supabase = getServiceSupabase();

    const { data: offer, error: offerError } = await supabase
      .from("request_offers")
      .select("*")
      .eq("id", offerId)
      .single();

    if (offerError || !offer) {
      return NextResponse.json({ error: "Offer not found" }, { status: 404 });
    }

    if (offer.professional_id !== user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { data: requestData, error: requestError } = await supabase
      .from("service_requests")
      .select("*")
      .eq("id", offer.request_id)
      .single();

    if (requestError || !requestData) {
      return NextResponse.json({ error: "Request not found" }, { status: 404 });
    }

    // The sample shop: its made-up client says yes right away, so the visit
    // shows on the calendar. Nobody is emailed, texted or charged.
    if (requestData.is_demo) {
      const [{ data: pro }, { data: client }] = await Promise.all([
        supabase.from("profiles").select("is_demo, studio_id, formatted_address, location_lat, location_lng").eq("id", offer.professional_id).maybeSingle(),
        supabase.from("profiles").select("is_demo").eq("id", requestData.client_id).maybeSingle(),
      ]);
      const { data: studio } = pro?.studio_id
        ? await supabase.from("studios").select("id, is_demo").eq("id", pro.studio_id).maybeSingle()
        : { data: null };
      // Every part of it has to be the sample shop's.
      if (!pro?.is_demo || !client?.is_demo || !studio?.is_demo || offer.status !== "pending") {
        return NextResponse.json({ error: "This request is not available." }, { status: 403 });
      }
      const now = new Date().toISOString();
      const booking = demoBookingFromOffer({ offer, request: requestData, studioId: studio.id, nowIso: now, place: pro });
      if (!booking) return NextResponse.json({ ok: true, demo: true, booked: false });

      // Claim the request first, so a repeated call can't book it twice.
      const { data: claimed } = await supabase
        .from("service_requests")
        .update({
          status: "accepted",
          accepted_professional_id: offer.professional_id,
          scheduled_date: booking.booking_date,
          scheduled_start_time: booking.start_time,
          scheduled_end_time: booking.end_time,
        })
        .eq("id", requestData.id)
        .eq("status", "open")
        .select("id");
      if (!claimed?.length) return NextResponse.json({ ok: true, demo: true, booked: false });

      const { data: created, error: bookingError } = await supabase.from("bookings").insert(booking).select("id").single();
      if (bookingError || !created) {
        await supabase.from("service_requests").update({ status: "open", accepted_professional_id: null, scheduled_date: null, scheduled_start_time: null, scheduled_end_time: null }).eq("id", requestData.id);
        return NextResponse.json({ error: bookingError?.message || "Could not book it." }, { status: 500 });
      }
      await supabase.from("request_offers").update({ status: "accepted", responded_at: now }).eq("id", offer.id);
      await supabase.from("notifications").insert({
        user_id: offer.professional_id,
        request_id: requestData.id,
        booking_id: created.id,
        is_read: false,
        type: "booking_confirmed",
        title: `Booked: ${booking.service_name}, ${booking.booking_date} at ${booking.start_time}`,
      });
      return NextResponse.json({ ok: true, demo: true, booked: true, bookingId: created.id });
    }

    const customer = await getEmailProfile(supabase, requestData.client_id);

    const { data: professional } = await supabase
      .from("profiles")
      .select("full_name")
      .eq("id", offer.professional_id)
      .maybeSingle();

    if (!customer.email) {
      return NextResponse.json({
        ok: true,
        skipped: "customer has no email",
        customerId: requestData.client_id,
      });
    }

    const siteUrl = getSiteUrl();
    const requestUrl = `${siteUrl}/requests/${requestData.id}`;

    const customerFirstName = customer.full_name?.split(" ")[0] || "there";
    const professionalName = professional?.full_name || "A professional";
    const requestTitle =
      requestData.title ||
      requestData.service_detail ||
      requestData.category ||
      "your request";

    const proposedPrice = formatMoney(offer.proposed_price);
    const proposedDate = formatDate(offer.proposed_date);
    const proposedStart = formatTime(offer.proposed_start_time);
    const proposedEnd = formatTime(offer.proposed_end_time);

    const proposedTime =
      proposedDate && proposedStart && proposedEnd
        ? `${proposedDate} · ${proposedStart} - ${proposedEnd}`
        : proposedDate && proposedStart
          ? `${proposedDate} · ${proposedStart}`
          : proposedDate;

    const details = `
      <table width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;border-collapse:collapse;">
        ${detailRow("Request", requestTitle)}
        ${detailRow("Professional", professionalName)}
        ${detailRow("Proposed price", proposedPrice)}
        ${detailRow("Proposed time", proposedTime)}
      </table>
    `;

    const html = createEmailLayout({
      title: "You received a new offer",
      preview: `${professionalName} sent you an offer for ${requestTitle}.`,
      ctaLabel: "View offer",
      ctaUrl: requestUrl,
      content: `
        <p style="margin:0 0 16px 0;">Hey ${escapeHtml(customerFirstName)},</p>

        <p style="margin:0 0 16px 0;">
          <strong>${escapeHtml(professionalName)}</strong> sent you a new offer on LineUp.
        </p>

        ${details}

        ${
          offer.message
            ? `
              <div style="margin:24px 0;padding:18px 20px;border-radius:20px;background:#f7f7f7;border:1px solid #eeeeee;">
                <p style="margin:0 0 8px 0;font-size:13px;text-transform:uppercase;letter-spacing:0.08em;color:#737373;font-weight:700;">
                  Message
                </p>
                <p style="margin:0;color:#262626;line-height:26px;">
                  ${escapeHtml(offer.message)}
                </p>
              </div>
            `
            : ""
        }

        <p style="margin:20px 0 0 0;color:#525252;">
          Review the offer details and accept it if it works for you.
        </p>
      `,
    });

    await sendEmail({
      to: customer.email,
      subject: "New offer on LineUp",
      html,
    });

    await supabase.from("notifications").insert([{
      user_id: requestData.client_id,
      request_id: requestData.id,
      offer_id: offer.id,
      is_read: false,
      type: "offer",
      title: `${professionalName} sent you an offer`,
    }]);

    // Best-effort, same reasoning as elsewhere — only actually sends if the
    // customer has a phone number on file and has explicitly opted in.
    sendSmsToProfileIfOptedIn(
      customer,
      `${professionalName} sent you an offer on LineUp for ${requestTitle}${proposedPrice ? ` — ${proposedPrice}` : ""}. ${requestUrl}`
    ).catch((error) => {
      console.error(`Failed to send offer-alert SMS to ${customer.id}:`, error);
    });

    sendPushToUser(customer.id, {
      title: "You received a new offer",
      body: `${professionalName} — ${requestTitle}${proposedPrice ? ` (${proposedPrice})` : ""}`,
      url: requestUrl,
    }).catch((error) => {
      console.error(`Failed to send offer-alert push to ${customer.id}:`, error);
    });

    return NextResponse.json({
      ok: true,
      customerEmailFound: true,
    });
  } catch (err: any) {
    console.error("Offer notification failed:", err);

    return NextResponse.json(
      { error: err?.message || "Notification failed" },
      { status: 500 }
    );
  }
}
