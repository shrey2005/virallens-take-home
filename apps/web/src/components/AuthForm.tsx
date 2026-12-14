"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type SubmitEvent } from "react";
import { ApiClientError, getMe, login, signup } from "@/lib/apiClient";

export interface AuthFormProps {
  mode: "login" | "signup";
}

const COPY = {
  login: {
    title: "Sign in to ViralLens",
    subtitle: "Access your uploaded PDFs and grounded document chat.",
    submitLabel: "Sign in",
    pendingLabel: "Signing in...",
    switchPrompt: "New here?",
    switchLinkLabel: "Create an account",
    switchHref: "/signup",
  },
  signup: {
    title: "Create your ViralLens account",
    subtitle: "Upload PDFs, manage document versions, and ask cited questions.",
    submitLabel: "Create account",
    pendingLabel: "Creating account...",
    switchPrompt: "Already have an account?",
    switchLinkLabel: "Sign in",
    switchHref: "/login",
  },
} as const;

/** Shared email/password authentication form for /login and /signup. */
export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const copy = COPY[mode];

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    void getMe()
      .then(() => {
        if (active) {
          router.replace("/");
        }
      })
      .catch(() => {
        // User is not signed in yet; remain on auth page.
      });
    return () => {
      active = false;
    };
  }, [router]);

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setErrorMessage("Please enter your email address.");
      return;
    }

    if (mode === "signup" && password.length < 8) {
      setErrorMessage("Password must be at least 8 characters.");
      return;
    }

    if (mode === "login" && password.length === 0) {
      setErrorMessage("Please enter your password.");
      return;
    }

    setIsSubmitting(true);
    try {
      if (mode === "signup") {
        await signup(trimmedEmail, password);
      } else {
        await login(trimmedEmail, password);
      }
      router.replace("/");
    } catch (error) {
      if (error instanceof ApiClientError) {
        setErrorMessage(error.message);
      } else {
        setErrorMessage("Unexpected error while authenticating.");
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-950 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-neutral-800 bg-neutral-900/80 p-8 shadow-2xl">
        <div className="mb-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-300">
            ViralLens Workspace
          </div>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-white">{copy.title}</h1>
          <p className="mt-1.5 text-sm text-neutral-400">{copy.subtitle}</p>
        </div>

        {errorMessage ? (
          <div
            role="alert"
            className="mb-5 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-200"
          >
            {errorMessage}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label htmlFor="email" className="block text-xs font-medium uppercase tracking-wider text-neutral-300">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={isSubmitting}
              placeholder="you@company.com"
              className="mt-1.5 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3.5 py-2.5 text-sm text-white placeholder-neutral-500 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 disabled:opacity-60"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-xs font-medium uppercase tracking-wider text-neutral-300">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={isSubmitting}
              placeholder={mode === "signup" ? "Minimum 8 characters" : "Enter your password"}
              className="mt-1.5 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3.5 py-2.5 text-sm text-white placeholder-neutral-500 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 disabled:opacity-60"
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                <span>{copy.pendingLabel}</span>
              </>
            ) : (
              copy.submitLabel
            )}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-neutral-400">
          {copy.switchPrompt}{" "}
          <Link href={copy.switchHref} className="font-medium text-indigo-400 hover:text-indigo-300">
            {copy.switchLinkLabel}
          </Link>
        </p>
      </div>
    </main>
  );
}
