/**
 * Linking a player's second device (ADR 0007). One device shows a code; the other reads it. The code holds a
 * local-network WebRTC offer (ADR 0006), and, when the first device is online, a private signalling room with its
 * key and the first device's identity (ADR 0004). The reading device tries both at once: through the room it
 * connects across networks with no reply needed; on the same Wi-Fi with no internet, it shows a reply code that the
 * first device reads. Either way the characters go device to device over one encrypted connection.
 */
import { LanCodeError, answerLanOffer, codeFrom, isSdp, openLanOffer, packCode, unpackCode, type LanPeer } from "./lan.js";
import { openLink, type TableLink } from "./link.js";
import { randomSecret } from "./invite.js";

export const DEVICE_CODE_PREFIX = "MB-LINK1.";
export const DEVICE_PROTOCOL = 1;
const NO_NETWORK = "This device found no network to connect over. Turn on Wi-Fi, then try again.";

export interface DeviceOffer {
  k: "link-offer";
  sdp: string;
  /** The secret both devices prove they hold in every message. */
  key: string;
  /** True when the first device waits in a private signalling room, named from the key (`linkRoom`). */
  room?: boolean;
  /** The first device's identity in that room: the reading device listens to nobody else. */
  host?: string;
  /** WebSocket relays the first device uses instead of the public networks. */
  relays?: string[];
}

export interface DeviceAnswer {
  k: "link-answer";
  sdp: string;
}

export type DeviceMessage = { t: "vault"; v: number; key: string; backup: unknown } | { t: "got"; v: number; key: string };

export type LinkPath = "network" | "internet";

