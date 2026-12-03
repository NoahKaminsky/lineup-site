"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "../../lib/supabaseClient";
import { LuMarkPaths } from "@/app/components/LuMark";
import { rememberReturnTo, safeReturnPath, takeReturnTo } from "@/app/lib/returnTo";
import { buttonClass } from "@/app/components/ui";
import { fieldClass } from "@/app/components/ui";

type AuthMode = "signin" | "signup" | "forgot";

function getSiteUrl() {
  // Use current origin so local dev emails point to localhost, production emails point to production
  if (typeof window !== "undefined") return window.location.origin;
  return process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
}

function getAuthCallbackUrl(nextPath?: string, returnPath?: string | null) {
  const params = new URLSearchParams();
  if (nextPath) params.set("next", nextPath);
  if (returnPath) params.set("return", returnPath);
  const query = params.toString();
  return `${getSiteUrl()}/auth/callback${query ? `?${query}` : ""}`;
}

export default function LoginPage() {
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<AuthMode>("signin");
  const [message, setMessage] = useState("");
  const [messageTone, setMessageTone] = useState<"error" | "success">("error");
  const [loading, setLoading] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [resending, setResending] = useState(false);
  // Show a "Send a new link" button under the message (expired link, or
  // signing in before confirming).
  const [offerResend, setOfferResend] = useState(false);

  const isSignup = mode === "signup";
  const isForgot = mode === "forgot";

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);

    // Came from a page they want to get back to (e.g. a pro's booking link).
    const next = safeReturnPath(params.get("next"));
    if (next) rememberReturnTo(next);

    if (params.get("mode") === "signup") {
      setMode("signup");
    }

    if (params.get("mode") === "forgot") {
      setMode("forgot");
    }

    if (params.get("confirmed") === "1") {
      setMessageTone("success");
      setMessage("Email confirmed. Sign in to finish setting up.");
      setMode("signin");
    }

    if (params.get("link") === "expired") {
      setMessageTone("error");
      setMessage("That link has expired or was already used. If you confirmed already, just sign in. If not, enter your email and we'll send a new link.");
      setOfferResend(true);
      setMode("signin");
    }

    if (params.get("reset") === "1") {
      setMessageTone("success");
      setMessage("Your password was updated. You can sign in now.");
      setMode("signin");
    }
  }, []);

  async function redirectAfterLogin() {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setMessageTone("error");
      setMessage("Could not load your account.");
      return;
    }

    const { data: profile } = await supabase
      .rpc("my_profile")
      .select(
        "full_name, role, professional_type, professional_types, terms_accepted, privacy_accepted"
      )
      .eq("id", user.id)
      .maybeSingle();

    const professionalTypes = Array.isArray(profile?.professional_types)
      ? profile.professional_types
      : [];

    const hasCompletedProfile =
      !!profile?.full_name &&
      !!profile?.role &&
      !!profile?.terms_accepted &&
      !!profile?.privacy_accepted &&
      (profile.role !== "professional" ||
        !!profile?.professional_type ||
        professionalTypes.length > 0);

    if (!hasCompletedProfile) {
      // Onboarding picks the remembered return path up when it finishes.
      router.push("/onboarding");
      return;
    }
    router.push(takeReturnTo() || "/requests");
  }

  async function handleResendConfirmation() {
    if (!email) {
      setMessageTone("error");
      setMessage("Enter your email first.");
      return;
    }

    setResending(true);
    setMessage("");

    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email,
        options: {
          emailRedirectTo: getAuthCallbackUrl("/login?confirmed=1", safeReturnPath(new URLSearchParams(window.location.search).get("next"))),
        },
      });

      if (error) {
        setMessageTone("error");
        setMessage(error.message);
        return;
      }

      setMessageTone("success");
      setMessage(`We sent a new link to ${email}. Tap it and you're in.`);
      setOfferResend(false);
    } finally {
      setResending(false);
    }
  }

  async function handleAuth(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    setMessage("");
    setMessageTone("error");
    setLoading(true);

    try {
      if (isForgot) {
        const cleanEmail = email.trim().toLowerCase();
        setEmail(cleanEmail);

        const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
          redirectTo: getAuthCallbackUrl("/reset-password"),
        });

        if (error) {
          const rateLimited =
            error.status === 429 || /rate limit|too many|security purposes/i.test(error.message);

          setMessageTone("error");
          setMessage(
            rateLimited
              ? "Too many reset emails have been requested just now. Please wait a few minutes and try again."
              : error.message
          );
          return;
        }

        setMessageTone("success");
        setMessage(
          "If an account exists for that email, a reset link is on its way. It can take a few minutes — check your spam folder, and open the link in this same browser."
        );
        return;
      }

      if (isSignup) {
        const cleanEmail = email.trim().toLowerCase();
        setEmail(cleanEmail);

        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            emailRedirectTo: getAuthCallbackUrl("/login?confirmed=1", safeReturnPath(new URLSearchParams(window.location.search).get("next"))),
          },
        });

        const alreadyRegistered =
          (error && ((error as { code?: string }).code === "user_already_exists" ||
            /already (registered|exists)/i.test(error.message))) ||
          // With email confirmation on, Supabase doesn't error for an email
          // that already has an account — it returns a stand-in user with no
          // identities (and sends nothing). Treat that as a duplicate.
          (!error && Array.isArray(data?.user?.identities) && data.user.identities.length === 0);

        if (alreadyRegistered) {
          setMessageTone("error");
          setMessage(
            "An account with this email already exists. Sign in instead, or use “Forgot password?” if you can’t get in."
          );
          return;
        }

        if (error) {
          setMessageTone("error");
          setMessage(error.message);
          return;
        }

        setMessageTone("success");
        setMessage("Check your email to confirm your LineUp account.");
        setShowConfirmModal(true);
        setMode("signin");
        setPassword("");
        return;
      }

      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        setMessageTone("error");
        if (/not confirmed/i.test(error.message)) {
          setMessage("Confirm your email first: tap the link we sent you. Can't find it? We'll send a new one.");
          setOfferResend(true);
        } else if (/invalid login credentials/i.test(error.message)) {
          setMessage("That email and password don't match. Try again, or reset your password.");
        } else {
          setMessage(error.message);
        }
        return;
      }

      await redirectAfterLogin();
    } finally {
      setLoading(false);
    }
  }

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setMessage("");
    setMessageTone("error");

    if (nextMode === "forgot") {
      setPassword("");
    }
  }

  return (
    <main className="min-h-screen bg-paper text-neutral-900">
      <header className="border-b border-hairline">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
          <Link href="/" className="flex items-center gap-2 rounded text-xl font-semibold tracking-[-0.03em] text-ink">
            <svg viewBox="215 245 545 410" aria-hidden="true" className="h-[18px] w-auto">
              <LuMarkPaths />
            </svg>
            LineUp
          </Link>

          <Link href="/" className="rounded text-sm text-neutral-500 transition-colors hover:text-ink">
            Back to site
          </Link>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl gap-8 px-6 py-12 md:gap-12 md:py-16 md:grid-cols-2 md:items-center md:gap-16 md:py-24">
        <div>
          <h1 className="max-w-xl text-4xl font-semibold tracking-[-0.035em] md:text-5xl">
            {isForgot
              ? "Reset your LineUp password."
              : isSignup
              ? "Create your LineUp account."
              : "Welcome back."}
          </h1>

          {isForgot || isSignup ? (
            <p className="mt-5 max-w-md text-lg leading-8 text-neutral-600">
              {isForgot
                ? "Enter your email and we’ll send you a reset link."
                : "Confirm your email, then sign in to finish setup."}
            </p>
          ) : null}
        </div>

        <div className="rounded-2xl bg-surface ring-1 ring-ink/[0.06] p-7 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_24px_48px_-28px_rgba(0,0,0,0.18)] sm:p-9">
          <form onSubmit={handleAuth} className="space-y-5" aria-busy={loading}>
            <div>
              <label htmlFor="auth-email" className="mb-2 block text-sm font-medium text-neutral-800">
                Email
              </label>

              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className={fieldClass}
              />
            </div>

            {!isForgot ? (
              <div>
                <label htmlFor="auth-password" className="mb-2 block text-sm font-medium text-neutral-800">
                  Password
                </label>

                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  autoComplete={isSignup ? "new-password" : "current-password"}
                  aria-describedby={isSignup ? "auth-password-hint" : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isSignup ? "Create a password" : "Enter your password"}
                  className={fieldClass}
                />
                {isSignup ? (
                  <p id="auth-password-hint" className="mt-2 text-xs text-neutral-500">
                    At least 6 characters.
                  </p>
                ) : null}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-ink py-3.5 font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-60"
            >
              {loading ? (
                <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              ) : null}
              {loading
                ? isForgot
                  ? "Sending link…"
                  : isSignup
                  ? "Creating account…"
                  : "Signing in…"
                : isForgot
                ? "Send reset link"
                : isSignup
                ? "Create account"
                : "Sign in"}
            </button>

            <div className="flex flex-col items-center gap-2.5 border-t border-hairline pt-5">
            {!isForgot ? (
              <button
                type="button"
                onClick={() => switchMode(isSignup ? "signin" : "signup")}
                className="rounded text-sm text-neutral-600 underline decoration-neutral-300 underline-offset-4 transition-colors hover:text-ink hover:decoration-ink"
              >
                {isSignup
                  ? "Already have an account? Sign in"
                  : "Don’t have an account? Create one"}
              </button>
            ) : null}

            {!isSignup ? (
              <button
                type="button"
                onClick={() => switchMode(isForgot ? "signin" : "forgot")}
                className="rounded text-sm text-neutral-500 underline decoration-neutral-300 underline-offset-4 transition-colors hover:text-ink hover:decoration-ink"
              >
                {isForgot ? "Back to sign in" : "Forgot password?"}
              </button>
            ) : null}
            </div>

            {message ? (
              <p
                role={messageTone === "success" ? "status" : "alert"}
                className={`lu-fade-in rounded-xl border px-4 py-3 text-sm leading-6 ${
                  messageTone === "success"
                    ? "border-neutral-200 bg-neutral-50 text-neutral-800"
                    : "border-red-200 bg-red-50 text-red-700"
                }`}
              >
                {message}
              </p>
            ) : null}
            {offerResend && !isSignup ? (
              <button type="button" onClick={handleResendConfirmation} disabled={resending} className={buttonClass("secondary", "md", "w-full")}>
                {resending ? "Sending…" : "Send a new link"}
              </button>
            ) : null}
          </form>
        </div>
      </div>

      {showConfirmModal ? (
        <div className="lu-fade-in fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 backdrop-blur-[2px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-email-title"
            className="lu-dialog-in w-full max-w-md rounded-2xl bg-surface p-8 shadow-[0_24px_64px_-16px_rgba(0,0,0,0.35)]"
          >
            {/* The LineUp brush mark (public/images/logo.svg), painted in left
                to right as the dialog opens. */}
            <svg
              viewBox="0 0 1024 1024"
              role="img"
              aria-label="LineUp"
              className="mx-auto -my-4 block h-24 w-24 text-ink"
              style={{ animation: "lu-logo-reveal 900ms var(--ease-arrive) 120ms both" }}
            >
              <LuMarkPaths />
            </svg>

            <h2 id="confirm-email-title" className="mt-6 text-center text-2xl font-semibold tracking-[-0.03em]">
              Confirm your email
            </h2>

            <p className="mt-4 text-center text-sm leading-6 text-neutral-600">
              We sent a confirmation link to{" "}
              <span className="font-semibold text-neutral-900">{email}</span>.
              Tap the link, then sign in to finish setting up.
            </p>

            <div className="mt-6 space-y-3">
              <button
                type="button"
                onClick={handleResendConfirmation}
                disabled={resending}
                className={buttonClass("secondary", "md", "w-full")}
              >
                {resending ? "Sending…" : "Resend confirmation email"}
              </button>

              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="w-full rounded-full bg-ink px-5 py-3 text-sm font-medium text-white transition hover:bg-neutral-800"
              >
                Back to sign in
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
