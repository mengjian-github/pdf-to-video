"use client";

// The site's contact form. Posts to the site's own Worker (/api/_site/contact),
// which stores the message in D1; the status line says whether it was stored.

import { useState } from "react";
import type { FormEvent } from "react";

export default function ContactForm({ path }: { path: string }) {
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setPending(true);
    setStatus("");
    try {
      const res = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: String(data.get("email") ?? ""),
          message: String(data.get("message") ?? ""),
          path,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok && body.error === undefined) {
        setStatus("Thanks — your message is stored and we will reply by email.");
        form.reset();
      } else if (res.status === 429) {
        setStatus("Too many messages from this browser just now. Please try again in a few minutes.");
      } else {
        setStatus(body.error ?? "The message could not be stored. Please try again.");
      }
    } catch {
      setStatus("The message could not be sent — check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="pv-contact-form" data-shipsite-contact onSubmit={onSubmit}>
      <div className="pv-field">
        <label htmlFor="cf-email">Your email</label>
        <input
          id="cf-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
        />
      </div>
      <div className="pv-field">
        <label htmlFor="cf-message">Message</label>
        <textarea
          id="cf-message"
          name="message"
          required
          rows={6}
          placeholder="Tell us what happened, and which file or step it involved."
        />
      </div>
      <button className="pv-primary" type="submit" disabled={pending} aria-busy={pending}>
        {pending ? "Sending…" : "Send message"}
      </button>
      <p className="pv-contact-status" data-shipsite-status role="status" aria-live="polite">
        {status}
      </p>
    </form>
  );
}
