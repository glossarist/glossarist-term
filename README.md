# glossarist-term

[![CI](https://github.com/glossarist/glossarist-term/actions/workflows/ci.yml/badge.svg)](https://github.com/glossarist/glossarist-term/actions/workflows/ci.yml)

`<glossarist-term>` is an embeddable terminology card web component for
Glossarist registers: drop one script tag and one element on any page — no
framework, no build step on the consumer side — and it fetches a concept from
a Glossarist API deployment and renders it as a self-contained, Shadow-DOM
scoped card with light/dark `prefers-color-scheme` support.

> **Documentation:** <https://www.glossarist.org/docs/software/glossarist-term> — part of the [Glossarist suite](https://www.glossarist.org/docs/software/) (8 products, one concept model).

## Usage

Add the IIFE build (it auto-registers the element) and place a
`<glossarist-term>` tag per card:

```html
<script src="https://cdn.jsdelivr.net/npm/@glossarist/glossarist-term/dist/glossarist-term.iife.js"></script>

<glossarist-term
  base="https://vocab.oimlsmart.org"
  register="vim-2012"
  uuid="1.6"
  lang="eng">
</glossarist-term>
```

(The npm package is not published yet, so until the first release, serve
`dist/glossarist-term.iife.js` from your own origin or a local build — see
below.) Framework-less consumers may prefer the ESM build, which exports the
`GlossaristTerm` class and concept types (`@glossarist/glossarist-term`) and
also auto-registers the element.

## Attributes

| Attribute | Required | Default | Description |
| --- | --- | --- | --- |
| `base` | yes | — | API origin of the Glossarist deployment, e.g. `https://vocab.oimlsmart.org`. No default is assumed — the card refuses to guess a hostname. |
| `register` | yes | — | Register id, e.g. `vim-2012`. |
| `uuid` | yes | — | Concept uuid within that register, e.g. `1.6`. |
| `lang` | no | `eng` | Language used to pick the preferred designation. |

Changing any observed attribute (`base`, `register`, `uuid`, `lang`)
re-fetches and re-renders the card. Fetched concepts are cached in
`sessionStorage` for the browser session. Honest states are rendered for
loading, not-found ("Concept 1.6 not found in register vim-2012.") and
fetch/API failures; missing required attributes render an explanatory error
instead of guessing.

Rendered content: the preferred designation (requested language first,
remaining languages beneath), the concept status badge, the definition when
the register provides one, sources (each urn linked to its bibliography
record, with kind badge and clause), relations, and a footer — "Link back to
the register" — pointing at the deployment's dereferenceable concept IRI
`{base}/id/{register}/concept/{uuid}`.

## Theming

The card inherits its font and size from the host page. Colors are exposed as
CSS custom properties (`--gt-bg`, `--gt-fg`, `--gt-muted`, `--gt-border`,
`--gt-accent`, `--gt-badge-bg`, `--gt-badge-fg`, `--gt-state-fg`); defaults
follow `prefers-color-scheme`. `part` attributes (`card`, `header`, `badge`,
`designation`, `designations`, `definition`, `sources`, `relations`,
`footer`, `back-link`) allow `::part` styling from the light DOM.

## Demo

`index.html` embeds three cards against the live production API
(`vocab.oimlsmart.org` — read-only GETs). Serve the repository root and open
it locally:

```sh
npm run build
npx serve .          # or: python3 -m http.server
# open http://localhost:3000/
```

(The page loads `./dist/glossarist-term.esm.js`, so run the build first.)
A hosted demo page will be linked from here after the first release.

## API and CORS requirements

The card requires the deployment to expose:

- `GET {base}/v1/concepts/{uuid}?register={register}` — the concept entry
  (`designations` map, `sources` with `urn`/`clause`/`kind`, `relations`,
  `status`; the `definition` field is optional and rendered when present).
- `GET {base}/v1/sources/{urn}?register={register}` — only if you want the
  source urn links in the card to resolve; they are rendered as links
  regardless.
- `GET {base}/id/{register}/concept/{uuid}` — the dereferenceable concept
  IRI the footer links to (303 to the canonical artifact on RDF-negotiating
  clients).

CORS must be enabled for all of the above so the card can fetch cross-origin;
the production Glossarist API (e.g. `https://vocab.oimlsmart.org`) already
does. `vocab.oimlsmart.org` serves `GET /v1/concepts/1.6?register=vim-2012`
as a live example.

## Development

```sh
npm install
npm run typecheck
npm test          # vitest + happy-dom; network is stubbed, never real
npm run build     # dist/glossarist-term.d.ts, .esm.js, .iife.js
```

## License

BSD-2-Clause. See [LICENSE](LICENSE).
