import { z } from "zod";

/**
 * Matches a bare email address or an RFC 5322 "display name" form, e.g.
 * `Andersend <no-reply@andersseen.dev>`. Kept intentionally simple: this is a
 * personal platform, not a full RFC 5322 parser.
 */
const EMAIL_ADDRESS_PATTERN =
  /^(?:[^<>]+<[^\s<>]+@[^\s<>]+\.[^\s<>]+>|[^\s<>]+@[^\s<>]+\.[^\s<>]+)$/;

// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export const emailAddressSchema = z
  .string()
  .trim()
  .min(3)
  .max(320)
  // CR/LF and other control characters would allow header injection downstream.
  .refine((value) => !CONTROL_CHARACTERS.test(value), "Must not contain control characters")
  .regex(
    EMAIL_ADDRESS_PATTERN,
    'Must be an email address, optionally formatted as "Name <email@example.com>"',
  );

export type EmailAddress = z.infer<typeof emailAddressSchema>;

export function extractEmailAddress(address: string): string {
  const match = /<([^>]+)>/.exec(address);
  return (match?.[1] ?? address).trim().toLowerCase();
}

export interface ParsedEmailAddress {
  /** Display name, or `null` for a bare address. */
  name: string | null;
  /** Lower-cased mailbox, e.g. `no-reply@andersseen.dev`. */
  email: string;
  /** Lower-cased domain part. */
  domain: string;
}

const BARE_MAILBOX = /^[^\s<>,;"()[\]\\@]+@([^\s<>,;"()[\]\\@]+\.[^\s<>,;"()[\]\\@]+)$/;
const NAMED_MAILBOX = /^([^<>\r\n]+)<([^\s<>]+)>$/;

/**
 * Strictly parses `user@example.com` or `Name <user@example.com>`. Returns `null` for anything
 * malformed, including control characters (header injection), multiple addresses, or nested angle
 * brackets. Use this — not the loose `emailAddressSchema` regex — wherever an address is compared
 * against a policy.
 */
export function parseEmailAddress(address: string): ParsedEmailAddress | null {
  const trimmed = address.trim();
  if (trimmed.length < 3 || trimmed.length > 320 || CONTROL_CHARACTERS.test(trimmed)) return null;

  const named = NAMED_MAILBOX.exec(trimmed);
  const name = named ? (named[1] ?? "").trim() : null;
  const mailbox = named ? (named[2] ?? "") : trimmed;
  if (named && (!name || /["\\,;]/.test(name))) return null;

  const bare = BARE_MAILBOX.exec(mailbox);
  if (!bare) return null;
  return { name, email: mailbox.toLowerCase(), domain: (bare[1] ?? "").toLowerCase() };
}

export const templateVariablesSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean()]),
);

export type TemplateVariables = z.infer<typeof templateVariablesSchema>;

export const DEFAULT_FROM_ADDRESS = "Andersend <no-reply@andersseen.dev>";

export const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Must be a lowercase kebab-case slug");
