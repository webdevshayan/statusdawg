/**
 * Domain validation for pages and components (contracts/data.md + api.md):
 * slug format/reserved list, page/component name bounds.
 */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;
export const RESERVED_SLUGS = new Set(['api', 'admin', 'www', 'status', 'health']);

export type ValidationResult = { ok: true } | { ok: false; message: string };

/** Validate a page slug: pattern + reserved names. */
export function validateSlug(slug: string): ValidationResult {
  if (!SLUG_PATTERN.test(slug)) {
    return { ok: false, message: 'Slug must be 2-63 chars: lowercase letters, digits, hyphens; start with a letter or digit.' };
  }
  if (RESERVED_SLUGS.has(slug)) {
    return { ok: false, message: 'That slug is reserved.' };
  }
  return { ok: true };
}

/** Validate a page/component name: 1-80 chars after trim. */
export function validateName(name: string): ValidationResult {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 80) {
    return { ok: false, message: 'Name must be 1-80 characters.' };
  }
  return { ok: true };
}

export function trimmedName(name: string): string {
  return name.trim();
}
