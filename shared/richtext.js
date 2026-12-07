// Rich text for quote sections: a short list of tags, safe to put in the preview, the
// customer page and the PDF. Shared by the browser editor and the server renderer.
// Text with no tags stays plain text, so the API and older quotes keep working as before.

const ALLOWED = new Set(['b', 'strong', 'i', 'em', 'u', 'br', 'p', 'div', 'ul', 'ol', 'li', 'a']);
const RICH = /<\/?(b|strong|i|em|u|br|p|div|ul|ol|li|a)\b[^>]*>/i;

export const escText = (value) =>
  String(value ?? '').replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);

/** True when the value holds formatting from the editor, not plain text. */
export const isRich = (value) => RICH.test(String(value ?? ''));

/** A link the customer can safely open: web, mail and phone only. */
export function safeHref(value) {
  const href = String(value ?? '')
    .trim()
    .replace(/&amp;/g, '&');
  return /^(https?:\/\/|mailto:|tel:)[^\s"'<>`]+$/i.test(href) ? href : '';
}

const ENTITY = /^&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]{2,8});/i;

/** Keeps the allowed tags (with no attributes but a checked href on links) and escapes the rest. */
export function sanitizeRich(value) {
  const input = String(value ?? '');
  let out = '';
  let i = 0;
  while (i < input.length) {
    const c = input[i];
    if (c === '<') {
      const end = input.indexOf('>', i);
      const tag = end === -1 ? null : input.slice(i, end + 1).match(/^<\s*(\/)?\s*([a-z0-9]+)\b([^>]*)>$/i);
      if (tag && ALLOWED.has(tag[2].toLowerCase())) {
        const name = tag[2].toLowerCase();
        if (tag[1]) out += name === 'br' ? '' : `</${name}>`;
        else if (name === 'a') {
          const href = safeHref((tag[3].match(/href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i) || []).slice(2).find((v) => v !== undefined));
          out += href ? `<a href="${escText(href)}" target="_blank" rel="noopener noreferrer">` : '<a>';
        } else out += `<${name}>`;
        i = end + 1;
      } else if (end !== -1 && input[i + 1] && /[a-z/!?]/i.test(input[i + 1])) {
        i = end + 1; // a tag we don't allow, or a comment: dropped, its text stays
      } else {
        out += '&lt;';
        i += 1;
      }
    } else if (c === '&') {
      const entity = input.slice(i, i + 12).match(ENTITY);
      out += entity ? entity[0] : '&amp;';
      i += entity ? entity[0].length : 1;
    } else if (c === '>') {
      out += '&gt;';
      i += 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/** Plain text as HTML: escaped, with web addresses turned into links. Line breaks and spaces stay (white-space: pre-wrap). */
export const plainToHtml = (value) =>
  escText(value).replace(
    /https?:\/\/[^\s<()"]+/g,
    (link) => `<a href="${link}" dir="ltr" target="_blank" rel="noopener noreferrer">${link}</a>`,
  );

/** Any stored section text, plain or rich, as safe HTML. */
export const richToHtml = (value) => (isRich(value) ? sanitizeRich(value) : plainToHtml(value));

/** What the editor shows: formatting kept, plain text left unlinked so it stays plain until formatted. */
export const editorHtml = (value) => (isRich(value) ? sanitizeRich(value) : escText(value));

/** What the editor hands back: plain text when nothing is formatted, so plain text stays plain. */
export function fromEditorHtml(html, text) {
  return isRich(html) ? sanitizeRich(html) : String(text ?? '');
}

/** The visible length of a section's text, for the character counter. */
export const richLength = (value) =>
  (isRich(value)
    ? String(value)
        .replace(/<[^>]*>/g, '')
        .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, ' ')
    : String(value ?? '')
  ).length;
