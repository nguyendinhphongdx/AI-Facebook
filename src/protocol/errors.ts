/** An error whose code and message are safe to show on another machine. */
export class PublicError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export const isPublic = (e: unknown, ...codes: string[]): e is PublicError =>
  e instanceof PublicError && (codes.length === 0 || codes.includes(e.code));
