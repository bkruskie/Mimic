# ADR 0007: Linking a player's second device by swapping characters directly

Date: 2026-11-28. Status: accepted.

## Context

A player's characters live in the vault on one device. Phase 2 asks for a second device, such as a phone and a laptop, holding the same characters, with no accounts and no servers (ADR 0003, ADR 0004). Export and import files already move characters, but they're clumsy for something done often. Two connection paths already exist: public signalling rooms for play across networks (ADR 0004), and QR codes that swap WebRTC descriptions on one network with no internet (ADR 0006).

## Decision

- "Link another device" on the vault screen. One device shows a code (`MB-LINK1.`, compressed JSON like ADR 0006's codes, as a QR code and as text); the other reads it.
- The code holds a local-network WebRTC offer and a fresh 128-bit key. When the first device is online it also waits in a signalling room named from a hash of that key, and the code carries its identity there (and any self-run relay).
- The reading device tries both paths at once. Online, it joins the room and connects with no reply. It also makes a reply code for the local path; with no internet, the first device reads that reply and the two connect on the same Wi-Fi with no STUN or relay.
- Only the two devices that swapped codes can talk: signalling is encrypted with the key, the reader listens only to the identity in the code, the first device takes only the first device that proves it holds the key, and every message carries the key. On the local path, reading the reply binds the two certificates, as in ADR 0006.
- Each device sends its whole vault in the vault backup format, and checks what it receives exactly as it checks an imported backup file: newer formats and schema versions are refused with a message to update the app, and a character that fails the checks is listed and skipped.
- Merging is a pure function (`mergeDocuments`): characters are matched by id and the copy with the later `updatedAt` wins. Each device shows what was added, updated, kept because it was newer, and already the same. A replaced older copy goes to Deleted characters, so nothing is lost silently.
- A link is a one-off swap, not continuous sync. The player links again after playing on the other device.

## Consequences

- No account and no server: a phone and a laptop on different networks link through the public relays; on one Wi-Fi with no internet they link with two codes.
- Deleting a character on one device doesn't delete it on the other; the next link brings it back. Deletions could be carried later as dated tombstones.
- The newer copy wins whole: if both devices changed the same character since the last link, the older change is in Deleted characters rather than merged field by field.
- Portraits travel inside the character, so a vault with many large portraits takes longer to swap. Both paths split large messages, so a vault of a few megabytes still goes in one swap.
