/**
 * `<glossarist-term>` — an embeddable terminology card web component for
 * Glossarist registers.
 *
 * Framework-free: a single custom element that fetches a concept entry from a
 * Glossarist API deployment and renders it as a self-contained card inside
 * Shadow DOM. Drop the script on a page, place the element, done.
 *
 * Wire shape served by GET {base}/v1/concepts/{uuid}?register={register}
 * (see glossarist-server src/routes.ts, `concept()`):
 *
 *   {
 *     register: "vim-2012",
 *     uuid: "1.6",
 *     identifier: "International System of Quantities",
 *     status: "valid",
 *     title_eng: null,
 *     designations: { eng: "…", fra: "…" },
 *     relations: [{ subject, predicate, object }],
 *     sources: [{ urn, clause, kind }],
 *     lineage: { entries, coverage_note },
 *     artifacts: { jsonld, ttl, tbx }
 *   }
 *
 * `definition` is optional: registers whose API exposes a definition have it
 * rendered; the section is omitted honestly when absent.
 */

export type ConceptRelation = {
  subject: string;
  predicate: string;
  object: string;
};

export type ConceptSource = {
  urn: string;
  clause?: string | null;
  kind?: string | null;
};

export type ConceptEntry = {
  register: string;
  uuid: string;
  identifier?: string | null;
  status?: string | null;
  title_eng?: string | null;
  designations?: Record<string, string>;
  definition?: string | Record<string, string>;
  relations?: ConceptRelation[];
  sources?: ConceptSource[];
  [key: string]: unknown;
};

/** States the card can be in; drives the rendered markup. */
export type RenderState = 'loading' | 'found' | 'not-found' | 'error' | 'incomplete';

export const TAG_NAME = 'glossarist-term';

/** Attributes read from the host element. */
export const OBSERVED_ATTRIBUTES = ['register', 'uuid', 'base', 'lang'] as const;

export type GlossaristTermAttributes = {
  /** API origin of the Glossarist deployment, e.g. "https://vocab.oimlsmart.org". Required. */
  base: string;
  /** Register id, e.g. "vim-2012". Required. */
  register: string;
  /** Concept uuid, e.g. "1.6". Required. */
  uuid: string;
  /** Language code used to pick the preferred designation. Defaults to "eng". */
  lang: string;
};

export const DEFAULT_LANG = 'eng';

const CACHE_PREFIX = 'glossarist-term:v1';

/**
 * Builds the concept API URL. The base is normalized (trailing slash
 * stripped); uuid and register are percent-encoded path/query components.
 */
export function conceptApiUrl(base: string, register: string, uuid: string): string {
  return `${stripTrailingSlash(base)}/v1/concepts/${encodeURIComponent(uuid)}?register=${encodeURIComponent(register)}`;
}

/** Builds the dereferenceable concept IRI used by the "link back" footer. */
export function conceptIri(base: string, register: string, uuid: string): string {
  return `${stripTrailingSlash(base)}/id/${encodeURIComponent(register)}/concept/${encodeURIComponent(uuid)}`;
}

/** Builds the source-record API URL a clause link points at. */
export function sourceApiUrl(base: string, register: string, urn: string): string {
  return `${stripTrailingSlash(base)}/v1/sources/${encodeURIComponent(urn)}?register=${encodeURIComponent(register)}`;
}

/** sessionStorage cache key for one concept (namespaced by deployment). */
export function cacheKey(base: string, register: string, uuid: string): string {
  return `${CACHE_PREFIX}|${stripTrailingSlash(base)}|${register}|${uuid}`;
}

function stripTrailingSlash(url: string): string {
  // Linear trim without regex: `base` is uncontrolled input and regexes on
  // repeated-character runs get flagged (correctly) as polynomial ReDoS.
  let result = url;
  while (result.endsWith('/')) result = result.slice(0, -1);
  return result;
}

/**
 * Resolves the definition for a language from the optional definition field,
 * which may be a plain string or a lang-keyed map (mirroring `designations`).
 * Returns null when the register provides none.
 */
export function definitionFor(concept: ConceptEntry, lang: string): string | null {
  const definition = concept.definition;
  if (typeof definition === 'string') {
    return definition.trim() === '' ? null : definition;
  }
  if (definition && typeof definition === 'object') {
    const picked = definition[lang] ?? Object.values(definition).find((v) => typeof v === 'string' && v.trim() !== '');
    return typeof picked === 'string' && picked.trim() !== '' ? picked : null;
  }
  return null;
}

