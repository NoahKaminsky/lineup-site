"use client";

// Settings, grouped the way an owner thinks about the shop: how it appears to
// clients, how money is split and where it's paid. The plan has its own page.

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { buttonClass } from "@/app/components/ui";
import { STUDIO_MAX_COMMISSION_PERCENT } from "@/app/lib/commission";
import { STUDIO_PLANS } from "@/app/lib/plans";
import { PAY_MODEL_COPY, allowsBoothRent, allowsCommission, type PayModel, type RentInterval } from "@/app/lib/shopPay";
import { studioFetch } from "./studioApi";
import { AddressField, Button, ChipPicker, Field, Segmented, Tag, Toggle, fieldClass, type PickedPlace } from "./ui";
import { PlanPicker } from "./Plans";
import { TRADES, type SectionProps } from "./types";
import { shopPayoutHint } from "@/app/lib/shopPayouts";

type RedirectTo = (path: string, body: unknown, key: string) => Promise<void>;

function Group({ title, description, children }: { title: string; description: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-x-12 gap-y-5 border-t border-hairline py-9 first:border-t-0 first:pt-0 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
      <div>
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        <p className="mt-1 text-[13px] leading-5 text-neutral-500">{description}</p>
      </div>
      <div className="min-w-0 max-w-xl space-y-6">{children}</div>
    </section>
  );
}

