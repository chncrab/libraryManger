export class CommandError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
