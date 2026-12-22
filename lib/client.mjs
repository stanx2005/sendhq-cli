import process from "node:process";
import { URL } from "node:url";
import { parseArgs } from "node:util";

const help = `Usage:
  sendhq send --from <mailbox> --to <mailbox> --subject <subject> [--text <text>] [--html <html>] [--idempotency-key <key>]
  sendhq status <email-id>
  sendhq diagnose <domain>

Set SENDHQ_API_KEY in your environment. Optionally set SENDHQ_BASE_URL to a different API origin.
`;
/** @satisfies {NonNullable<import("node:util").ParseArgsConfig["options"]>} */
const sendOptions = {
  from: { type: "string" },
  to: { type: "string" },
  subject: { type: "string" },
  text: { type: "string" },
  html: { type: "string" },
  "idempotency-key": { type: "string" },
};
const protocolVersion = "2025-11-25";
const supportedVersions = new Set([protocolVersion, "2025-06-18"]);
const idempotencyPattern = /^[!-+\x2D-~]{1,255}$/;

class CliError extends Error {
  /** @param {string} message @param {number} [exitCode] */
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

/** @param {string[]} argv */
function parseCommand([name, ...args]) {
  if (name === "send") {
    const { values } = parseArgs({ args, options: sendOptions });
    const { from, to, subject, text, html, "idempotency-key": idempotencyKey } = values;
    if (typeof from !== "string" || !from.trim() ||
        typeof to !== "string" || !to.trim() ||
        typeof subject !== "string" || !subject.trim() || !(text || html)) {
      throw new CliError("send requires --from, --to, --subject, and at least one of --text or --html.", 2);
    }
    if (idempotencyKey !== undefined &&
        (typeof idempotencyKey !== "string" || !idempotencyPattern.test(idempotencyKey))) {
      throw new CliError("--idempotency-key must contain 1–255 visible ASCII characters excluding commas.", 2);
    }
    return { name: /** @type {const} */ ("send"), payload: { from, to, subject, text, html }, idempotencyKey };
  }
  if (name === "status" && args.length === 1 && args[0] && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(args[0])) {
    return { name: /** @type {const} */ ("status"), id: args[0] };
  }
  if (name === "diagnose" && args.length === 1 && args[0] && !args[0].startsWith("-")) {
    return { name: /** @type {const} */ ("diagnose"), domain: args[0] };
  }
  throw new CliError("Invalid command or arguments. Run sendhq --help for usage.", 2);
}

/** @param {string | undefined} value */
function parseOrigin(value) {
  try {
    const url = new URL(value ?? "https://app.sendhq.app");
    const loopback = url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol === "https:" || loopback) && url.pathname === "/" &&
        !url.search && !url.hash && !url.username && !url.password) return url.origin;
  } catch {
    // Print one fixed error without including the configured URL.
  }
  throw new CliError("SENDHQ_BASE_URL must be an HTTPS origin or a loopback HTTP origin.", 2);
}

const errorMessages = new Map([
  ["domain_not_found", "The sending domain is unavailable to this account."],
  ["dns_records_unavailable", "Provisioned DNS records are unavailable for this domain."],
  ["domain_not_verified", "Verify your sending domain before sending."],
  ["email_unverified", "Verify your SendHQ.app account email before sending."],
  ["email_not_found", "The email ID is unavailable to this account."],
  ["idempotency_conflict", "This idempotency key was already used for a different send."],
  ["invalid_request", "SendHQ.app rejected the command inputs."],
]);

/** @param {unknown} type @param {"send" | "read"} scope @param {number} [status] */
function apiError(type, scope, status) {
  if (type === "key_missing_scope") return new CliError(`This command requires a ${scope}-scoped SENDHQ_API_KEY.`);
  const message = typeof type === "string" && errorMessages.get(type);
  if (message) return new CliError(message);
  if (status === 401) return new CliError("SendHQ.app rejected SENDHQ_API_KEY.");
  if (status === 402) return new CliError("The current sending allowance cannot cover this request.");
  if (status === 403) return new CliError(`Access denied. Check the account and the key's ${scope} scope.`);
  if (status === 429) return new CliError("SendHQ.app rate limited this request. Try again later.");
  return new CliError(status ? `SendHQ.app request failed (HTTP ${status}).` : "SendHQ.app could not complete this command.");
}

/** @param {unknown} value @returns {Record<string, unknown> | undefined} */
function object(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return /** @type {Record<string, unknown>} */ (value);
  }
}

