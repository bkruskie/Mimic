# ADR 0008: Remote players hear the DM's sound as one live audio stream

Date: 2026-11-29. Status: accepted.

## Context

Ambient sound (Phase 7) plays the DM's own files from the DM's computer. Players at the table hear it through the room's speakers; remote players heard nothing. Sound files can be tens of megabytes, they may be music the DM has no right to pass on, and the studio already promises that they stay on the DM's computer and out of backups.

## Decision

- The DM's page mixes every playing sound with the Web Audio API: each file plays through its own gain (volume, fades) into one master gain (All sound), which goes to the speakers and into a `MediaStreamAudioDestinationNode`.
- When the DM turns on "Play for remote players too" (off by default, remembered per campaign on the DM's computer), that one stream is sent as a WebRTC audio track over the existing link (Trystero's `addStream`, targeted at each player's connection). It is sent only to connected party members, only while something plays, and stops when sound stops or the switch goes off. A player who joins late gets it at once and hears what is playing now.
- Players accept a stream only from the DM's device identity named in the invite, as with messages. Nothing plays until the player taps "Tap to hear the DM's sound", which is also the tap browsers need before a page may play sound. The choice and a volume of their own are kept on the device.
- One small message tells each player when the DM starts or stops sending to them (`{ t: "sound", on }`, added Nov 29, 2026). The audio track alone was slow to say so: it ends only once the link has renegotiated, which can take seconds on a busy device, so a stopped sound's control could linger. The player's control shows only while the track is live and the DM's last word was yes; with a host from before this message, the track alone decides. Nothing else about what players receive changes.

## Consequences

- Sound files never leave the DM's computer; players receive only what is audible, encoded by the browser (Opus).
- Each remote player costs the DM upload bandwidth, roughly that of a voice call. With many remote players on a slow connection the DM may prefer to leave it off.
- The local-network link (ADR 0006) is a single data channel set up by QR codes; adding a track would need another offer and answer, so those players don't hear the sound. The studio says so.
- The table display on the DM's computer needs nothing: it shares the speakers.
- Because the DM's sound now always runs through Web Audio, fades are gain ramps rather than timed volume steps. Reduced motion still makes them immediate.
- Some browsers ignore a page's volume for streams (Safari on iPhone and iPad), so the player's slider may have no effect there; the device's own volume still works.
