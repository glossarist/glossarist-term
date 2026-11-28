import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GlossaristTerm,
  TAG_NAME,
  cacheKey,
  conceptApiUrl,
  conceptIri,
  definitionFor,
  preferredDesignation,
  sourceApiUrl,
  type ConceptEntry,
} from '../src/glossarist-term.js';

// Fixture mirroring the live production shape (vim-2012 / 1.6 as served by
// https://vocab.oimlsmart.org/v1/concepts/1.6?register=vim-2012).
const VIM_1_6: ConceptEntry = {
  register: 'vim-2012',
  uuid: '1.6',
  identifier: 'International System of Quantities',
  status: 'valid',
  title_eng: null,
  designations: {
    eng: 'International System of Quantities',
    fra: 'Système international de grandeurs',
  },
  relations: [],
  sources: [],
  lineage: { entries: [], coverage_note: 'edition supersession is recorded only where the dataset models it' },
  artifacts: {
    jsonld: 'https://oimlsmart.github.io/vocab/data/vim-2012/concepts/1.6.jsonld',
    ttl: 'https://oimlsmart.github.io/vocab/data/vim-2012/concepts/1.6.ttl',
    tbx: 'https://oimlsmart.github.io/vocab/data/vim-2012/concepts/1.6.tbx',
  },
};

// Rich fixture: populated definition, sources (with clause + kind) and
// relations, exercising every rendered section.
const RICH: ConceptEntry = {
  register: 'demo-reg',
  uuid: '7-42',
  identifier: 'radiant flux',
  status: 'superseded',
  designations: { eng: 'radiant flux', fra: 'flux énergétique' },
  definition: { eng: 'quantity of radiant energy emitted per unit time.' },
  relations: [{ subject: '7-42', predicate: 'generic', object: '5-01' }],
  sources: [{ urn: 'CIE:S:017', clause: '17-25-090', kind: 'authoritative' }],
};

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