/** Picks the preferred designation: the requested lang, else the identifier. */
export function preferredDesignation(concept: ConceptEntry, lang: string): { text: string; lang: string } | null {
  const designations = concept.designations ?? {};
  if (designations[lang]?.trim()) return { text: designations[lang], lang };
  const first = Object.entries(designations).find(([, text]) => text.trim() !== '');
  if (first) return { text: first[1], lang: first[0] };
  if (concept.identifier?.trim()) return { text: concept.identifier, lang };
  return null;
}

export class GlossaristTerm extends HTMLElement {
  static get observedAttributes(): string[] {
    return [...OBSERVED_ATTRIBUTES];
  }

  /** Monotonic sequence guarding against out-of-order renders. */
  #seq = 0;
  #controller: AbortController | null = null;

  connectedCallback(): void {
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' });
    }
    void this.#load();
  }

  disconnectedCallback(): void {
    this.#seq += 1;
    this.#controller?.abort();
    this.#controller = null;
  }

  attributeChangedCallback(_name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue) return;
    if (!this.shadowRoot) return;
    void this.#load();
  }

  /** Current attribute values, with the lang default applied. */
  attributeValues(): GlossaristTermAttributes {
    return {
      base: this.getAttribute('base')?.trim() ?? '',
      register: this.getAttribute('register')?.trim() ?? '',
      uuid: this.getAttribute('uuid')?.trim() ?? '',
      lang: this.getAttribute('lang')?.trim() || DEFAULT_LANG,
    };
  }

  async #load(): Promise<void> {
    const seq = ++this.#seq;
    const attrs = this.attributeValues();
    const { base, register, uuid, lang } = attrs;

    const missing = (['base', 'register', 'uuid'] as const).filter((a) => !attrs[a]);
    if (missing.length > 0) {
      this.#renderIncomplete(missing);
      return;
    }

    this.#renderState('loading');

    const key = cacheKey(base, register, uuid);
    const cached = this.#cacheGet(key);
    if (cached) {
      if (seq !== this.#seq) return;
      this.#renderConcept(cached, lang, base);
      return;
    }

    this.#controller?.abort();
    const controller = new AbortController();
    this.#controller = controller;

    let response: Response;
    try {
      response = await fetch(conceptApiUrl(base, register, uuid), {
        headers: { accept: 'application/json' },
        signal: controller.signal,
      });
    } catch (error) {
      if (seq !== this.#seq) return; // superseded or detached
      this.#renderError('Could not reach the register API.', error);
      return;
    }

    if (seq !== this.#seq) return;

    if (response.status === 404) {
      this.#renderNotFound(register, uuid);
      return;
    }
    if (!response.ok) {
      this.#renderError(`The register API answered with HTTP ${response.status}.`);
      return;
    }

    let concept: ConceptEntry;
    try {
      concept = (await response.json()) as ConceptEntry;
    } catch (error) {
      this.#renderError('The register API returned a malformed response.', error);
      return;
    }

    this.#cacheSet(key, concept);
    this.#renderConcept(concept, lang, base);
  }

  // ----- cache (session-scoped; failures are non-fatal) -----------------

  #cacheGet(key: string): ConceptEntry | null {
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as ConceptEntry;
      if (!parsed || typeof parsed !== 'object' || parsed.uuid == null) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  #cacheSet(key: string, concept: ConceptEntry): void {
    try {
      sessionStorage.setItem(key, JSON.stringify(concept));
    } catch {
      /* quota/privacy mode — caching is best-effort only */
    }
  }

  // ----- rendering -------------------------------------------------------

  #renderIncomplete(missing: string[]): void {
    this.#renderShell(
      'error',
      'glossarist-term is missing required attribute' + (missing.length > 1 ? 's' : '') + `: ${missing.join(', ')}.`,
    );
    console.warn(`<${TAG_NAME}> missing required attribute(s): ${missing.join(', ')}`);
  }

  #renderNotFound(register: string, uuid: string): void {
    this.#renderShell('not-found', `Concept ${uuid} not found in register ${register}.`);
  }

  #renderError(message: string, cause?: unknown): void {
    this.#renderShell('error', `Failed to load concept. ${message}`);
    if (cause !== undefined) console.error(`<${TAG_NAME}>`, cause);
  }

  #renderState(state: RenderState): void {
    if (state === 'loading') {
      this.#renderShell('loading', 'Loading concept…');
      if (this.shadowRoot) this.shadowRoot.host.setAttribute('aria-busy', 'true');
    }
  }

  /**
   * Renders a plain one-line state card (loading / error / not-found).
   * All text goes through textContent — nothing from the network is ever
   * parsed as HTML.
   */
  #renderShell(state: RenderState, message: string): void {
    const root = this.shadowRoot;
    if (!root) return;
    root.host.removeAttribute('aria-busy');
    root.innerHTML = '';
    const style = document.createElement('style');
    style.textContent = styles();
    const note = document.createElement('p');
    note.className = `state state--${state}`;
    note.setAttribute('part', `state state--${state}`);
    note.textContent = message;
    root.append(style, note);
  }

  #renderConcept(concept: ConceptEntry, lang: string, base: string): void {
    const root = this.shadowRoot;
    if (!root) return;
    root.host.removeAttribute('aria-busy');
    root.innerHTML = '';

    const style = document.createElement('style');
    style.textContent = styles();

    const card = document.createElement('article');
    card.className = 'card';
    card.setAttribute('part', 'card');
    card.setAttribute('lang', lang);

    // Header: register id + concept status badge.
    const header = document.createElement('header');
    header.setAttribute('part', 'header');
    const registerLabel = document.createElement('span');
    registerLabel.className = 'register';
    registerLabel.setAttribute('part', 'register');
    registerLabel.textContent = concept.register ?? '';
    header.append(registerLabel);
    if (concept.status?.trim()) {
      header.append(badge(concept.status.trim(), `badge--status`));
    }
    card.append(header);

    // Preferred designation (requested lang first), then remaining languages.
    const preferred = preferredDesignation(concept, lang);
    if (preferred) {
      const heading = document.createElement('h2');
      heading.setAttribute('part', 'designation');
      heading.setAttribute('lang', preferred.lang);
      heading.textContent = preferred.text;
      card.append(heading);
    }

    const otherDesignations = Object.entries(concept.designations ?? {}).filter(
      ([code, text]) => text.trim() !== '' && (preferred == null || code !== preferred.lang),
    );
    if (otherDesignations.length > 0) {
      const list = document.createElement('dl');
      list.className = 'designations';
      list.setAttribute('part', 'designations');
      for (const [code, text] of otherDesignations) {
        const dt = document.createElement('dt');
        dt.textContent = code;
        const dd = document.createElement('dd');
        dd.setAttribute('lang', code);
        dd.textContent = text;
        list.append(dt, dd);
      }
      card.append(list);
    }

    // Definition — rendered only when the register provides one.
    const definition = definitionFor(concept, lang);
    if (definition) {
      const paragraph = document.createElement('p');
      paragraph.className = 'definition';
      paragraph.setAttribute('part', 'definition');
      paragraph.textContent = definition;
      card.append(paragraph);
    }

    // Sources — one line per source, urn linked to its bibliography record.
    const sources = (concept.sources ?? []).filter((s) => s && s.urn);
    if (sources.length > 0) {
      const section = document.createElement('section');
      section.className = 'sources';
      section.setAttribute('part', 'sources');
      const label = document.createElement('h3');
      label.textContent = 'Source' + (sources.length > 1 ? 's' : '');
      section.append(label);
      const list = document.createElement('ul');
      for (const source of sources) {
        const li = document.createElement('li');
        const link = document.createElement('a');
        link.href = sourceApiUrl(base, concept.register ?? '', source.urn);
        link.textContent = source.urn;
        li.append(link);
        if (source.kind?.trim()) li.append(badge(source.kind.trim()));
        if (source.clause?.trim()) {
          const clause = document.createElement('span');
          clause.className = 'clause';
          clause.textContent = `, clause ${source.clause}`;
          li.append(clause);
        }
        list.append(li);
      }
      section.append(list);
      card.append(section);
    }

    // Relations — subject —predicate→ object.
    const relations = (concept.relations ?? []).filter(
      (r) => r && (r.subject || r.predicate || r.object),
    );
    if (relations.length > 0) {
      const section = document.createElement('section');
      section.className = 'relations';
      section.setAttribute('part', 'relations');
      const label = document.createElement('h3');
      label.textContent = 'Relation' + (relations.length > 1 ? 's' : '');
      section.append(label);
      const list = document.createElement('ul');
      for (const relation of relations) {
        const li = document.createElement('li');
        li.textContent = `${relation.subject ?? ''} —${relation.predicate ?? 'related to'}→ ${relation.object ?? ''}`;
        list.append(li);
      }
      section.append(list);
      card.append(section);
    }

    // Footer: dereferenceable concept IRI on the deployment serving the card.
    const footer = document.createElement('footer');
    footer.setAttribute('part', 'footer');
    const backLink = document.createElement('a');
    backLink.href = conceptIri(base, concept.register ?? '', concept.uuid ?? '');
    backLink.target = '_blank';
    backLink.rel = 'noopener';
    backLink.setAttribute('part', 'back-link');
    backLink.textContent = 'Link back to the register';
    footer.append(backLink);
    card.append(footer);

    root.append(style, card);
  }
}

