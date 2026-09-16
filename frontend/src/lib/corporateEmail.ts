export const CORPORATE_EMAIL_DOMAIN = "bancolombia.com.co";
export const CORPORATE_EMAIL_SUFFIX = `@${CORPORATE_EMAIL_DOMAIN}`;
export const ATTACHMENT_SAFE_EMAIL_DOMAINS = [
  "bancolombia.com.co",
  "bam.com.gt",
  "bancoagricola.com.sv",
] as const;
export const DEFAULT_EMAIL_DOMAIN = CORPORATE_EMAIL_DOMAIN;
export const ATTACHMENT_SAFE_EMAIL_DOMAIN_LABEL = ATTACHMENT_SAFE_EMAIL_DOMAINS.map(
  (domain) => `@${domain}`,
).join(", ");

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._-]{0,126}[a-z0-9])?$/i;
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export interface CorporateRecipientParse {
  emails: string[];
  usernames: string[];
  errors: string[];
  duplicates: string[];
}

export interface EmailRecipientParse {
  emails: string[];
  inferredCorporateEmails: string[];
  errors: string[];
  duplicates: string[];
  attachmentUnsafeEmails: string[];
}

export function normalizeCorporateUsername(value: string): string {
  let raw = (value || "").trim().toLowerCase();
  if (raw.includes("\\")) raw = raw.split("\\").pop() ?? raw;
  if (raw.includes("@")) {
    const [local, ...domainParts] = raw.split("@");
    const domain = domainParts.join("@").trim().toLowerCase();
    if (domain !== CORPORATE_EMAIL_DOMAIN) {
      throw new Error(`Solo se permite el dominio ${CORPORATE_EMAIL_SUFFIX}.`);
    }
    raw = local;
  }
  const username = raw.trim();
  if (!username) throw new Error("El usuario es obligatorio.");
  if (/\s/.test(username)) throw new Error(`"${username}" no debe tener espacios.`);
  if (!USERNAME_RE.test(username)) {
    throw new Error(`"${username}" tiene formato inválido.`);
  }
  return username;
}

export function corporateEmailForUsername(value: string): string {
  return `${normalizeCorporateUsername(value)}${CORPORATE_EMAIL_SUFFIX}`;
}

export function parseCorporateRecipients(value: string | string[] | null | undefined): CorporateRecipientParse {
  const parts = Array.isArray(value) ? value : String(value ?? "").split(/[,;\n]+/);
  const emails: string[] = [];
  const usernames: string[] = [];
  const errors: string[] = [];
  const duplicates: string[] = [];
  const seen = new Set<string>();

  for (const part of parts) {
    const raw = String(part ?? "").trim();
    if (!raw) continue;
    try {
      const username = normalizeCorporateUsername(raw);
      const email = `${username}${CORPORATE_EMAIL_SUFFIX}`;
      if (seen.has(email)) {
        duplicates.push(email);
        continue;
      }
      seen.add(email);
      usernames.push(username);
      emails.push(email);
    } catch (error: any) {
      errors.push(`${raw}: ${error?.message ?? "valor inválido"}`);
    }
  }

  return { emails, usernames, errors, duplicates };
}

export function normalizeEmailRecipient(value: string): string {
  let raw = (value || "").trim().toLowerCase();
  if (raw.includes("\\")) raw = raw.split("\\").pop() ?? raw;
  if (!raw.includes("@")) return corporateEmailForUsername(raw);
  if (/\s/.test(raw)) throw new Error(`"${raw}" no debe tener espacios.`);
  if (!EMAIL_RE.test(raw)) throw new Error(`"${raw}" tiene formato inválido.`);
  return raw;
}

export function emailRecipientDomain(email: string): string {
  return String(email || "").split("@").pop()?.trim().toLowerCase() ?? "";
}

export function emailAllowsAttachments(email: string): boolean {
  return (ATTACHMENT_SAFE_EMAIL_DOMAINS as readonly string[]).includes(emailRecipientDomain(email));
}

export function parseEmailRecipients(value: string | string[] | null | undefined): EmailRecipientParse {
  const parts = Array.isArray(value) ? value : String(value ?? "").split(/[,;\n]+/);
  const emails: string[] = [];
  const inferredCorporateEmails: string[] = [];
  const errors: string[] = [];
  const duplicates: string[] = [];
  const seen = new Set<string>();

  for (const part of parts) {
    const raw = String(part ?? "").trim();
    if (!raw) continue;
    try {
      const email = normalizeEmailRecipient(raw);
      if (seen.has(email)) {
        duplicates.push(email);
        continue;
      }
      seen.add(email);
      emails.push(email);
      if (!raw.includes("@")) inferredCorporateEmails.push(email);
    } catch (error: any) {
      errors.push(`${raw}: ${error?.message ?? "valor inválido"}`);
    }
  }

  return {
    emails,
    inferredCorporateEmails,
    errors,
    duplicates,
    attachmentUnsafeEmails: emails.filter((email) => !emailAllowsAttachments(email)),
  };
}

export function emailsOutsideAttachmentSafeDomains(values: Array<string | string[] | null | undefined>): string[] {
  const emails: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const parsed = parseEmailRecipients(value);
    for (const email of parsed.attachmentUnsafeEmails) {
      if (seen.has(email)) continue;
      seen.add(email);
      emails.push(email);
    }
  }
  return emails;
}
