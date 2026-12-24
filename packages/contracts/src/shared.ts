import { z } from "zod";

// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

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
 * brackets. The only address rule in the platform: requests, the sender policy, the provider and the
 * SDK all use it, so an accepted address is one the provider adapter can send to.
 *
 * Quoted display names (`"Pérez, Ana" <...>`) are not supported: Cloudflare does not document how
 * it escapes them, so accepting them could produce a malformed header.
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

/** An address in a REQUEST. */
export const emailAddressSchema = z
  .string()
  .trim()
  .refine(
    (value) => parseEmailAddress(value) !== null,
    'Must be an email address, optionally formatted as "Name <email@example.com>" without commas, semicolons, quotes or backslashes in the name',
  );

export type EmailAddress = z.infer<typeof emailAddressSchema>;

/**
 * An address in a RESPONSE. Deliberately not validated: rows accepted under an older, looser rule
 * must stay readable.
 */
export const storedEmailAddressSchema = z.string();

export const MAX_SUBJECT_LENGTH = 998;

/**
 * Why a final subject line cannot be sent, or `null` when it can. The result is a fixed string: it
 * never contains the subject. Applied after rendering, because a variable can empty it, make it too
 * long or carry a line break.
 */
export function subjectProblem(subject: string): string | null {
  if (!subject.trim()) return "The subject is empty";
  if (subject.length > MAX_SUBJECT_LENGTH) {
    return `The subject is longer than ${MAX_SUBJECT_LENGTH} characters`;
  }
  if (CONTROL_CHARACTERS.test(subject)) return "The subject contains control characters";
  return null;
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
