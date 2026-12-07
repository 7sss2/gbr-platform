/** A post-sign-in destination is accepted only if it is an in-app path: starts with `/`, not `//`. */
export function safeReturnTo(raw: string | string[] | undefined | null): string {
  if (typeof raw !== 'string') return '/';
  return raw.startsWith('/') && !raw.startsWith('//') ? raw : '/';
}