function badge(text: string, extraClass = ''): HTMLElement {
  const span = document.createElement('span');
  span.className = `badge ${extraClass}`.trim();
  span.setAttribute('part', extraClass ? `badge ${extraClass}` : 'badge');
  span.textContent = text;
  return span;
}

/**
 * Scoped styles. Colors are CSS custom properties so hosts can theme the card
 * (e.g. `glossarist-term { --gt-accent: rebeccapurple; }`); defaults follow
 * the host page's `prefers-color-scheme`.
 */
function styles(): string {
  return `
:host {
  --gt-bg: #ffffff;
  --gt-fg: #1f2430;
  --gt-muted: #6b7280;
  --gt-border: #e5e7eb;
  --gt-accent: #1d4ed8;
  --gt-badge-bg: #eef2ff;
  --gt-badge-fg: #3730a3;
  --gt-state-fg: #6b7280;
  display: block;
  font-family: inherit;
  font-size: inherit;
  color: var(--gt-fg);
}
:host([hidden]) { display: none; }
@media (prefers-color-scheme: dark) {
  :host {
    --gt-bg: #1b1e27;
    --gt-fg: #e6e8ee;
    --gt-muted: #9aa1af;
    --gt-border: #333845;
    --gt-accent: #8ab4ff;
    --gt-badge-bg: #2a2f45;
    --gt-badge-fg: #c3cbff;
    --gt-state-fg: #9aa1af;
  }
}
* { box-sizing: border-box; }
.card, .state {
  background: var(--gt-bg);
  border: 1px solid var(--gt-border);
  border-radius: 8px;
  padding: 1rem;
  margin: 0;
}
.state { color: var(--gt-state-fg); }
.state--not-found, .state--error { color: #b42318; }
@media (prefers-color-scheme: dark) {
  .state--not-found, .state--error { color: #ff8a7a; }
}
header {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}
.register {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.75rem;
  color: var(--gt-muted);
}
.badge {
  display: inline-block;
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.02em;
  padding: 0.1rem 0.45rem;
  border-radius: 999px;
  background: var(--gt-badge-bg);
  color: var(--gt-badge-fg);
}
h2 {
  margin: 0 0 0.5rem;
  font-size: 1.25rem;
  line-height: 1.3;
  font-weight: 700;
}
.designations {
  margin: 0 0 0.5rem;
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.75rem;
}
.designations dt {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.6875rem;
  color: var(--gt-muted);
}
.designations dd { margin: 0; font-size: 0.875rem; }
.definition { margin: 0.25rem 0 0.5rem; line-height: 1.55; }
.sources, .relations { margin-top: 0.5rem; }
h3 {
  margin: 0 0 0.25rem;
  font-size: 0.6875rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--gt-muted);
}
.sources ul, .relations ul {
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.875rem;
}
.sources li, .relations li { margin: 0.15rem 0; }
.sources a { color: var(--gt-accent); }
.sources .badge { margin-left: 0.35rem; }
.sources .clause { color: var(--gt-muted); }
.relations li { color: var(--gt-fg); }
footer {
  margin-top: 0.75rem;
  padding-top: 0.5rem;
  border-top: 1px solid var(--gt-border);
  font-size: 0.8125rem;
}
footer a { color: var(--gt-accent); }
`.trim();
}

// Auto-register on import (guarded so re-imports and tests are safe). This is
// what makes the IIFE build a true drop-in: one script tag, no other glue.
if (typeof customElements !== 'undefined' && !customElements.get(TAG_NAME)) {
  customElements.define(TAG_NAME, GlossaristTerm);
}

declare global {
  interface HTMLElementTagNameMap {
    'glossarist-term': GlossaristTerm;
  }
}