/** @param {string} origin @param {string} token @param {typeof globalThis.fetch} fetchImpl @param {"send" | "read"} scope */
function apiClient(origin, token, fetchImpl, scope) {
  const signal = globalThis.AbortSignal.timeout(15_000);

  /**
   * @param {string} path
   * @param {{ body?: unknown; headers?: Record<string, string>; notification?: boolean }} [options]
   */
  return async function request(path, { body, headers = {}, notification = false } = {}) {
    let response;
    try {
      response = await fetchImpl(origin + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...headers,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
        signal,
      });
    } catch {
      throw new CliError(signal.aborted ? "SendHQ.app request timed out." : "Could not reach SendHQ.app. Redirects are disabled.");
    }
    if (notification && response.status === 202) return undefined;
    let data;
    try {
      data = await response.json();
    } catch {
      if (signal.aborted) throw new CliError("SendHQ.app request timed out.");
      if (!response.ok) throw apiError(undefined, scope, response.status);
      throw new CliError("SendHQ.app returned an invalid response.");
    }
    if (!response.ok) {
      const error = object(object(data)?.error);
      throw apiError(error?.type ?? object(error?.data)?.type, scope, response.status);
    }
    if (notification) throw new CliError("SendHQ.app did not accept MCP initialization.");
    return data;
  };
}

/** @param {ReturnType<typeof apiClient>} request @param {string} domain */
async function diagnose(request, domain) {
  const headers = { Accept: "application/json, text/event-stream" };
  const init = object(await request("/mcp", { headers, body: {
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion, capabilities: {}, clientInfo: { name: "sendhq-cli", version: "0.2.0" } },
  } }));
  const version = object(init?.result)?.protocolVersion;
  if (init?.jsonrpc !== "2.0" || init.id !== 1 || typeof version !== "string" || !supportedVersions.has(version)) {
    throw new CliError("SendHQ.app did not negotiate a supported MCP version.");
  }
  const negotiated = { ...headers, "MCP-Protocol-Version": version };
  await request("/mcp", { headers: negotiated, notification: true, body: {
    jsonrpc: "2.0", method: "notifications/initialized",
  } });
  const reply = object(await request("/mcp", { headers: negotiated, body: {
    jsonrpc: "2.0", id: 2, method: "tools/call",
    params: { name: "diagnose_domain", arguments: { domain } },
  } }));
  const tool = object(reply?.result);
  const content = Array.isArray(tool?.content) ? object(tool.content[0]) : undefined;
  if (reply?.jsonrpc !== "2.0" || reply.id !== 2 || typeof content?.text !== "string") {
    throw new CliError("SendHQ.app returned an invalid MCP tool response.");
  }
  /** @type {unknown} */
  let result;
  try {
    result = JSON.parse(content.text);
  } catch {
    throw new CliError("SendHQ.app returned invalid diagnosis data.");
  }
  if (tool?.isError) throw apiError(object(object(result)?.error)?.type, "read");
  return result;
}

/**
 * @param {string[]} argv
 * @param {NodeJS.ProcessEnv} env
 * @param {typeof globalThis.fetch} [fetchImpl]
 * @param {{ stdout: { write(chunk: string): unknown }; stderr: { write(chunk: string): unknown } }} [streams]
 */
export async function run(argv, env, fetchImpl = globalThis.fetch, streams = process) {
  if (argv.length === 0 || argv[0] === "help" || argv[0] === "--help") {
    streams.stdout.write(help);
    return 0;
  }

  try {
    let command;
    try {
      command = parseCommand(argv);
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new CliError("Invalid arguments. Run sendhq --help for usage.", 2);
    }
    const token = env.SENDHQ_API_KEY;
    if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) throw new CliError("Set SENDHQ_API_KEY to a SendHQ.app API key.", 2);
    const request = apiClient(parseOrigin(env.SENDHQ_BASE_URL), token, fetchImpl, command.name === "send" ? "send" : "read");
    let result;
    if (command.name === "send") {
      const receipt = object(await request("/api/emails", {
        body: command.payload,
        headers: command.idempotencyKey ? { "Idempotency-Key": command.idempotencyKey } : {},
      }));
      if (typeof receipt?.id !== "string" || receipt.object !== "email") {
        throw new CliError("SendHQ.app returned an invalid send receipt.");
      }
      result = { id: receipt.id, object: receipt.object };
    } else if (command.name === "status") {
      const status = object(await request(`/api/emails/${command.id}`));
      if (typeof status?.id !== "string" || typeof status.status !== "string" || !Array.isArray(status.events)) {
        throw new CliError("SendHQ.app returned an invalid email status response.");
      }
      result = { id: status.id, status: status.status, events: status.events };
    } else {
      result = await diagnose(request, command.domain);
    }
    streams.stdout.write(JSON.stringify(result, null, 2).replaceAll(token, "[redacted]") + "\n");
    return 0;
  } catch (error) {
    streams.stderr.write(`sendhq: ${error instanceof CliError ? error.message : "Unexpected command failure."}\n`);
    return error instanceof CliError ? error.exitCode : 1;
  }
}
