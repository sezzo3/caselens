# CaseLens local bridge

Node 20+ companion for explicitly user-invoked MCP tools and SSH port forwarding. It listens only on `127.0.0.1:8765`; no Chrome instance or external network is needed for the tests.

## Setup

```sh
cd bridge
npm ci
# Copy and edit locally; this file is git-ignored:
cp mcp.json.example mcp.json
# Supply the unpacked extension's 32-character ID (a-p), or use CASELENS_EXTENSION_ID:
printf '%s\n' 'abcdefghijklmnopabcdefghijklmnop' > extension-id.txt
node server.js
```

The first run creates a random 32-byte token and writes `.token` with mode `0600`; generation and rotation never print the secret. Read the owner-only file locally and paste it into CaseLens options. Tokens are sent in each JSON-RPC request **body**, never in the WebSocket URL. To rotate, run `npm run rotate` (or `node server.js --rotate`) in a separate terminal; a running bridge can rotate through its API, which closes all paired sockets for re-pairing. Do not commit `.token`, `extension-id.txt`, `mcp.json`, or `known_hosts.json`.

Only the exact configured `chrome-extension://<extension-id>` Origin is accepted. Requests use `{jsonrpc:'2.0',id,token,method,params}`. Methods are `ping`, `tools/list`, `tools/call`, `mcp/servers/list`, `tunnel/open`, `tunnel/status`, and `tunnel/close`. There is intentionally no WebSocket method for adding, editing, deleting, or reloading MCP servers.

## MCP

Only the local user-edited `mcp.json` defines servers. Each is spawned through the MCP SDK's stdio transport with a scrubbed environment and explicit working directory. Calls have timeouts/cancellation, bounded concurrency, and a 256 KiB result cap enforced by the transport before JSON parsing and again on parsed results. Tool descriptions, arguments, diagnostics, and results are untrusted text: the bridge never executes or logs them as instructions. The WebSocket enforces a 256 KiB frame cap, 512 KiB queued-data cap, JSON depth cap, authentication timeout, 16-connection pre-auth limit, upgrade rate limit, separate auth/global/per-connection token buckets, serialized authentication-failure backoff, and RPC concurrency limits.

## SSH tunnels

`tunnel/open` accepts `{host,port,user,authMode,keyPath,remoteHost,remotePort}` plus per-use credentials. `authMode` is:

- `agent` (preferred): uses `SSH_AUTH_SOCK`; stores no secret.
- `keyfile`: reads `keyPath`; an optional `passphrase` is used in memory only.
- `password`: uses the supplied password in memory only.

The first connection returns `confirmation-required` with an OpenSSH-compatible `SHA256:<base64>` fingerprint **before SSH authentication**. The panel must show that fingerprint and repeat `tunnel/open` with `confirmFingerprint`. Only then is it stored in owner-only `known_hosts.json`. Concurrent opens for the same address are serialized against the stored pin. A changed key is a hard error and is never silently accepted. Forwarding uses SSH `direct-tcpip`; listeners bind to an ephemeral loopback port and allow at most 16 simultaneous forwarded connections. Tunnel opens are abortable and their IDs are reserved before I/O; tunnels close on socket disconnect, token rotation, or bridge shutdown. Passwords, passphrases, tokens, and authenticated payloads are never logged or persisted. The selected remote AI endpoint will receive any page content the user deliberately sends through its tunnel.

**Accepted local-only risk:** the forwarded port has no second application-layer credential. As with `ssh -L`, another process running as a local user that can discover the ephemeral port can use it while the tunnel is up. This is accepted for the loopback-only threat model; loopback binding, short tunnel lifetime, and the 16-connection cap limit exposure. Do not expose the listener on a non-loopback interface or treat the pairing token as authorization for individual forwarded connections.

## Tests

```sh
npm test
```

The tests generate SSH keys and run MCP, SSH, and HTTP mocks entirely on loopback. They cover pairing/Origin checks, token rotation and file permissions, auth timeout/rate limiting, malformed/oversized/deep frames, immutable MCP configuration, echo and output bounds, TOFU confirmation, changed-host-key failure, forwarding/status, and tunnel closure.

## Extension research

CaseLens 0.1.21 uses its own public-index search. No bridge is needed for research unless your selected model itself is reached through an SSH tunnel. The companion is still available for separately enabled MCP and SSH use.
