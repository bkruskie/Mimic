import { describe, expect, it } from "vitest";
import { DEFAULT_HEARING, PROTOCOL_VERSION as v, parseHostMessage, readHearing, soundListeners, streamChanges } from "./index.js";

const members = { alice: {}, bob: {}, "lan-carol": {} };
const base = { enabled: true, audible: true, connected: ["bob", "alice", "lan-carol", "stranger"], members, local: new Set(["lan-carol"]) };

describe("who hears the DM's sound", () => {
  it("is every connected party member on an internet link", () => {
    expect(soundListeners(base)).toEqual(["alice", "bob"]);
  });

  it("is nobody while the DM hasn't chosen to send it, or nothing is playing", () => {
    expect(soundListeners({ ...base, enabled: false })).toEqual([]);
    expect(soundListeners({ ...base, audible: false })).toEqual([]);
  });

  it("leaves out devices the DM hasn't let in, and players on the local-network link", () => {
    expect(soundListeners(base)).not.toContain("stranger");
    expect(soundListeners(base)).not.toContain("lan-carol");
    expect(soundListeners({ ...base, members: {} })).toEqual([]);
  });

  it("changes only what differs", () => {
    expect(streamChanges([], ["alice", "bob"])).toEqual({ add: ["alice", "bob"], remove: [] });
    expect(streamChanges(new Set(["alice", "bob"]), ["bob", "dan"])).toEqual({ add: ["dan"], remove: ["alice"] });
    expect(streamChanges(["alice"], ["alice"])).toEqual({ add: [], remove: [] });
    expect(streamChanges(["alice", "bob"], [])).toEqual({ add: [], remove: ["alice", "bob"] });
  });
});

describe("a player's sound settings", () => {
  it("start muted, so nothing plays until the player taps", () => {
    expect(readHearing(null)).toEqual(DEFAULT_HEARING);
    expect(DEFAULT_HEARING.hear).toBe(false);
  });

  it("are read back from storage", () => {
    expect(readHearing(JSON.stringify({ hear: true, volume: 0.4 }))).toEqual({ hear: true, volume: 0.4 });
    expect(readHearing({ hear: false, volume: 0 })).toEqual({ hear: false, volume: 0 });
  });

  it("survive damaged or odd values", () => {
    expect(readHearing("{not json")).toEqual(DEFAULT_HEARING);
    expect(readHearing({ hear: "yes", volume: 7 })).toEqual({ hear: false, volume: 1 });
    expect(readHearing({ hear: true, volume: -1 })).toEqual({ hear: true, volume: 0 });
    expect(readHearing({ hear: true, volume: Number.NaN })).toEqual({ hear: true, volume: DEFAULT_HEARING.volume });
    expect(readHearing(42)).toEqual(DEFAULT_HEARING);
  });
});

describe("the DM saying whether they send sound", () => {
  it("is a yes or a no, and nothing else", () => {
    expect(parseHostMessage({ t: "sound", v, on: true })).toEqual({ t: "sound", v, on: true });
    expect(parseHostMessage({ t: "sound", v, on: false })).toEqual({ t: "sound", v, on: false });
    expect(parseHostMessage({ t: "sound", v, on: "yes" })).toBeNull();
    expect(parseHostMessage({ t: "sound", v })).toBeNull();
  });
});
