/**
 * What the Play Store hands to Local's customer app when it first starts after an
 * install, for someone who followed a restaurant or invite link without the app.
 * See dev-skills/rowt-server-link-contract.
 *
 * Only values in their expected form are carried, so nothing in a link can change
 * where the person is sent or add text to the page.
 */

// Longest value carried: the limit template parameters have too.
const MAX_LENGTH = 150;

// Name in the link -> the form its value must have. Carried in this order.
const FORMS: Record<string, RegExp> = {
  // The restaurant's public key (Base58)
  k: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  // Its server's address, usually without a scheme: host, optional port and path
  e: /^(https?:\/\/)?[A-Za-z0-9._-]+(:\d{1,5})?(\/[A-Za-z0-9._~/-]*)?$/,
  // The invite code
  i: /^[A-Za-z0-9]{5}$/,
  // The mark on a link shared with the app's own share button
  s: /^1$/,
};

/**
 * The referrer text for a link's query, such as `k=...&e=...`, or null when the
 * store address should stay as it is.
 */
export function buildPlayReferrer(query: Record<string, unknown>): string | null {
  // `c` marks another kind of link (`c=invite`), where `k` is a customer's key.
  if (query.c !== undefined) {
    return null;
  }

  const carried = new URLSearchParams();
  for (const [name, form] of Object.entries(FORMS)) {
    const value = query[name];
    // A repeated parameter arrives as a list, which is not carried.
    if (typeof value === 'string' && value.length <= MAX_LENGTH && form.test(value)) {
      carried.set(name, value);
    }
  }

  // Only a customer link names a restaurant or a code; a courier link has `e` alone.
  if (!carried.has('k') && !carried.has('i')) {
    return null;
  }
  return carried.toString();
}
