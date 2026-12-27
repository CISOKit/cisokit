# Contributing

CISOKit Self-Hosted Edition is source-available under the PolyForm Shield License 1.0.0. **We are not accepting outside code contributions yet.** Please open an issue to report a bug or suggest a change. By opening an issue you agree we may use your suggestion without obligation to you.

## Contributor terms (once contributions open)

Outside code contributions stay paused until the operating entity identified in [NOTICE](NOTICE) is confirmed. When they open, they will be accepted only on these terms, so the project can ship your work in every CISOKit edition:

1. **Origin.** You certify the [Developer Certificate of Origin 1.1](https://developercertificate.org/) for each commit by signing it off (`git commit -s`).
2. **License to us.** You keep the copyright in your contribution. You grant the legal entity named in [NOTICE](NOTICE) and the people who receive software from it a perpetual, worldwide, non-exclusive, royalty-free, irrevocable license to use, reproduce, modify, prepare derivative works of, distribute, sublicense and relicense your contribution under any terms, including in CISOKit Cloud and in future versions of CISOKit under other licenses.
3. **Patents.** You grant the same parties a matching patent license for any patent claims you can license that your contribution necessarily infringes, alone or combined with CISOKit.
4. **Authority.** You confirm you have the right to make these grants. If your employer has rights in your work, you have its permission.
5. **No obligation.** We may decline or remove any contribution. Contributions are provided as is.

A DCO sign-off alone is not enough. The explicit license grant in item 2 is also required. For questions about these terms, see the [licensing contact](LICENSE_FAQ.md).

## Before you open a change (maintainers)

```powershell
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
npm run lint
```

Changes that touch the API, Docker or Terraform also need `docker compose build api` and `node scripts/selfhost-e2e.mjs`, which runs against two disposable stacks with synthetic data.

## Rules

- Server code decides access. Add a test in `selfhost/*.test.mjs` for every new role rule, SCIM path or record kind.
- New record kinds and fields go in `selfhost/model.mjs`. Never rename an existing field key; exports depend on them.
- Every new table needs row level security enabled and forced with the tenant policy. `npm run lint` checks this.
- No secrets, `.env` files, real customer data or production scoring weights in the repository.
- UI copy is practical and plain: no em or en dashes, no hype words. Use CISOKit as the only product name.
- Keep dependencies minimal. Pin images by digest and commit the lockfile.

## Security issues

Follow [SECURITY.md](SECURITY.md). Do not file public issues for vulnerabilities.
