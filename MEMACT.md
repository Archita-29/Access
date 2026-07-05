# Memact Access

Memact helps you control what apps know about you.

Instead of apps keeping their own profiles of you, you have a single address (like `alice@memact.com`). Apps request permission to read your context or contribute new observations using simple protocols.

## What Access Does

Access acts as the gatekeeper. It is the server that:
- Verifies which apps are allowed to ask for information.
- Manages user consent and scopes.
- Lets apps contribute observations (Context Contribution Protocol, or CCP).
- Lets apps request context (Context Access Protocol, or CAP).

## The Core Protocols

### CAP (Context Access Protocol)
Apps use CAP to request context. The responses include confidence, freshness, and evidence, so apps know how reliable the data is.

### CCP (Context Contribution Protocol)
Apps use CCP to suggest new information. Suggestions include:
- An entry type: `declared_fact` (what you say), `user_verified_fact` (what you confirmed), `app_observation` (what was observed), or `app_assumption` (what was guessed).
- An evidence block explaining where the data came from.
- A category from the Context registry.

All app suggestions stay pending until you review and approve them.

## Provider Independence

Any server can implement these protocols. You can move your address to another provider without losing your approved data.

## Architecture

```
App -> Address -> WebFinger Discovery -> Access
                                           |
                                 Check Permissions
                                           |
                                  Retrieve from Memory
                                           |
                                  Respond via CAP
```

## Spine

```
Access -> Context -> Memory
  ^                   ^
 SDK              Contracts
  |
Notebook (your dashboard)
```

## License

Apache 2.0. The protocol is open and free.