/** A fetch stub returning the given response, recording every call. */
function stubFetch(responses: Array<Response | Promise<Response> | Error>): ReturnType<typeof vi.fn> {
  const queue = [...responses];
  const fn = vi.fn(async () => {
    const next = queue.shift();
    if (next instanceof Error) throw next;
    return next ?? jsonResponse(VIM_1_6);
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

async function createElement(attrs: Record<string, string>): Promise<GlossaristTerm> {
  const el = document.createElement(TAG_NAME) as GlossaristTerm;
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  document.body.append(el);
  return el;
}

function shadowText(el: GlossaristTerm): string {
  return el.shadowRoot?.textContent ?? '';
}

beforeEach(() => {
  document.body.innerHTML = '';
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('URL construction', () => {
  it('builds the concept API URL from base, register and uuid', () => {
    expect(conceptApiUrl('https://vocab.oimlsmart.org', 'vim-2012', '1.6')).toBe(
      'https://vocab.oimlsmart.org/v1/concepts/1.6?register=vim-2012',
    );
  });

  it('strips trailing slashes from base and percent-encodes components', () => {
    expect(conceptApiUrl('https://example.com/', 'cie 2020', '17/31')).toBe(
      'https://example.com/v1/concepts/17%2F31?register=cie%202020',
    );
  });

  it('builds the dereferenceable concept IRI', () => {
    expect(conceptIri('https://vocab.oimlsmart.org', 'vim-2012', '1.6')).toBe(
      'https://vocab.oimlsmart.org/id/vim-2012/concept/1.6',
    );
  });

  it('builds the source-record URL', () => {
    expect(sourceApiUrl('https://vocab.oimlsmart.org', 'cie-2020', 'CIE:S:017')).toBe(
      'https://vocab.oimlsmart.org/v1/sources/CIE%3AS%3A017?register=cie-2020',
    );
  });

  it('namespaces the cache key by base, register and uuid', () => {
    expect(cacheKey('https://a.example/', 'r1', 'u1')).toBe('glossarist-term:v1|https://a.example|r1|u1');
  });
});

describe('attribute parsing helpers', () => {
  it('prefers the requested language designation', () => {
    expect(preferredDesignation(VIM_1_6, 'fra')).toEqual({ text: 'Système international de grandeurs', lang: 'fra' });
    expect(preferredDesignation(VIM_1_6, 'eng')).toEqual({
      text: 'International System of Quantities',
      lang: 'eng',
    });
  });

  it('falls back to other designations then the identifier', () => {
    const onlyFra: ConceptEntry = { register: 'r', uuid: 'u', designations: { fra: 'étalon' } };
    expect(preferredDesignation(onlyFra, 'eng')).toEqual({ text: 'étalon', lang: 'fra' });
    const bare: ConceptEntry = { register: 'r', uuid: 'u', identifier: 'measurement' };
    expect(preferredDesignation(bare, 'eng')).toEqual({ text: 'measurement', lang: 'eng' });
    expect(preferredDesignation({ register: 'r', uuid: 'u' }, 'eng')).toBeNull();
  });

  it('resolves plain-string and lang-mapped definitions, and none when absent', () => {
    expect(definitionFor({ register: 'r', uuid: 'u', definition: 'a definition' }, 'eng')).toBe('a definition');
    expect(definitionFor({ register: 'r', uuid: 'u', definition: RICH.definition }, 'fra')).toBe(
      'quantity of radiant energy emitted per unit time.',
    );
    expect(definitionFor({ register: 'r', uuid: 'u', definition: { fra: 'définition' } }, 'fra')).toBe('définition');
    expect(definitionFor({ register: 'r', uuid: 'u', definition: { eng: '  ' } }, 'eng')).toBeNull();
    expect(definitionFor({ register: 'r', uuid: 'u' }, 'eng')).toBeNull();
  });
});

describe('<glossarist-term> rendering states', () => {
  it('auto-registers the custom element', () => {
    expect(customElements.get(TAG_NAME)).toBe(GlossaristTerm);
  });

  it('renders an incomplete-attributes state and never fetches when base is missing', async () => {
    const fetchMock = stubFetch([]);
    const el = await createElement({ register: 'vim-2012', uuid: '1.6' });
    await vi.waitFor(() => {
      expect(shadowText(el)).toContain('missing required attribute');
    });
    expect(shadowText(el)).toContain('base');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows a loading state while the fetch is in flight', async () => {
    stubFetch([new Promise<Response>(() => {})]); // never resolves
    const el = await createElement({ base: 'https://api.example', register: 'vim-2012', uuid: '1.6' });
    await vi.waitFor(() => {
      expect(shadowText(el)).toContain('Loading concept');
    });
    expect(el.shadowRoot?.host.getAttribute('aria-busy')).toBe('true');
  });

  it('fetches the concept API URL built from its attributes', async () => {
    const fetchMock = stubFetch([jsonResponse(VIM_1_6)]);
    await createElement({ base: 'https://api.example/', register: 'vim-2012', uuid: '1.6' });
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.example/v1/concepts/1.6?register=vim-2012');
  });

  it('renders designation (preferred first), status badge, and register link', async () => {
    stubFetch([jsonResponse(VIM_1_6)]);
    const el = await createElement({
      base: 'https://api.example',
      register: 'vim-2012',
      uuid: '1.6',
      lang: 'eng',
    });
    await vi.waitFor(() => {
      expect(shadowText(el)).toContain('International System of Quantities');
    });
    expect(el.shadowRoot?.querySelector('[part~="badge"]')?.textContent).toBe('valid');
    expect(el.shadowRoot?.textContent).toContain('Système international de grandeurs');
    const back = el.shadowRoot?.querySelector('[part="back-link"]') as HTMLAnchorElement | null;
    expect(back?.getAttribute('href')).toBe('https://api.example/id/vim-2012/concept/1.6');
    expect(back?.textContent).toBe('Link back to the register');
    expect(el.shadowRoot?.host.getAttribute('aria-busy')).toBeNull();
  });

  it('honors the lang attribute when picking the preferred designation', async () => {
    stubFetch([jsonResponse(VIM_1_6)]);
    const el = await createElement({
      base: 'https://api.example',
      register: 'vim-2012',
      uuid: '1.6',
      lang: 'fra',
    });
    await vi.waitFor(() => {
      expect(el.shadowRoot?.querySelector('[part="designation"]')?.textContent).toBe(
        'Système international de grandeurs',
      );
    });
  });

  it('defaults lang to eng when the attribute is absent', async () => {
    stubFetch([jsonResponse(VIM_1_6)]);
    const el = await createElement({ base: 'https://api.example', register: 'vim-2012', uuid: '1.6' });
    await vi.waitFor(() => {
      expect(el.shadowRoot?.querySelector('[part="designation"]')?.textContent).toBe(
        'International System of Quantities',
      );
    });
  });

  it('renders definition, sources with clause links, and relations when present', async () => {
    const fetchMock = stubFetch([jsonResponse(RICH)]);
    const el = await createElement({ base: 'https://api.example', register: 'demo-reg', uuid: '7-42' });
    await vi.waitFor(() => {
      expect(shadowText(el)).toContain('quantity of radiant energy emitted per unit time.');
    });
    const sourceLink = el.shadowRoot?.querySelector('[part="sources"] a') as HTMLAnchorElement | null;
    expect(sourceLink?.getAttribute('href')).toBe('https://api.example/v1/sources/CIE%3AS%3A017?register=demo-reg');
    expect(sourceLink?.textContent).toBe('CIE:S:017');
    expect(shadowText(el)).toContain(', clause 17-25-090');
    expect(el.shadowRoot?.querySelector('[part="sources"] .badge')?.textContent).toBe('authoritative');
    expect(shadowText(el)).toContain('7-42 —generic→ 5-01');
    expect(shadowText(el)).toContain('superseded');
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({ accept: 'application/json' });
  });

  it('honestly reports a concept that is not found in the register', async () => {
    stubFetch([jsonResponse({ code: 'unknown_concept' }, 404)]);
    const el = await createElement({ base: 'https://api.example', register: 'vim-2012', uuid: '9.9' });
    await vi.waitFor(() => {
      expect(shadowText(el)).toContain('Concept 9.9 not found in register vim-2012.');
    });
  });

  it('renders an error state when the API answers with a server error', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch([jsonResponse({ code: 'internal' }, 503)]);
    const el = await createElement({ base: 'https://api.example', register: 'vim-2012', uuid: '1.6' });
    await vi.waitFor(() => {
      expect(shadowText(el)).toContain('HTTP 503');
    });
    errorSpy.mockRestore();
  });

  it('renders an error state when the network fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch([new Error('network down')]);
    const el = await createElement({ base: 'https://api.example', register: 'vim-2012', uuid: '1.6' });
    await vi.waitFor(() => {
      expect(shadowText(el)).toContain('Could not reach the register API.');
    });
    errorSpy.mockRestore();
  });

  it('caches fetched concepts in sessionStorage and skips refetching', async () => {
    const fetchMock = stubFetch([jsonResponse(VIM_1_6)]);
    const first = await createElement({ base: 'https://api.example', register: 'vim-2012', uuid: '1.6' });
    await vi.waitFor(() => {
      expect(shadowText(first)).toContain('International System of Quantities');
    });
    expect(sessionStorage.getItem(cacheKey('https://api.example', 'vim-2012', '1.6'))).not.toBeNull();

    const second = await createElement({ base: 'https://api.example', register: 'vim-2012', uuid: '1.6' });
    await vi.waitFor(() => {
      expect(shadowText(second)).toContain('International System of Quantities');
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('renders from a pre-seeded cache without any network call', async () => {
    sessionStorage.setItem(
      cacheKey('https://api.example', 'vim-2012', '1.6'),
      JSON.stringify(VIM_1_6),
    );
    const fetchMock = stubFetch([]);
    const el = await createElement({ base: 'https://api.example', register: 'vim-2012', uuid: '1.6' });
    await vi.waitFor(() => {
      expect(shadowText(el)).toContain('International System of Quantities');
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('re-fetches when the uuid attribute changes', async () => {
    const fetchMock = stubFetch([
      jsonResponse(VIM_1_6),
      jsonResponse({ ...VIM_1_6, uuid: '5.1', identifier: 'measurement standard', designations: { eng: 'measurement standard', fra: 'étalon' } }),
    ]);
    const el = await createElement({ base: 'https://api.example', register: 'vim-2012', uuid: '1.6' });
    await vi.waitFor(() => {
      expect(shadowText(el)).toContain('International System of Quantities');
    });
    el.setAttribute('uuid', '5.1');
    await vi.waitFor(() => {
      expect(el.shadowRoot?.querySelector('[part="designation"]')?.textContent).toBe('measurement standard');
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://api.example/v1/concepts/5.1?register=vim-2012');
  });

  it('re-fetches when the register attribute changes', async () => {
    const fetchMock = stubFetch([jsonResponse(VIM_1_6), jsonResponse(VIM_1_6)]);
    const el = await createElement({ base: 'https://api.example', register: 'vim-2012', uuid: '1.6' });
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    el.setAttribute('register', 'vim-2007');
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://api.example/v1/concepts/1.6?register=vim-2007');
  });

  it('renders network-provided text safely (no HTML injection)', async () => {
    const hostile: ConceptEntry = {
      ...VIM_1_6,
      identifier: '<img src=x onerror="window.__pwned = true">',
      designations: { eng: '<script>window.__pwned = true</script>' },
    };
    stubFetch([jsonResponse(hostile)]);
    const el = await createElement({ base: 'https://api.example', register: 'vim-2012', uuid: '1.6' });
    await vi.waitFor(() => {
      expect(el.shadowRoot?.querySelector('[part="designation"]')?.textContent).toContain('<script>');
    });
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();
    expect(el.shadowRoot?.querySelector('script')).toBeNull();
  });
});
