const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'code',
  'pre',
  'blockquote',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'a',
  'hr',
  'span',
  'div',
]);

const STRIP_WITH_CONTENT = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'form',
  'input',
  'textarea',
  'select',
  'button',
  'noscript',
  'template',
]);

function isSafeHref(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) return true;
  try {
    const parsed = new URL(trimmed, 'https://example.invalid');
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

function sanitizeNode(node: Node, doc: Document): void {
  const children = Array.from(node.childNodes);
  for (const child of children) {
    if (child.nodeType === Node.COMMENT_NODE) {
      node.removeChild(child);
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) {
      continue;
    }

    const el = child as Element;
    const tag = el.tagName.toLowerCase();

    if (STRIP_WITH_CONTENT.has(tag)) {
      node.removeChild(el);
      continue;
    }

    // Recursively sanitize descendants first
    sanitizeNode(el, doc);

    if (!ALLOWED_TAGS.has(tag)) {
      // Unwrap disallowed non-dangerous tags (keep sanitized text/children)
      const frag = doc.createDocumentFragment();
      while (el.firstChild) {
        frag.appendChild(el.firstChild);
      }
      node.replaceChild(frag, el);
      continue;
    }

    // Strip all attributes except safe ones
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (tag === 'a' && name === 'href') {
        if (!isSafeHref(attr.value)) {
          el.removeAttribute(attr.name);
        }
      } else if (tag === 'a' && name === 'target') {
        if (attr.value === '_blank') {
          el.setAttribute('rel', 'noopener noreferrer');
        } else {
          el.removeAttribute(attr.name);
        }
      } else if (tag === 'a' && name === 'rel') {
        // normalized below if target=_blank
        el.setAttribute('rel', 'noopener noreferrer');
      } else {
        el.removeAttribute(attr.name);
      }
    }
  }
}

export function sanitizeHtml(dirtyHtml: string): string {
  if (!dirtyHtml) return '';
  if (typeof DOMParser === 'undefined') {
    return dirtyHtml.replace(/[<>]/g, '');
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(dirtyHtml, 'text/html');
  sanitizeNode(doc.body, doc);
  return doc.body.innerHTML;
}
