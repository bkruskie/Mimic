/**
 * Playing on the DM's network with no internet (ADR 0006). The DM and the player swap WebRTC descriptions through
 * QR codes (or text), then talk over one data channel with no server, STUN or relay. Scanning a code is the
 * authentication: each description carries its device's certificate fingerprint.
 */
import type { TableLink } from "./link.js";

export const LAN_CODE_PREFIX = "MB-LAN1.";
/** The identity players give the host on a local-network link; invites made for local play name it as the host. */
export const LAN_HOST = "lan-host";
/** Browsers limit data channel messages; larger messages are split into frames of this many characters. */
export const FRAME_SIZE = 16000;
const MAX_MESSAGE = 8_000_000;
const GATHER_TIMEOUT_MS = 4000;
const GATHER_MAX_MS = 15000;

export interface LanOffer {
  k: "offer";
  sdp: string;
  campaign: string;
  /** The campaign key, as an invite link carries it: the player says hello with it. */
  key: string;
}

export interface LanAnswer {
  k: "answer";
  sdp: string;
  /** The player's device id for local play, kept by the player app so the same device rejoins as the same member. */
  player: string;
}

/**
 * A co-DM's code from the DM (ADR 0009): its own kind, so a player's join never reads it. It carries the current
 * co-DM key, never the players' campaign key, and the co-DM says `codm-hello` with it like an online co-DM.
 */
export interface LanCoDmOffer {
  k: "codm-offer";
  sdp: string;
  campaign: string;
  key: string;
}

/** A co-DM's reply. It names no device: the DM's host gives each local co-DM connection its own identity. */
export interface LanCoDmAnswer {
  k: "codm-answer";
  sdp: string;
}

export type LanPayload = LanOffer | LanAnswer | LanCoDmOffer | LanCoDmAnswer;
export type LanCodeKind = LanPayload["k"];

/** The identity the DM's host gives a co-DM connected on the local network. Never taken from a code or message. */
export const LAN_CO_DM_PREFIX = "codm-lan-";

export class LanCodeError extends Error {}

const toBase64Url = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64Url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/** Packs a payload as compressed JSON behind a prefix, for a QR code or text. Shared with device-linking codes. */
export async function packCode(prefix: string, payload: unknown): Promise<string> {
  const packed = await pipe(new TextEncoder().encode(JSON.stringify(payload)), new CompressionStream("deflate-raw"));
  return prefix + toBase64Url(packed);
}

/** Finds a code with this prefix inside any text, such as a shared message. */
export function codeFrom(prefix: string, text: string): string | null {
  const m = new RegExp(`${prefix.replace(".", "\\.")}[A-Za-z0-9_-]+`).exec(text);
  return m ? m[0] : null;
}

