import { z } from 'zod';

/** Client-side checks for the login form. The server checks again and decides. */
export const loginFormSchema = z.object({
  username: z
    .string()
    .trim()
    .min(1, 'Enter your player name.')
    .max(64, 'Player names are at most 64 characters.'),
  password: z.string().min(1, 'Enter your password.').max(256, 'Passwords are at most 256 characters.'),
});

export type LoginForm = z.infer<typeof loginFormSchema>;
export type LoginFieldErrors = Partial<Record<keyof LoginForm, string>>;

export function validateLogin(values: { username: string; password: string }):
  | { ok: true; data: LoginForm }
  | { ok: false; errors: LoginFieldErrors } {
  const parsed = loginFormSchema.safeParse(values);
  if (parsed.success) return { ok: true, data: parsed.data };
  const errors: LoginFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0] as keyof LoginForm;
    errors[field] ??= issue.message;
  }
  return { ok: false, errors };
}

/**
 * Where to go after login: only a path on this site. Anything else (another origin,
 * "//evil.example", "/\\evil.example", javascript:) falls back to the home page, so the
 * `next` parameter cannot be used as an open redirect.
 */
export function safeNextPath(next: string | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  return next;
}
