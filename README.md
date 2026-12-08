# BFit Member · BANA Beta

BANA connects the BFit Member programme, daily schedule, conversations, and personal data in one application.

## Run locally

Use Node.js 22.13 or newer.

```sh
npm ci
npm run dev
```

Open [BFit Member](http://localhost:3000). Register a local account and finish onboarding to create your first programme. Guest mode shows sample data stored in the current browser.

Copy `.env.example` to `.env.local` when you need configuration. With no AI provider configured, the authenticated application uses the same scheduling and safety rules with local Vietnamese intent recognition. To use an LLM, configure either the HTTPS adapter or the OpenAI Responses API on the server. Each member controls whether BFit can send their messages and a limited scheduling context to that provider.

## Verify

```sh
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

The browser suite starts the production build on a local port and uses a fresh SQLite database. To use an installed Chromium browser, set `BFIT_TEST_BROWSER` to its executable path.

- [Architecture, TimeLife and API contracts](docs/bana-beta.md)
- [Feature matrix, verification and operational checklist](docs/bana-quality.md)
