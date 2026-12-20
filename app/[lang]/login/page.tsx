import type { Metadata } from "next";
import { Suspense } from "react";
import { safeNextPath } from "@/lib/auth/gate";
import { LOGIN } from "@/lib/ui/strings";

export const metadata: Metadata = {
  title: LOGIN.title,
};

// The sign-in page. A plain HTML form posting to /api/login, so it works without JavaScript. The query string
// (error code, where to go next) is only known at request time, so that part renders inside Suspense.
export default function LoginPage({ searchParams }: PageProps<"/[lang]/login">) {
  return (
    <main className="page">
      <section className="panel login-card" aria-labelledby="login-title">
        <h1 id="login-title">{LOGIN.title}</h1>
        <p className="muted">{LOGIN.intro}</p>
        <Suspense fallback={<LoginForm next="/" message={null} note={null} />}>
          <LoginFromQuery searchParams={searchParams} />
        </Suspense>
      </section>
    </main>
  );
}

async function LoginFromQuery({ searchParams }: { searchParams: PageProps<"/[lang]/login">["searchParams"] }) {
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const error = one(q.error);
  const message = error && Object.hasOwn(LOGIN.errors, error) ? LOGIN.errors[error] : null;
  const note = one(q.signedOut) === "1" && !message ? LOGIN.signedOutNote : null;
  return <LoginForm next={safeNextPath(one(q.next))} message={message} note={note} />;
}

function LoginForm({ next, message, note }: { next: string; message: string | null; note: string | null }) {
  return (
    <form className="address-form" method="post" action="/api/login">
      <input type="hidden" name="next" value={next} />
      <label htmlFor="login-password">{LOGIN.passwordLabel}</label>
      <div className="input-row">
        <input
          id="login-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={1024}
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? "login-message" : undefined}
        />
        <button type="submit" className="btn">
          {LOGIN.submit}
        </button>
      </div>
      <p id="login-message" className="form-message" role="alert" aria-live="polite">
        {message ?? ""}
      </p>
      {note && <p className="small muted">{note}</p>}
    </form>
  );
}
