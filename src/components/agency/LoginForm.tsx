"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isSubmitting) return;

    setErrorMessage(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage("Please enter both your email and password.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ email: trimmedEmail, password }),
      });

      if (res.status === 200) {
        router.push("/app");
        router.refresh();
        return;
      }

      const body = (await res.json().catch(() => null)) as {
        error?: { code?: string; message?: string };
      } | null;

      if (res.status === 429) {
        setErrorMessage(
          body?.error?.message ??
            "Too many login attempts. Please wait and try again.",
        );
        return;
      }

      setErrorMessage(body?.error?.message ?? "Invalid email or password.");
    } catch {
      setErrorMessage("Unable to reach the server. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="cf-card">
      <div style={{ marginBottom: "1.25rem" }}>
        <p className="cf-brand" style={{ margin: "0 0 0.5rem 0" }}>
          ClientFlow
        </p>
        <h1 className="cf-heading-lg">Agency Sign In</h1>
        <p className="cf-muted" style={{ margin: "0.375rem 0 0 0" }}>
          Sign in to manage website previews, approvals, and handovers.
        </p>
      </div>

      {errorMessage && (
        <div className="cf-banner cf-banner-error" role="alert">
          {errorMessage}
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate>
        <div className="cf-field">
          <label htmlFor="login-email" className="cf-label">
            Email Address
          </label>
          <input
            id="login-email"
            name="email"
            type="email"
            autoComplete="email"
            className="cf-input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={isSubmitting}
            required
            placeholder="owner@agency.example"
          />
        </div>

        <div className="cf-field">
          <label htmlFor="login-password" className="cf-label">
            Password
          </label>
          <input
            id="login-password"
            name="password"
            type="password"
            autoComplete="current-password"
            className="cf-input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={isSubmitting}
            required
          />
        </div>

        <button
          type="submit"
          className="cf-btn cf-btn-primary"
          style={{ width: "100%", marginTop: "0.5rem" }}
          disabled={isSubmitting}
        >
          {isSubmitting ? "Signing in..." : "Sign In"}
        </button>
      </form>
    </div>
  );
}
