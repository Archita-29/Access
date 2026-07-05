# Memact — Access

Memact is open identity infrastructure.

Users own an identity address — like `alice@memact.com`. Apps never own the user's profile. Apps interact with the user's identity address through open, standardized protocols.

## What Access Does

Access is the **reference implementation of a Memact identity provider**. It is the front door to a user's identity context.

Access enforces:
- **Who** can request context (app authentication and registration)
- **What** context an app can see (scope and permission enforcement)
- **How** apps contribute observations (Context Contribution Protocol — CCP)
- **How** apps request context (Context Access Protocol — CAP)
- **How** users correct their context (Context Rectification Protocol — CRP)

## The Three Protocols

### CAP — Context Access Protocol
Apps request user context through CAP. Responses include confidence scores, decay status, evidence counts, and entry types — so apps understand the quality of the context they receive.

### CCP — Context Contribution Protocol
Apps contribute observations to a user's identity context through CCP. Contributions include:
- An `entry_type` (`declared_fact`, `user_verified_fact`, `app_observation`, `app_assumption`)
- An `evidence` block with source, confidence, and description
- A category from the Context category registry

All contributions are pending until the user reviews and approves them.

### CRP — Context Rectification Protocol
Users initiate corrections to their identity context through CRP. User-initiated corrections have the highest trust level and do not require additional approval.

## Provider Independence

Access is a reference implementation — not the only implementation. Any server that correctly implements CAP, CCP, and CRP can act as an identity provider. Users can migrate their identity address from one provider to another without losing their approved context.

## Architecture

```
App → [identity address] → WebFinger Discovery → Access
                                                   ↓
                                         Permission Check (scope, consent)
                                                   ↓
                             Context (categories) ← Memory (approved context)
                                                   ↓
                                         CAP Response (with confidence, decay)
```

## Spine

```
Access → Context → Memory
   ↑                 ↑
  SDK             Contracts
   ↓
Notebook (user governance)
```

## License

Apache 2.0. The protocol is more important than any single implementation.
