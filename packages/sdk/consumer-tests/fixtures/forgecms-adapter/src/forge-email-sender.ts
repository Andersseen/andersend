// The consumer's own port. Contains no reference to Andersend.
export interface EmailSender {
  send(message: {
    to: string;
    subject: string;
    text: string;
    html?: string;
    sensitive?: boolean;
    expiresInSeconds?: number;
    idempotencyKey?: string;
  }): Promise<{ id: string }>;
}
