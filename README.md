# SendHQ.app CLI

Queue transactional email, check its status, and diagnose your enrolled sending
domain from a terminal. The CLI requires Node.js 20 or later. It connects to
[SendHQ.app](https://sendhq.app/) at `https://app.sendhq.app` by default. This checkout contains version `0.2.0`.

## Install from this checkout

```sh
npm install --global .
sendhq --help
```

Set `SENDHQ_API_KEY` in your environment through your shell or secret manager.
Create a scoped key under **Account → API keys** in the [dashboard](https://app.sendhq.app/dashboard/).
The command reads the key from the environment and keeps it out of its output.

## Send an email

Use a key with the `send` scope and replace the example addresses with a sender
at your verified domain and the intended recipient.

```sh
sendhq send --from hello@example.com --to recipient@example.net \
  --subject 'Your receipt' --text 'We received your payment.' \
  --idempotency-key receipt-123
```

Supply `--text`, `--html`, or both. The command prints a JSON receipt with the
email ID after SendHQ.app accepts it. If an attempt ends before you get a receipt,
reuse the key with the same content within 24 hours. Use a fresh key for a new
email. A live key queues real email. A sandbox key records the send without
delivering it or consuming allowance.

## Check a send

```sh
sendhq status 8e244959-bcc2-4eaa-9538-4c0ffcf0cb1d
```

Use a key with the `read` scope. Replace the example UUID with the ID from your
send receipt. Output includes the current status and event history. To check a
sandbox send, use a read-scoped sandbox key.

## Diagnose a domain

```sh
sendhq diagnose example.com
```

Use a live key with the `read` scope. Pass a sending domain enrolled in your
account. The CLI calls the read-only MCP `diagnose_domain` tool and prints the
DNS findings and suggested next step. It does not change your domain or DNS.

## Automation

Success produces JSON on stdout (help produces usage text). Errors go to stderr.
Exit code `0` means success, `1` means a service, network or protocol error, and
`2` means invalid arguments or configuration. An accepted send can still fail
delivery. A successful diagnosis can still report missing DNS records.

For a compatible local test server, set `SENDHQ_BASE_URL` to its loopback HTTP
origin. An HTTPS API origin also works. The CLI refuses redirects and uses a
15-second command deadline without automatic retries.

## Pricing

[Pricing](https://sendhq.app/pricing/) · Trial $0 for 7 days, 2,000 emails/day, no card. Pro $7/month for 25,000 emails. Scale $20/month for 100,000. Metered overage $0.50 per started 1,000. Volume by quote.

## SendHQ repositories

[Website](https://sendhq.app/) · [API docs](https://sendhq.app/docs/) · [SendHQ product](https://github.com/stanx2005/sendhq) · [MCP connection examples](https://github.com/stanx2005/sendhq-mcp) · [Node.js SDK](https://github.com/stanx2005/sendhq-sdk-node) · [Python SDK](https://github.com/stanx2005/sendhq-sdk-python) · [PHP SDK](https://github.com/stanx2005/sendhq-sdk-php)

## License

[MIT](LICENSE).