/** The room's name, worked out from the key so the code needn't carry it. Relays see the name, never the key. */
export async function linkRoom(key: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`mimicbox-link:${key}`)));
  return Array.from(hash.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function encodeDeviceCode(payload: DeviceOffer | DeviceAnswer): Promise<string> {
  return packCode(DEVICE_CODE_PREFIX, payload);
}

export function deviceCodeFrom(text: string): string | null {
  return codeFrom(DEVICE_CODE_PREFIX, text);
}

export async function decodeDeviceCode(text: string, expected: "offer"): Promise<DeviceOffer>;
export async function decodeDeviceCode(text: string, expected: "answer"): Promise<DeviceAnswer>;
export async function decodeDeviceCode(text: string, expected: "offer" | "answer"): Promise<DeviceOffer | DeviceAnswer> {
  const code = deviceCodeFrom(text);
  if (!code) {
    if (codeFrom("MB-LAN1.", text)) throw new LanCodeError("That's a code for joining a DM's game. Use Link another device on your other device, and read the code it shows.");
    throw new LanCodeError(expected === "offer" ? "That isn't a code from Link another device. Copy all of the code your other device shows." : "That isn't a reply from your other device. Copy all of the reply it shows.");
  }
  const raw = await unpackCode(DEVICE_CODE_PREFIX, code);
  if (!raw || !isSdp(raw.sdp)) throw new LanCodeError("That code is damaged. Scan it again, or copy all of it.");
  const want = expected === "offer" ? "link-offer" : "link-answer";
  if (raw.k !== want) {
    throw new LanCodeError(expected === "offer" ? "That's the reply code. Read it on the device that showed the first code." : "That's a first code, not a reply. Read the reply your other device shows.");
  }
  if (expected === "answer") return { k: "link-answer", sdp: raw.sdp };
  const str = (v: unknown, max: number) => typeof v === "string" && v.length > 0 && v.length <= max;
  if (!str(raw.key, 100)) throw new LanCodeError("That code is incomplete. Make a new one on your other device.");
  const offer: DeviceOffer = { k: "link-offer", sdp: raw.sdp, key: raw.key as string };
  if (raw.room !== undefined || raw.host !== undefined) {
    if (raw.room !== true || !str(raw.host, 200)) throw new LanCodeError("That code is incomplete. Make a new one on your other device.");
    offer.room = true;
    offer.host = raw.host as string;
    const relays = Array.isArray(raw.relays) ? raw.relays.filter((u): u is string => typeof u === "string" && /^wss?:\/\//.test(u) && u.length <= 300).slice(0, 4) : [];
    if (relays.length) offer.relays = relays;
  }
  return offer;
}

/** Checks a message from the other device. Anything else, or anything without the shared key, is ignored. */
export function parseDeviceMessage(raw: unknown, key: string): DeviceMessage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const m = raw as Record<string, unknown>;
  if (m.key !== key || typeof m.v !== "number") return null;
  if (m.t === "vault" && "backup" in m) return { t: "vault", v: m.v, key, backup: m.backup };
  if (m.t === "got") return { t: "got", v: m.v, key };
  return null;
}

/** A connection to the other device, over whichever paths open. Messages go out on every open path. */
export interface DeviceLink {
  key: string;
  send: (msg: DeviceMessage) => void;
  /** Handlers registered late still hear about paths that already opened and messages that already arrived. */
  onOpen: (handler: (path: LinkPath) => void) => void;
  onMessage: (handler: (msg: DeviceMessage) => void) => void;
  close: () => void;
}

interface Paths {
  key: string;
  lan: LanPeer;
  online: TableLink | null;
  /** Who to send to in the room; null until known. */
  partner: () => string | null;
}

function deviceLink(p: Paths): DeviceLink & { opened: (path: LinkPath) => void; received: (m: DeviceMessage) => void } {
  const opens: LinkPath[] = [];
  const early: DeviceMessage[] = [];
  let openHandler: ((path: LinkPath) => void) | null = null;
  let messageHandler: ((m: DeviceMessage) => void) | null = null;
  let closed = false;
  const link = {
    key: p.key,
    send: (msg: DeviceMessage) => {
      if (closed) return;
      if (p.lan.isOpen()) p.lan.send(msg);
      const to = p.partner();
      if (p.online && to && p.online.connected().includes(to)) p.online.send(msg, to);
    },
    onOpen: (h: (path: LinkPath) => void) => {
      openHandler = h;
      for (const path of opens) h(path);
    },
    onMessage: (h: (m: DeviceMessage) => void) => {
      messageHandler = h;
      for (const m of early.splice(0)) h(m);
    },
    close: () => {
      if (closed) return;
      closed = true;
      p.lan.close();
      void p.online?.leave();
    },
    opened: (path: LinkPath) => {
      if (closed || opens.includes(path)) return;
      opens.push(path);
      openHandler?.(path);
    },
    received: (m: DeviceMessage) => {
      if (closed) return;
      if (messageHandler) messageHandler(m);
      else early.push(m);
    },
  };
  p.lan.onOpen(() => link.opened("network"));
  p.lan.onMessage((raw) => {
    const m = parseDeviceMessage(raw, p.key);
    if (m) link.received(m);
  });
  return link;
}

/**
 * The device that shows the code. Online, it also waits in a private room: the first device there that proves it
 * holds the key becomes the partner, and nobody else is heard.
 */
export async function offerDeviceLink(options: { online: boolean; relays?: string[] }): Promise<DeviceLink & { code: string; internet: boolean; accept: (reply: string) => Promise<void> }> {
  const key = randomSecret();
  const { sdp, peer, accept } = await openLanOffer(NO_NETWORK);
  let online: TableLink | null = null;
  let partner: string | null = null;
  const room = await linkRoom(key);
  if (options.online) {
    try {
      online = await openLink({ room, key, relays: options.relays });
    } catch {
      online = null; // The local-network path still works.
    }
  }
  const link = deviceLink({ key, lan: peer, online, partner: () => partner });
  let host: string | null = null;
  if (online) {
    host = await online.self();
    online.onMessage((raw, from) => {
      if (partner && from !== partner) return;
      const m = parseDeviceMessage(raw, key);
      if (!m) return;
      if (!partner) {
        partner = from;
        link.opened("internet");
      }
      link.received(m);
    });
  }
  const code = await encodeDeviceCode({
    k: "link-offer",
    sdp,
    key,
    ...(online && host ? { room: true, host, ...(options.relays?.length ? { relays: options.relays } : {}) } : {}),
  });
  return {
    ...link,
    code,
    internet: Boolean(online && host),
    accept: async (reply) => {
      const answer = await decodeDeviceCode(reply, "answer");
      if (!(await accept(answer.sdp))) throw new LanCodeError("That reply doesn't match the code on this screen. On the other device, read this screen's code again.");
    },
  };
}

/** The device that reads the code: joins the room when it can, and makes a reply for the no-internet path. */
export async function answerDeviceLink(code: string, options: { online: boolean }): Promise<DeviceLink & { reply: string; internet: boolean }> {
  const offer = await decodeDeviceCode(code, "offer");
  const { sdp, peer } = await answerLanOffer(offer.sdp, NO_NETWORK);
  let online: TableLink | null = null;
  if (options.online && offer.room && offer.host) {
    try {
      online = await openLink({ room: await linkRoom(offer.key), key: offer.key, relays: offer.relays });
    } catch {
      online = null;
    }
  }
  const host = offer.host ?? null;
  const link = deviceLink({ key: offer.key, lan: peer, online, partner: () => host });
  if (online && host) {
    online.onMessage((raw, from) => {
      if (from !== host) return; // Only the device that made the code.
      const m = parseDeviceMessage(raw, offer.key);
      if (m) link.received(m);
    });
    const joined = () => link.opened("internet");
    online.onJoin((id) => id === host && joined());
    if (online.connected().includes(host)) joined();
  }
  return { ...link, reply: await encodeDeviceCode({ k: "link-answer", sdp }), internet: Boolean(online) };
}