export default function SettingsView({ data, busy, run, setNotice, reload, redirectTo }: SectionProps & { redirectTo: RedirectTo }) {
  const studio = data.studio!;
  const payouts = data.payouts;
  const [name, setName] = useState(studio.name);
  const [slug, setSlug] = useState(studio.slug || "");
  const [tagline, setTagline] = useState(studio.tagline || "");
  const [commission, setCommission] = useState(String(studio.commissionPercent));
  const [payModel, setPayModel] = useState<PayModel>(studio.payModel || "commission");
  const [rent, setRent] = useState(studio.defaultRentCents ? String(studio.defaultRentCents / 100) : "");
  const [rentInterval, setRentInterval] = useState<RentInterval>(studio.defaultRentInterval || "week");
  const rentChanged =
    allowsBoothRent(payModel) &&
    (Math.round(Number(rent || 0) * 100) !== (studio.defaultRentCents || 0) ||
      (rent !== "" && rentInterval !== (studio.defaultRentInterval || "week")));
  const [payAtShop, setPayAtShop] = useState(studio.payAtShop);
  const [noShowFee, setNoShowFee] = useState(String(studio.noShowFeePercent));
  // undefined = unchanged; null = cleared or mid-typing.
  const [place, setPlace] = useState<PickedPlace | null | undefined>(undefined);
  const [trades, setTrades] = useState<string[]>(studio.trades || []);
  const tradesChanged = [...trades].sort().join() !== [...(studio.trades || [])].sort().join();

  const dirty =
    name !== studio.name ||
    slug !== (studio.slug || "") ||
    tagline !== (studio.tagline || "") ||
    Number(commission || 0) !== studio.commissionPercent ||
    payModel !== (studio.payModel || "commission") ||
    rentChanged ||
    payAtShop !== studio.payAtShop ||
    Number(noShowFee || 0) !== studio.noShowFeePercent ||
    !!place ||
    tradesChanged;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    await run("settings", async () => {
      const res = await studioFetch("/api/studio/settings", {
        method: "PATCH",
        body: {
          name,
          slug,
          tagline,
          commissionPercent: commission === "" ? 0 : Number(commission),
          ...(payModel !== (studio.payModel || "commission") ? { payModel } : {}),
          ...(rentChanged ? { defaultRentCents: rent === "" ? null : Math.round(Number(rent) * 100), defaultRentInterval: rent === "" ? null : rentInterval } : {}),
          payAtShop,
          noShowFeePercent: noShowFee === "" ? 0 : Number(noShowFee),
          ...(place ? { place } : {}),
          ...(tradesChanged ? { trades } : {}),
        },
      });
      if (!res.ok) {
        setNotice({ tone: "error", text: res.data.error || "Could not save settings." });
        return;
      }
      setNotice({ tone: "success", text: "Settings saved." });
      setPlace(undefined);
      await reload();
    });
  }

  const isPlus = studio.live && studio.plan === "studio_plus";

  return (
    <div>
      <form onSubmit={save}>
        <Group title="Shop details" description="Shop name, booking link and the requests you receive.">
          <Field label="Name" htmlFor="s-name">
            <input id="s-name" required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
          </Field>
          <Field
            label="Address"
            htmlFor="s-address"
            hint="On your booking page. Elsewhere, only the area shows."
          >
            <AddressField id="s-address" value={studio.address || ""} onPick={setPlace} />
          </Field>
          <Field label="What the shop offers">
            <ChipPicker label="What the shop offers" options={TRADES} value={trades} onChange={setTrades} />
          </Field>
          <Field label="Booking page link" htmlFor="s-slug" hint="Changing it breaks the old link.">
            <div className="flex h-11 items-center overflow-hidden rounded-xl bg-surface text-sm shadow-[inset_0_0_0_1px_rgba(10,10,10,0.12)] focus-within:shadow-[inset_0_0_0_1.5px_#0a0a0a]">
              <span className="shrink-0 pl-3.5 text-neutral-400">lineup-aesthetics.ca/shop/</span>
              <input
                id="s-slug"
                required
                minLength={3}
                maxLength={40}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                className="h-full min-w-0 flex-1 bg-transparent pr-3.5 text-ink outline-none"
              />
            </div>
          </Field>
          <Field label="Tagline" htmlFor="s-tagline" optional>
            <input
              id="s-tagline"
              maxLength={160}
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="Fades, beards and hot towel shaves in the Exchange District"
              className={fieldClass}
            />
          </Field>
        </Group>

        <Group
          title="Payments"
          description="How your team pays the shop, and how clients pay."
        >
          <Field label="How your team pays" hint={PAY_MODEL_COPY[payModel].body}>
            <Segmented
              label="How your team pays"
              value={payModel}
              onChange={setPayModel}
              options={(["commission", "booth_rent", "hybrid"] as PayModel[]).map((m) => ({ value: m, label: PAY_MODEL_COPY[m].title }))}
            />
          </Field>

          {allowsCommission(payModel) ? (
            <Field
              label="Shop's cut"
              htmlFor="s-cut"
              hint={
                <>
                  The shop&apos;s share of each booking paid through LineUp, after LineUp&apos;s fee. Tips always go to the pro. Change it
                  for one pro from their profile in Team.
                  {isPlus ? null : " Takes effect on Studio Plus."}
                </>
              }
            >
              <div className="relative w-36">
                <input
                  id="s-cut"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={STUDIO_MAX_COMMISSION_PERCENT}
                  step="0.5"
                  value={commission}
                  onChange={(e) => setCommission(e.target.value)}
                  className={`${fieldClass} pr-8 tabular-nums`}
                />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm text-neutral-400">%</span>
              </div>
            </Field>
          ) : null}

          {allowsBoothRent(payModel) ? (
            <Field
              label="Booth rent for new pros"
              htmlFor="s-rent"
              optional
              hint={
                <>
                  What a pro you invite starts on{payModel === "hybrid" ? " when you switch them to booth rent" : ""}. Change it for one pro from
                  their profile in Team. Paid by card, straight to the shop.
                  {isPlus ? null : " Collected on Studio Plus."}
                </>
              }
            >
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-32">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-neutral-400">$</span>
                  <input
                    id="s-rent"
                    type="number"
                    inputMode="decimal"
                    min={5}
                    max={10000}
                    step="1"
                    value={rent}
                    onChange={(e) => setRent(e.target.value)}
                    placeholder="250"
                    className={`${fieldClass} pl-7 tabular-nums`}
                  />
                </div>
                <Segmented
                  label="How often rent is paid"
                  size="sm"
                  value={rentInterval}
                  onChange={setRentInterval}
                  options={[
                    { value: "week", label: "Weekly" },
                    { value: "month", label: "Monthly" },
                  ]}
                />
              </div>
            </Field>
          ) : null}

          <Toggle
            checked={payAtShop}
            onChange={setPayAtShop}
            label="Let clients pay at the shop"
            description="Clients save a card and pay in person. Charged only if they don't show."
          />
          {payAtShop ? (
            <Field
              label="No-show fee"
              htmlFor="s-noshow"
              hint="Charged to their card when the pro marks a no-show, 15 minutes after the start. Goes to the pro, minus LineUp's 10%."
            >
              <div className="relative w-36">
                <input
                  id="s-noshow"
                  type="number"
                  min={0}
                  max={100}
                  step={5}
                  value={noShowFee}
                  onChange={(e) => setNoShowFee(e.target.value)}
                  className={`${fieldClass} pr-24 tabular-nums`}
                />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm text-neutral-400">% of price</span>
              </div>
            </Field>
          ) : null}
        </Group>

        {/* Zero height so it takes no room until it's needed. */}
        <div className="sticky bottom-24 z-10 h-0 sm:bottom-6">
          <div
            className={`absolute bottom-0 right-0 flex items-center gap-3 rounded-full bg-surface p-1.5 pl-4 shadow-[0_0_0_1px_rgba(10,10,10,0.08),0_12px_32px_-12px_rgba(0,0,0,0.3)] transition-opacity duration-200 ${
              dirty ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
            aria-hidden={!dirty}
          >
            <span className="text-sm text-neutral-600">Unsaved changes</span>
            <Button variant="primary" type="submit" loading={busy === "settings"} tabIndex={dirty ? 0 : -1}>
              Save changes
            </Button>
          </div>
        </div>
      </form>

      <YouGroup data={data} busy={busy} run={run} setNotice={setNotice} reload={reload} />

      <Group
        title="Shop payouts"
        description="Where the shop's cut, rent and memberships are paid. Separate from the pros' payouts."
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            {studio.demo ? <Tag>Sample shop, no payouts</Tag> : payouts?.ready ? <Tag tone="ink">Connected</Tag> : payouts?.connected ? <Tag tone="signal">Details needed</Tag> : <Tag>Not set up</Tag>}
          </div>
          {studio.demo ? null : (
            <Button
              variant={payouts?.ready ? "secondary" : "primary"}
              loading={busy === "payouts"}
              onClick={() => redirectTo("/api/studio/payouts", {}, "payouts")}
            >
              {payouts?.ready ? "Open payout dashboard" : payouts?.connected ? "Finish setup" : "Set up payouts"}
            </Button>
          )}
        </div>
        {!payouts?.ready ? (
          <p className="mt-3 text-[13px] leading-5 text-neutral-500">{shopPayoutHint(payouts)}</p>
        ) : null}
      </Group>

      <Group title="Plan and billing" description="Your Studio plan, invoices and card.">
        <div className="flex flex-wrap items-center justify-between gap-4">
          {studio.live && studio.plan ? <Tag tone="ink">{STUDIO_PLANS[studio.plan].label}</Tag> : <Tag>No plan yet</Tag>}
          <Link href="/studio/billing" className={buttonClass("secondary", "md")}>
            Manage plan and billing
          </Link>
        </div>
      </Group>
    </div>
  );
}

// Whether the owner takes clients themselves. Turning it on gives them a
// column on the calendar and a spot on the booking page.
function YouGroup({ data, busy, run, setNotice, reload }: SectionProps) {
  const me = data.me!;
  const takes = me.takesClients !== false;
  const isPro = data.role === "professional";
  const [choice, setChoice] = useState<"yes" | "no">(takes ? "yes" : "no");
  const [myTrades, setMyTrades] = useState<string[]>(data.myTrades?.length ? data.myTrades : data.studio?.trades || []);
  const changed = (choice === "yes") !== takes;

  async function save() {
    await run("takes-clients", async () => {
      const res = await studioFetch("/api/studio/settings", {
        method: "PATCH",
        body: { takesClients: choice === "yes", myTrades },
      });
      if (!res.ok) {
        setNotice({ tone: "error", text: res.data.error || "Your changes didn't save. Check your connection and try again." });
        return;
      }
      setNotice({
        tone: "success",
        text: choice === "yes" ? "You're on the calendar and the booking page." : "You're off the calendar. You still run everything.",
      });
      await reload();
    });
  }

  return (
    <Group title="Your role" description="Take clients yourself, or run the shop only.">
      <Segmented
        label="Do you take clients?"
        value={choice}
        onChange={setChoice}
        options={[
          { value: "yes", label: "I take clients" },
          { value: "no", label: "I just run the shop" },
        ]}
      />
      {choice === "yes" && !takes && !isPro ? (
        <Field label="What do you do?">
          <ChipPicker label="What you do" options={TRADES} value={myTrades} onChange={setMyTrades} />
        </Field>
      ) : null}
      {changed ? (
        <Button variant="primary" loading={busy === "takes-clients"} onClick={save}>
          {choice === "yes" ? "Put me on the calendar" : "Take me off the calendar"}
        </Button>
      ) : null}
    </Group>
  );
}

// Plan and billing: the shop's Studio subscription on a page of its own, so
// it's easy to find (gear > Plan and billing, or the plan badge up top).
export function PlanBillingView({ data, busy, redirectTo }: Pick<SectionProps, "data" | "busy"> & { redirectTo: RedirectTo }) {
  const studio = data.studio!;
  return (
    <div>
      <div className="mb-8">
        <h2 className="text-[1.65rem] font-semibold leading-tight tracking-[-0.035em] text-ink">Plan and billing</h2>
        <p className="mt-1 text-sm text-neutral-500">One monthly price for the whole shop. Change plans or cancel any time.</p>
      </div>
      <Group
        title="Your plan"
        description={
          studio.live && studio.plan
            ? `${STUDIO_PLANS[studio.plan].label}, ${STUDIO_PLANS[studio.plan].priceLabel} CAD a month${
                studio.periodEnd
                  ? `. Renews ${new Date(studio.periodEnd).toLocaleDateString("en-CA", { month: "long", day: "numeric" })}`
                  : ""
              }.`
            : "No active plan."
        }
      >
        {studio.hasBilling ? (
          <div className="flex justify-end">
            <Button loading={busy === "portal"} onClick={() => redirectTo("/api/studio/billing", { action: "portal" }, "portal")}>
              Manage billing
            </Button>
          </div>
        ) : null}
        <PlanPicker
          compact={studio.live}
          stacked={!studio.live}
          isOwner
          current={studio.live ? studio.plan : null}
          busy={busy}
          onChoose={(plan) => redirectTo("/api/studio/billing", { action: "checkout", plan }, `plan-${plan}`)}
        />
      </Group>
    </div>
  );
}
