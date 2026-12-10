import { useId, useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { ApiError } from '../api/client';
import { useLogin, useMe } from '../api/queries';
import { serverNow } from '../lib/serverClock';
import { useHasPassed } from '../lib/ticker';
import { Countdown } from '../ui/Countdown';
import { safeNextPath, validateLogin, type LoginFieldErrors } from './loginForm';

function Field(props: {
  label: string;
  name: 'username' | 'password';
  type: string;
  autoComplete: string;
  hint: string;
  error?: string;
  value: string;
  onChange: (v: string) => void;
  onBlur: () => void;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-ink-100">
        {props.label}
      </label>
      <input
        id={id}
        name={props.name}
        type={props.type}
        autoComplete={props.autoComplete}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        onBlur={props.onBlur}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={props.error ? `${hintId} ${errorId}` : hintId}
        className={`rounded-lg border bg-ink-900 px-3 py-2.5 text-ink-100 placeholder:text-ink-400 ${
          props.error ? 'border-danger-400' : 'border-ink-600'
        }`}
      />
      <p id={hintId} className="text-xs text-ink-400">
        {props.hint}
      </p>
      {props.error && (
        <p id={errorId} className="text-xs text-danger-400">
          {props.error}
        </p>
      )}
    </div>
  );
}

/** 429 message; re-renders once a second only inside the countdown. */
function TooManyAttempts({ until }: { until: Date }) {
  return (
    <>
      Too many login attempts. Try again in <Countdown target={until} label="Login is possible again at" />.
    </>
  );
}

function submitErrorMessage(err: unknown): { text: string; blockedUntil?: Date } {
  if (err instanceof ApiError) {
    if (err.status === 401) return { text: 'Invalid username or password.' };
    if (err.status === 429) {
      const seconds = err.details.retryAfterSeconds ?? 60;
      return { text: '', blockedUntil: new Date(serverNow() + seconds * 1000) };
    }
    if (err.code === 'NETWORK') return { text: 'Cannot reach the store. Check your connection and try again.' };
  }
  return { text: 'Something went wrong. Please try again.' };
}

export function LoginPage() {
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));
  const navigate = useNavigate();
  const me = useMe();
  const login = useLogin();

  const [values, setValues] = useState({ username: '', password: '' });
  const [touched, setTouched] = useState({ username: false, password: false });
  const [submitted, setSubmitted] = useState(false);
  const [blockedUntil, setBlockedUntil] = useState<Date | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const blockOver = useHasPassed(blockedUntil ?? new Date(0));
  const blocked = blockedUntil !== null && !blockOver;

  if (me.data) return <Navigate to={next} replace />;

  const validation = validateLogin(values);
  const fieldErrors: LoginFieldErrors = validation.ok ? {} : validation.errors;
  const show = (f: 'username' | 'password') => (submitted || touched[f] ? fieldErrors[f] : undefined);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    setSubmitError(null);
    if (!validation.ok || blocked) return;
    try {
      await login.mutateAsync(validation.data);
      navigate(next, { replace: true });
    } catch (err) {
      const message = submitErrorMessage(err);
      setBlockedUntil(message.blockedUntil ?? null);
      setSubmitError(message.text || null);
    }
  }

  return (
    <div className="mx-auto mt-16 w-full max-w-sm">
      <h1 className="mb-6 text-2xl font-semibold">Log in</h1>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5" aria-describedby="login-status">
        <Field
          label="Player name"
          name="username"
          type="text"
          autoComplete="username"
          hint="Your player name, for example alice. Not case-sensitive."
          error={show('username')}
          value={values.username}
          onChange={(v) => setValues((s) => ({ ...s, username: v }))}
          onBlur={() => setTouched((s) => ({ ...s, username: true }))}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          hint="Case-sensitive."
          error={show('password')}
          value={values.password}
          onChange={(v) => setValues((s) => ({ ...s, password: v }))}
          onBlur={() => setTouched((s) => ({ ...s, password: true }))}
        />

        <div id="login-status" role="alert" className="min-h-5 text-sm text-danger-400">
          {blocked && blockedUntil ? <TooManyAttempts until={blockedUntil} /> : submitError}
        </div>

        <button
          type="submit"
          disabled={login.isPending || blocked}
          className="rounded-lg bg-accent-500 px-4 py-2.5 font-semibold text-ink-950 hover:bg-accent-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {login.isPending ? 'Logging in…' : 'Log in'}
        </button>
      </form>
    </div>
  );
}
