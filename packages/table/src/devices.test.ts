import { describe, expect, it } from "vitest";
import { decodeDeviceCode, encodeDeviceCode, encodeLanCode, LanCodeError, parseDeviceMessage, linkRoom, type DeviceOffer } from "./index.js";

const SDP = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=fingerprint:sha-256 AB:CD\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n" + "a=candidate:1 1 udp 2113937151 abc.local 54321 typ host\r\n".repeat(3);

describe("device-linking codes", () => {
  it("round-trip, with and without the online room", async () => {
    const online: DeviceOffer = { k: "link-offer", sdp: SDP, key: "k".repeat(32), room: true, host: "h".repeat(60), relays: ["ws://127.0.0.1:9"] };
    const code = await encodeDeviceCode(online);
    expect(code.startsWith("MB-LINK1.")).toBe(true);
    expect(code.length).toBeLessThan(1400);
    expect(await decodeDeviceCode(`Link: ${code}`, "offer")).toEqual(online);
    const offline = await encodeDeviceCode({ k: "link-offer", sdp: SDP, key: "k" });
    expect(await decodeDeviceCode(offline, "offer")).toEqual({ k: "link-offer", sdp: SDP, key: "k" });
    expect(await decodeDeviceCode(await encodeDeviceCode({ k: "link-answer", sdp: SDP }), "answer")).toEqual({ k: "link-answer", sdp: SDP });
  });

  it("say plainly what's wrong", async () => {
    const offer = await encodeDeviceCode({ k: "link-offer", sdp: SDP, key: "k" });
    await expect(decodeDeviceCode(offer, "answer")).rejects.toThrow(/not a reply/);
    await expect(decodeDeviceCode(await encodeDeviceCode({ k: "link-answer", sdp: SDP }), "offer")).rejects.toThrow(/reply code/);
    await expect(decodeDeviceCode(await encodeLanCode({ k: "offer", sdp: SDP, campaign: "C", key: "k" }), "offer")).rejects.toThrow(/joining a DM's game/);
    await expect(decodeDeviceCode("hello", "offer")).rejects.toBeInstanceOf(LanCodeError);
    await expect(decodeDeviceCode(offer.slice(0, -12) + "AAAAAAAAAAAA", "offer")).rejects.toThrow(/damaged|incomplete/);
    await expect(decodeDeviceCode(await encodeDeviceCode({ k: "link-offer", sdp: "not sdp", key: "k" }), "offer")).rejects.toThrow(/damaged/);
    // A room without the device that made it can't be trusted.
    await expect(decodeDeviceCode(await encodeDeviceCode({ k: "link-offer", sdp: SDP, key: "k", room: true }), "offer")).rejects.toThrow(/incomplete/);
  });

  it("name the room from the key, the same way on both devices", async () => {
    expect(await linkRoom("abc")).toBe(await linkRoom("abc"));
    expect(await linkRoom("abc")).not.toBe(await linkRoom("abd"));
    expect(await linkRoom("abc")).toMatch(/^[0-9a-f]{32}$/);
    expect(await linkRoom("abc")).not.toContain("abc");
  });

  it("drop relay addresses that aren't WebSocket addresses", async () => {
    const code = await encodeDeviceCode({ k: "link-offer", sdp: SDP, key: "k", room: true, host: "h", relays: ["javascript:alert(1)", "wss://relay.example"] });
    expect((await decodeDeviceCode(code, "offer")).relays).toEqual(["wss://relay.example"]);
  });
});

describe("device-linking messages", () => {
  it("are heard only with the shared key", () => {
    expect(parseDeviceMessage({ t: "vault", v: 1, key: "k", backup: { characters: [] } }, "k")).toEqual({ t: "vault", v: 1, key: "k", backup: { characters: [] } });
    expect(parseDeviceMessage({ t: "got", v: 1, key: "k" }, "k")).toEqual({ t: "got", v: 1, key: "k" });
    expect(parseDeviceMessage({ t: "vault", v: 1, key: "other", backup: {} }, "k")).toBeNull();
    expect(parseDeviceMessage({ t: "vault", v: 1, key: "k" }, "k")).toBeNull();
    expect(parseDeviceMessage({ t: "hello", v: 1, key: "k" }, "k")).toBeNull();
    expect(parseDeviceMessage("vault", "k")).toBeNull();
  });
});