/** Unpacks a code found by `codeFrom`; null when it is damaged. */
export async function unpackCode(prefix: string, code: string): Promise<Record<string, unknown> | null> {
  try {
    const raw: unknown = JSON.parse(new TextDecoder().decode(await pipe(fromBase64Url(code.slice(prefix.length)), new DecompressionStream("deflate-raw"))));
    return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A WebRTC description as a code carries it: checked for size and shape before the browser sees it. */
export const isSdp = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 20000 && /^v=0\r?\n/.test(v);

export async function encodeLanCode(payload: LanPayload): Promise<string> {
  return packCode(LAN_CODE_PREFIX, payload);
}

/** Finds a code inside any text, such as a shared message. */
export function lanCodeFrom(text: string): string | null {
  return codeFrom(LAN_CODE_PREFIX, text);
}

/** What to say when a code of one kind is read where another is expected. */
function wrongKind(expected: LanCodeKind, got: unknown): string {
  if (got === "codm-offer") return expected === "offer" ? "That's a co-DM code: it doesn't seat a player. Ask the DM for the code under Add a player without internet." : expected === "answer" ? "That's your own co-DM code. Scan the reply code on the player's phone instead." : "That's your own code. Scan the reply code on the co-DM's screen instead.";
  if (got === "codm-answer") return expected === "answer" ? "That's a co-DM's reply. Scan it under Co-DM, in Add a co-DM without internet." : "That's a co-DM's reply code. Scan the code on the DM's screen instead.";
  if (got === "offer") return expected === "codm-offer" ? "That's a player's code: it doesn't make you co-DM. Ask the DM for the code under Co-DM, Add a co-DM without internet." : expected === "answer" ? "That's the DM's own code. Scan the reply code on the player's phone instead." : "That's your own player code. Scan the reply code on the co-DM's screen instead.";
  if (got === "answer") return expected === "codm-answer" ? "That's a player's reply. Scan it under Players, in Add a player without internet." : expected === "offer" ? "That's a player's reply code. Scan the code on the DM's screen instead." : "That's a player's reply code. Scan the co-DM code on the DM's screen instead.";
  return "That code is damaged. Scan it again, or copy all of it.";
}

const notOurs: Record<LanCodeKind, string> = {
  offer: "That isn't a code from a DM's Mimic Box.",
  answer: "That isn't a reply code from a player's Mimic Box.",
  "codm-offer": "That isn't a co-DM code from a DM's Mimic Box.",
  "codm-answer": "That isn't a reply code from a co-DM's Mimic Box.",
};

export async function decodeLanCode(text: string, expected: "offer"): Promise<LanOffer>;
export async function decodeLanCode(text: string, expected: "answer"): Promise<LanAnswer>;
export async function decodeLanCode(text: string, expected: "codm-offer"): Promise<LanCoDmOffer>;
export async function decodeLanCode(text: string, expected: "codm-answer"): Promise<LanCoDmAnswer>;
export async function decodeLanCode(text: string, expected: LanCodeKind): Promise<LanPayload> {
  const code = lanCodeFrom(text);
  if (!code) throw new LanCodeError(notOurs[expected]);
  const raw = await unpackCode(LAN_CODE_PREFIX, code);
  if (!raw) throw new LanCodeError("That code is damaged. Scan it again, or copy all of it.");
  const str = (v: unknown, max: number) => typeof v === "string" && v.length > 0 && v.length <= max;
  if (raw.k !== expected) throw new LanCodeError(wrongKind(expected, raw.k));
  if (!isSdp(raw.sdp)) throw new LanCodeError("That code is damaged. Scan it again, or copy all of it.");
  if (expected === "offer" || expected === "codm-offer") {
    if (!str(raw.campaign, 120) || !str(raw.key, 100)) throw new LanCodeError("That code is incomplete. Ask the DM for a new one.");
    return { k: expected, sdp: raw.sdp as string, campaign: raw.campaign as string, key: raw.key as string };
  }
  if (expected === "codm-answer") return { k: "codm-answer", sdp: raw.sdp as string };
  if (!str(raw.player, 64) || !/^[\w-]+$/.test(raw.player as string)) throw new LanCodeError("That reply code is incomplete. Ask the player to join again.");
  return { k: "answer", sdp: raw.sdp as string, player: raw.player as string };
}

/** Splits a message into frames "id|index|count|part". */
export function splitFrames(text: string, id: string): string[] {
  const count = Math.max(1, Math.ceil(text.length / FRAME_SIZE));
  return Array.from({ length: count }, (_, i) => `${id}|${i}|${count}|${text.slice(i * FRAME_SIZE, (i + 1) * FRAME_SIZE)}`);
}

/** Puts frames back together. Returns the whole message once its last frame arrives; ignores anything malformed. */
export class FrameJoiner {
  private parts = new Map<string, { count: number; got: number; parts: string[] }>();

  push(frame: string): string | null {
    const m = /^([\w-]{1,40})\|(\d{1,4})\|(\d{1,4})\|/.exec(frame);
    if (!m) return null;
    const [head, id, i, n] = m;
    const index = Number(i);
    const count = Number(n);
    if (count < 1 || index >= count || count * FRAME_SIZE > MAX_MESSAGE) return null;
    const body = frame.slice(head.length);
    if (count === 1) return body;
    let entry = this.parts.get(id!);
    if (!entry || entry.count !== count) {
      // One message is assembled at a time per id; a few stale ones are dropped so memory stays bounded.
      if (this.parts.size > 8) this.parts.delete(this.parts.keys().next().value!);
      entry = { count, got: 0, parts: new Array<string>(count) };
      this.parts.set(id!, entry);
    }
    if (entry.parts[index] === undefined) entry.got++;
    entry.parts[index] = body;
    if (entry.got < count) return null;
    this.parts.delete(id!);
    return entry.parts.join("");
  }
}

/** One local-network connection: JSON messages over a framed data channel. */
export interface LanPeer {
  send: (msg: unknown) => void;
  /** Handlers registered after the channel opened, or after messages arrived, still get them. */
  onOpen: (handler: () => void) => void;
  onMessage: (handler: (msg: unknown) => void) => void;
  onClose: (handler: () => void) => void;
  isOpen: () => boolean;
  close: () => void;
}

function framedPeer(pc: RTCPeerConnection, channel: Promise<RTCDataChannel>): LanPeer {
  let ch: RTCDataChannel | null = null;
  let open = false;
  let closed = false;
  let seq = 0;
  const joiner = new FrameJoiner();
  const opens: (() => void)[] = [];
  const closes: (() => void)[] = [];
  let messages: ((m: unknown) => void) | null = null;
  const early: unknown[] = [];
  const finish = () => {
    if (closed) return;
    closed = true;
    open = false;
    for (const h of closes) h();
  };
  void channel.then((c) => {
    ch = c;
    const ready = () => {
      if (open || closed) return;
      open = true;
      for (const h of opens) h();
    };
    if (c.readyState === "open") ready();
    c.onopen = ready;
    c.onclose = finish;
    c.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      const whole = joiner.push(e.data);
      if (whole === null) return;
      let msg: unknown;
      try {
        msg = JSON.parse(whole);
      } catch {
        return;
      }
      if (messages) messages(msg);
      else early.push(msg);
    };
  });
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed" || pc.connectionState === "closed") finish();
  };
  return {
    send: (msg) => {
      if (!ch || ch.readyState !== "open") return;
      for (const f of splitFrames(JSON.stringify(msg), `m${++seq}`)) ch.send(f);
    },
    onOpen: (h) => {
      opens.push(h);
      if (open) h();
    },
    onMessage: (h) => {
      messages = h;
      for (const m of early.splice(0)) h(m);
    },
    onClose: (h) => {
      closes.push(h);
      if (closed) h();
    },
    isOpen: () => open,
    close: () => {
      ch?.close();
      pc.close();
      finish();
    },
  };
}

/**
 * Waits until the browser has listed its network addresses, so the description is complete without trickling.
 * Usually that takes well under a second. After a few seconds a description with at least one address is good
 * enough; one with none could never connect, so that waits longer.
 */
async function gathered(pc: RTCPeerConnection, noNetwork: string): Promise<string> {
  const hasAddress = () => /\r?\na=candidate:/.test(pc.localDescription?.sdp ?? "");
  const started = Date.now();
  while (pc.iceGatheringState !== "complete") {
    const waited = Date.now() - started;
    if ((waited >= GATHER_TIMEOUT_MS && hasAddress()) || waited >= GATHER_MAX_MS) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!hasAddress()) throw new LanCodeError(noNetwork);
  return pc.localDescription!.sdp;
}

/**
 * The side that shows the first code: makes an offer with no ICE servers, so it lists only this device's own
 * network addresses. `accept` finishes with the other device's answer.
 */
export async function openLanOffer(noNetwork: string): Promise<{ sdp: string; peer: LanPeer; accept: (answerSdp: string) => Promise<boolean> }> {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const channel = pc.createDataChannel("mimicbox", { ordered: true });
  const peer = framedPeer(pc, Promise.resolve(channel));
  await pc.setLocalDescription(await pc.createOffer());
  let sdp: string;
  try {
    sdp = await gathered(pc, noNetwork);
  } catch (e) {
    pc.close();
    throw e;
  }
  return {
    sdp,
    peer,
    accept: async (answerSdp) => {
      try {
        await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** The side that reads the first code: answers its offer. The link opens once the first side takes the answer. */
export async function answerLanOffer(offerSdp: string, noNetwork: string): Promise<{ sdp: string; peer: LanPeer }> {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const channel = new Promise<RTCDataChannel>((resolve) => (pc.ondatachannel = (e) => resolve(e.channel)));
  const peer = framedPeer(pc, channel);
  try {
    await pc.setRemoteDescription({ type: "offer", sdp: offerSdp });
  } catch {
    pc.close();
    throw new LanCodeError("That code is damaged. Scan it again, or copy all of it.");
  }
  await pc.setLocalDescription(await pc.createAnswer());
  try {
    return { sdp: await gathered(pc, noNetwork), peer };
  } catch (e) {
    pc.close();
    throw e;
  }
}

const NO_DM_NETWORK = "This device found no network to connect over. Turn on Wi-Fi, join the DM's network, then try again.";

/** The DM's side: makes a code for one player, then connects once the player's reply is given. */
export async function startLanHost(campaign: string, key: string): Promise<{ code: string; peer: LanPeer; accept: (reply: string) => Promise<LanAnswer> }> {
  const { sdp, peer, accept } = await openLanOffer(NO_DM_NETWORK);
  const code = await encodeLanCode({ k: "offer", sdp, campaign, key });
  return {
    code,
    peer,
    accept: async (reply) => {
      const answer = await decodeLanCode(reply, "answer");
      if (!(await accept(answer.sdp))) throw new LanCodeError("That reply doesn't match this code. Ask the player to scan the code on your screen again.");
      return answer;
    },
  };
}

/**
 * The DM's side for a co-DM (ADR 0009): makes a code holding the current co-DM key, then connects once the co-DM's
 * reply is given. `currentKey` is read when the reply arrives: if the co-DM invite was ended or replaced since the
 * code was made, the reply is refused and nothing connects.
 */
export async function startLanCoDmHost(
  campaign: string,
  key: string,
  currentKey: () => string | null,
): Promise<{ code: string; peer: LanPeer; accept: (reply: string) => Promise<LanCoDmAnswer> }> {
  const { sdp, peer, accept } = await openLanOffer(NO_DM_NETWORK);
  const code = await encodeLanCode({ k: "codm-offer", sdp, campaign, key });
  return {
    code,
    peer,
    accept: async (reply) => {
      if (!coDmCodeCurrent(key, currentKey())) throw new LanCodeError(CO_DM_CODE_ENDED);
      const answer = await decodeLanCode(reply, "codm-answer");
      if (!(await accept(answer.sdp))) throw new LanCodeError("That reply doesn't match this code. Ask the co-DM to scan the code on your screen again.");
      return answer;
    },
  };
}

export const CO_DM_CODE_ENDED = "This co-DM code has ended: co-DM access was ended or replaced since it was made. Make a new code.";

/** Whether a local co-DM code made with `key` still works: only while it holds the current co-DM key. */
export function coDmCodeCurrent(key: string, current: string | null | undefined): boolean {
  return typeof current === "string" && current.length > 0 && key === current;
}

/** The co-DM's side: reads the DM's co-DM code and makes the reply. The link opens once the DM scans the reply. */
export async function joinLanCoDm(code: string): Promise<{ offer: LanCoDmOffer; reply: string; peer: LanPeer }> {
  const offer = await decodeLanCode(code, "codm-offer");
  const { sdp, peer } = await answerLanOffer(offer.sdp, NO_DM_NETWORK);
  const reply = await encodeLanCode({ k: "codm-answer", sdp });
  return { offer, reply, peer };
}

/** The player's side: reads the DM's code and makes the reply. The link opens once the DM scans the reply. */
export async function joinLan(code: string, player: string): Promise<{ offer: LanOffer; reply: string; peer: LanPeer }> {
  const offer = await decodeLanCode(code, "offer");
  const { sdp, peer } = await answerLanOffer(offer.sdp, NO_DM_NETWORK);
  const reply = await encodeLanCode({ k: "answer", sdp, player });
  return { offer, reply, peer };
}

/** A player's or co-DM's local-network connection to the DM, as the same TableLink the online path gives. */
export function lanLink(peer: LanPeer, self: string): TableLink {
  return {
    self: async () => self,
    send: (msg) => peer.send(msg),
    onMessage: (h) => peer.onMessage((m) => h(m, LAN_HOST)),
    // Only openings after this call: one that already happened shows in connected().
    onJoin: (h) => {
      if (!peer.isOpen()) peer.onOpen(() => h(LAN_HOST));
    },
    onLeave: (h) => peer.onClose(() => h(LAN_HOST)),
    connected: () => (peer.isOpen() ? [LAN_HOST] : []),
    leave: async () => peer.close(),
  };
}
