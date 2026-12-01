/**
 * Hosting a campaign from the DM's browser: opens the link, applies players' messages through the host rules in
 * @mimicbox/table, sends each audience its own view, and feeds the table display over a same-device channel.
 */
import { newId, srdContent as content } from "@mimicbox/ruleset-dnd5e";
import {
  logChanges,
  shownArt,
  campaignImageIds,
  coDmAudience,
  coDmUpdate,
  coDmView,
  parseCoDmMessage,
  handleCoDmMessage,
  PROTOCOL_VERSION,
  activeMap,
  displayChannelName,
  displayView,
  encodeInvite,
  handlePlayerMessage,
  openLink,
  playerView,
  publicMap,
  sharedImageIds,
  tilePlan,
  LanCodeError,
  startLanHost,
  startLanCoDmHost,
  LAN_CO_DM_PREFIX,
  type CoDmSent,
  type Effect,
  type LanPeer,
  type TableLink,
  soundListeners,
  streamChanges,
} from "@mimicbox/table";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { mixer } from "./mixer";
import { coverTile } from "../lib/mapImages";
import { getCampaign, loadImage, loadTiles, saveCampaign, STUDIO_CHANNEL, type StudioCampaign } from "./store";

export type HostStatus = "starting" | "hosting" | "offline" | "error";

/** Whether the browser thinks it has a network connection, kept up to date. */
function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

export function useHost(initial: StudioCampaign) {
  const [campaign, setCampaignState] = useState(initial);
  const ref = useRef(initial);
  const [status, setStatus] = useState<HostStatus>("starting");
  const online = useOnline();
  const [hostId, setHostId] = useState<string | null>(null);
  const [connected, setConnected] = useState<string[]>([]);
  const connectedRef = useRef(new Set<string>());
  const link = useRef<TableLink | null>(null);
  const display = useRef<BroadcastChannel | null>(null);
  const saveTimer = useRef<number | undefined>(undefined);
  // Map tiles: the DM's originals, covered copies by version, and what each audience already has.
  const originals = useRef(new Map<string, Map<string, string>>());
  const covered = useRef(new Map<string, string>());
  const sent = useRef(new Map<string, Set<string>>());
  const tileQueue = useRef<Promise<void>>(Promise.resolve());

  // Co-DMs (ADR 0009): their own link on their own room, who is connected on it, and this device's identity there.
  const coDmLink = useRef<TableLink | null>(null);
  const coDmConnected = useRef(new Set<string>());
  const [coDmHere, setCoDmHere] = useState<string[]>([]);
  const [coDmHostId, setCoDmHostId] = useState<string | null>(null);

  // Players on the DM's network without internet (ADR 0006), by their local device id.
  const lanPeers = useRef(new Map<string, LanPeer>());
  // Co-DMs on the DM's network without internet, by the identity this host gave each connection. Kept apart from
  // players: their messages only ever reach the co-DM rules, and players' only the player rules.
  const coDmLan = useRef(new Map<string, LanPeer>());
  // What each co-DM's page holds, as last sent, so the next message carries only what changed; and which of them
  // apply changes (newer pages say so in their hello). Forgotten when they join, leave or ask for the whole view.
  const coDmHolds = useRef(new Map<string, CoDmSent>());
  const coDmPatches = useRef(new Set<string>());
  /** A co-DM's connection is new, gone or out of step: forget what was sent, so they get everything again. */
  const forgetCoDm = (id: string) => {
    sent.current.delete(`codm:${id}`);
    coDmHolds.current.delete(id);
  };
  /** Everyone connected on either co-DM path, whether or not they have said hello. */
  const coDmPresent = () => [...coDmConnected.current, ...coDmLan.current.keys()];
  /** Sends to one co-DM, over whichever path they came in on. */
  const coDmSend = useCallback((msg: unknown, id: string) => {
    const lan = coDmLan.current.get(id);
    if (lan) lan.send(msg);
    else coDmLink.current?.send(msg, id);
  }, []);

  // The DM's sound for remote players: off until the DM turns it on, remembered for this campaign on this computer.
  const soundSetting = `mimicbox:send-sound:${initial.id}`;
  const [sendSound, setSendSoundState] = useState(() => localStorage.getItem(soundSetting) === "1");
  const setSendSound = useCallback((on: boolean) => {
    localStorage.setItem(soundSetting, on ? "1" : "0");
    setSendSoundState(on);
  }, [soundSetting]);
  const audible = useSyncExternalStore(mixer.subscribe, mixer.audible);
  // Players the mixed sound is being sent to, on the current link.
  const streamedTo = useRef(new Set<string>());
  const [listeners, setListeners] = useState(0);

  /** Sends to one player, over whichever link they came in on; with no one named, to every player. */
  const sendTo = useCallback((msg: unknown, userId?: string) => {
    if (!userId) {
      link.current?.send(msg);
      for (const p of lanPeers.current.values()) p.send(msg);
      return;
    }
    const lan = lanPeers.current.get(userId);
    if (lan) lan.send(msg);
    else link.current?.send(msg, userId);
  }, []);

  /** Sends each player and the display the handout pictures and map tiles they don't have yet, covered where the fog is. */
  const syncTiles = useCallback(() => {
    tileQueue.current = tileQueue.current.then(async () => {
      // Pictures first: only those of shown handouts and shown world entries, once per audience.
      const audiences = [...[...connectedRef.current].filter((u) => ref.current.members[u]), ...(display.current ? ["display"] : [])];
      // Scene art goes to the display only, and only while it is up.
      const shared = sharedImageIds(ref.current);
      const art = shownArt(ref.current)?.imageId;
      for (const imageId of art && !shared.includes(art) ? [...shared, art] : shared) {
        const key = `image:${imageId}`;
        const to = shared.includes(imageId) ? audiences : audiences.filter((a) => a === "display");
        const waiting = to.filter((a) => !sent.current.get(a)?.has(key));
        if (!waiting.length) continue;
        const data = await loadImage(imageId);
        if (!data) continue;
        const image = { t: "image" as const, v: PROTOCOL_VERSION, id: imageId, data };
        for (const a of waiting) {
          if (a === "display") display.current?.postMessage(image);
          else sendTo(image, a);
          if (!sent.current.has(a)) sent.current.set(a, new Set());
          sent.current.get(a)!.add(key);
        }
      }
      const map = activeMap(ref.current);
      if (!map) return;
      if (!originals.current.has(map.id)) originals.current.set(map.id, await loadTiles(map.id));
      const source = originals.current.get(map.id)!;
      for (const t of publicMap(map, null).tiles) {
        const key = `${map.id}:${t.tx}:${t.ty}:${t.version}`;
        const waiting = audiences.filter((a) => !sent.current.get(a)?.has(key));
        if (!waiting.length) continue;
        let data = covered.current.get(key);
        if (!data) {
          const original = source.get(`${t.tx}:${t.ty}`);
          if (!original) continue;
          data = await coverTile(original, tilePlan(map, t.tx, t.ty).keep);
          covered.current.set(key, data);
        }
        const tile = { t: "tile" as const, v: PROTOCOL_VERSION, mapId: map.id, tx: t.tx, ty: t.ty, version: t.version, data };
        for (const a of waiting) {
          if (a === "display") display.current?.postMessage(tile);
          else sendTo(tile, a);
          if (!sent.current.has(a)) sent.current.set(a, new Set());
          sent.current.get(a)!.add(key);
        }
      }
    }).catch(() => undefined);
  }, []);

  const broadcast = useCallback(() => {
    const c = ref.current;
    const now = connectedRef.current;
    for (const userId of now) {
      if (!c.members[userId]) continue;
      for (const m of playerView(c, now, content, userId)) sendTo(m, userId);
    }
    display.current?.postMessage(displayView(c, now, content));
    syncTiles();
    syncCoDms();
  }, [syncTiles]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Co-DMs get the DM audience: the whole campaign (without keys), every picture the campaign uses and the map in
   * play's own tiles, uncovered, as the DM sees them. Only co-DMs who still have access are sent anything.
   */
  const coDmQueue = useRef<Promise<void>>(Promise.resolve());
  const syncCoDms = useCallback(() => {
    const c = ref.current;
    const audience = coDmAudience(c, coDmPresent());
    if (!audience.length) return void coDmHolds.current.clear();
    for (const id of [...coDmHolds.current.keys()]) if (!audience.includes(id)) coDmHolds.current.delete(id);
    for (const id of audience) {
      const view = coDmView(c, id, connectedRef.current);
      if (!view) continue;
      const { msg, sent: holds } = coDmUpdate(coDmHolds.current.get(id) ?? null, view, coDmPatches.current.has(id));
      coDmHolds.current.set(id, holds);
      if (msg) coDmSend(msg, id);
    }
    coDmQueue.current = coDmQueue.current.then(async () => {
      const cur = ref.current;
      const who = () => coDmAudience(ref.current, coDmPresent());
      for (const imageId of campaignImageIds(cur)) {
        const waiting = who().filter((a) => !sent.current.get(`codm:${a}`)?.has(`image:${imageId}`));
        if (!waiting.length) continue;
        const data = await loadImage(imageId);
        if (!data) continue;
        for (const a of waiting) {
          coDmSend({ t: "image", v: PROTOCOL_VERSION, id: imageId, data }, a);
          if (!sent.current.has(`codm:${a}`)) sent.current.set(`codm:${a}`, new Set());
          sent.current.get(`codm:${a}`)!.add(`image:${imageId}`);
        }
      }
      const map = activeMap(cur);
      if (!map) return;
      if (!originals.current.has(map.id)) originals.current.set(map.id, await loadTiles(map.id));
      for (const [at, data] of originals.current.get(map.id)!) {
        const key = `tile:${map.id}:${at}`;
        const waiting = who().filter((a) => !sent.current.get(`codm:${a}`)?.has(key));
        if (!waiting.length) continue;
        const [tx, ty] = at.split(":").map(Number);
        for (const a of waiting) {
          coDmSend({ t: "tile", v: PROTOCOL_VERSION, mapId: map.id, tx, ty, version: "dm", data }, a);
          if (!sent.current.has(`codm:${a}`)) sent.current.set(`codm:${a}`, new Set());
          sent.current.get(`codm:${a}`)!.add(key);
        }
      }
    }).catch(() => undefined);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Every change to the campaign goes through here: kept in a ref for message handlers, saved shortly after. */
  const setCampaign = useCallback(
    (changed: StudioCampaign, announce = true) => {
      // While a session runs, what players would notice is written to its log.
      const next = logChanges(ref.current, changed, new Date().toISOString()) as StudioCampaign;
      ref.current = next;
      setCampaignState(next);
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => void saveCampaign(ref.current), 300);
      if (announce) broadcast();
    },
    [broadcast],
  );

  const changedConnections = useCallback(() => {
    setConnected([...connectedRef.current]);
    broadcast();
  }, [broadcast]);
  const peerJoined = useCallback(
    (userId: string) => {
      connectedRef.current.add(userId);
      sent.current.delete(userId);
      // A new connection has none of the media of an older one: the sound is sent again.
      streamedTo.current.delete(userId);
      changedConnections();
    },
    [changedConnections],
  );
  const peerLeft = useCallback(
    (userId: string) => {
      connectedRef.current.delete(userId);
      sent.current.delete(userId);
      streamedTo.current.delete(userId);
      changedConnections();
    },
    [changedConnections],
  );
  const received = useCallback(
    (raw: unknown, from: string) => {
      const result = handlePlayerMessage(ref.current, from, raw, content, newId);
      for (const r of result.replies) sendTo(r.msg, r.to);
      if (result.campaign !== ref.current) setCampaign({ ...ref.current, ...result.campaign }, result.changed);
    },
    [sendTo, setCampaign],
  );

  /** A message on the co-DM link: only co-DMs with the current key are listened to (handleCoDmMessage). */
  const receivedFromCoDm = useCallback(
    (raw: unknown, from: string) => {
      const m = parseCoDmMessage(raw);
      if (m?.t === "codm-hello") {
        // A hello starts again: the whole view goes next, as changes only if this page applies them.
        coDmHolds.current.delete(from);
        if (m.patches) coDmPatches.current.add(from);
        else coDmPatches.current.delete(from);
      } else if (m?.t === "codm-resync") {
        // Only a co-DM with access is sent anything (syncCoDms sends to the co-DM audience alone).
        coDmHolds.current.delete(from);
        syncCoDms();
        return;
      }
      const result = handleCoDmMessage(ref.current, from, raw, { content, newId, connected: connectedRef.current });
      for (const r of result.replies) {
        if (r.to === from) coDmSend(r.msg, from);
        else sendTo(r.msg, r.to);
      }
      if (result.campaign !== ref.current) setCampaign({ ...ref.current, ...result.campaign }, result.changed);
    },
    [sendTo, coDmSend, setCampaign, syncCoDms],
  );

  // The co-DM link, open while there is a co-DM invite and this computer is online. A new invite or ending access
  // changes the key: the old link closes, and co-DMs on it are told their access has ended.
  useEffect(() => {
    const invite = campaign.coDmInvite;
    if (!invite || !online) return;
    let cancelled = false;
    void (async () => {
      let l: TableLink;
      try {
        l = await openLink({ room: invite.room, key: invite.key, relays: ref.current.relays });
      } catch {
        return;
      }
      if (cancelled) return void l.leave();
      coDmLink.current = l;
      setCoDmHostId(await l.self());
      const changed = () => setCoDmHere(coDmPresent());
      l.onJoin((id) => {
        coDmConnected.current.add(id);
        forgetCoDm(id);
        changed();
      });
      l.onLeave((id) => {
        coDmConnected.current.delete(id);
        forgetCoDm(id);
        changed();
      });
      l.onMessage((raw, from) => {
        if (coDmLink.current === l) receivedFromCoDm(raw, from);
      });
    })();
    return () => {
      cancelled = true;
      const l = coDmLink.current;
      coDmLink.current = null;
      for (const id of coDmConnected.current) forgetCoDm(id);
      if (l) {
        const denied = { t: "denied", v: PROTOCOL_VERSION, reason: "The DM has ended your co-DM access. Ask them for a new co-DM link to help again." };
        for (const id of coDmConnected.current) l.send(denied, id);
        // Let the message go before the link closes. Nothing else is sent on it: it is no longer the co-DM link.
        window.setTimeout(() => void l.leave(), 1500);
      }
      coDmConnected.current = new Set();
      // Co-DMs on the local network stay connected whether or not this computer is online.
      setCoDmHere(coDmPresent());
      setCoDmHostId(null);
    };
  }, [campaign.coDmInvite?.room, campaign.coDmInvite?.key, online]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Adds a player on this network without internet: returns the code to show them, and a way to finish with
   * their reply. The player then says hello with the campaign key like any other player.
   */
  const startLanPlayer = useCallback(async () => {
    const { code, peer, accept } = await startLanHost(ref.current.name, ref.current.key);
    let accepted = false;
    return {
      code,
      accept: async (reply: string) => {
        const answer = await accept(reply);
        if (!answer.player.startsWith("lan-")) throw new LanCodeError("That reply code is incomplete. Ask the player to join again.");
        accepted = true;
        const id = answer.player;
        // Open first: if the link opened and the player's hello arrived while the reply was being read, onMessage
        // replays it at once, and it must find this connection already known.
        peer.onOpen(() => {
          const old = lanPeers.current.get(id);
          lanPeers.current.set(id, peer);
          old?.close(); // The same device joining again replaces its older connection.
          peerJoined(id);
        });
        peer.onMessage((m) => {
          if (lanPeers.current.get(id) === peer) received(m, id);
        });
        peer.onClose(() => {
          if (lanPeers.current.get(id) !== peer) return;
          lanPeers.current.delete(id);
          peerLeft(id);
        });
        return answer;
      },
      cancel: () => {
        if (!accepted) peer.close();
      },
    };
  }, [received, peerJoined, peerLeft]);

  // A replaced invite link also ends local-network connections: their key no longer works.
  const firstKey = useRef(campaign.key);
  useEffect(() => {
    if (campaign.key === firstKey.current) return;
    firstKey.current = campaign.key;
    for (const p of [...lanPeers.current.values()]) p.close();
  }, [campaign.key]);
  useEffect(() => () => {
    for (const p of lanPeers.current.values()) p.close();
  }, []);

  /**
   * Adds a co-DM on this network without internet (ADR 0009): returns the code to show them, holding the current
   * co-DM key, and a way to finish with their reply. The co-DM then says hello with that key, as online, and only
   * the co-DM rules ever hear this connection. A reply to a code made before co-DM access was ended or replaced is
   * refused.
   */
  const startLanCoDm = useCallback(async () => {
    const invite = ref.current.coDmInvite;
    if (!invite) throw new LanCodeError("Invite a co-DM first, then make a code.");
    const { code, peer, accept } = await startLanCoDmHost(ref.current.name, invite.key, () => ref.current.coDmInvite?.key ?? null);
    let accepted = false;
    return {
      code,
      accept: async (reply: string) => {
        await accept(reply);
        accepted = true;
        // The identity is this host's own, never one from the code: a reply can't stand in for another co-DM.
        const id = `${LAN_CO_DM_PREFIX}${newId()}`;
        const changed = () => setCoDmHere(coDmPresent());
        peer.onOpen(() => {
          coDmLan.current.set(id, peer);
          forgetCoDm(id);
          changed();
        });
        peer.onMessage((m) => {
          if (coDmLan.current.get(id) === peer) receivedFromCoDm(m, id);
        });
        peer.onClose(() => {
          if (coDmLan.current.get(id) !== peer) return;
          coDmLan.current.delete(id);
          forgetCoDm(id);
          changed();
        });
        return { player: id };
      },
      cancel: () => {
        if (!accepted) peer.close();
      },
    };
  }, [receivedFromCoDm]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ending or replacing the co-DM invite ends local co-DM connections too: they are told, then closed.
  const coDmKey = campaign.coDmInvite?.key ?? null;
  const firstCoDmKey = useRef(coDmKey);
  useEffect(() => {
    if (coDmKey === firstCoDmKey.current) return;
    firstCoDmKey.current = coDmKey;
    const peers = [...coDmLan.current.entries()];
    coDmLan.current = new Map();
    for (const [id] of peers) forgetCoDm(id);
    setCoDmHere(coDmPresent());
    const denied = { t: "denied", v: PROTOCOL_VERSION, reason: "The DM has ended your co-DM access. Ask them for a new co-DM code to help again." };
    for (const [, p] of peers) p.send(denied);
    window.setTimeout(() => {
      for (const [, p] of peers) p.close();
    }, 1500);
  }, [coDmKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    for (const p of coDmLan.current.values()) p.close();
  }, []);

  useEffect(() => {
    let cancelled = false;
    // Players on the local network stay connected whether or not this computer is online.
    connectedRef.current = new Set([...lanPeers.current].filter(([, p]) => p.isOpen()).map(([id]) => id));
    setConnected([...connectedRef.current]);
    // With no connection the DM can still prepare: everything saves on this device. Hosting starts when it's back.
    if (!online) {
      setStatus("offline");
      return;
    }
    setStatus("starting");
    void (async () => {
      let l: TableLink;
      try {
        l = await openLink({ room: ref.current.room, key: ref.current.key, relays: ref.current.relays });
      } catch {
        if (!cancelled) setStatus("error");
        return;
      }
      if (cancelled) return void l.leave();
      link.current = l;
      setHostId(await l.self());
      setStatus("hosting");
      l.onJoin(peerJoined);
      l.onLeave(peerLeft);
      l.onMessage(received);
    })();
    return () => {
      cancelled = true;
      const l = link.current;
      link.current = null;
      streamedTo.current = new Set();
      setListeners(0);
      void l?.leave();
    };
    // A new room or key (a replaced invite link) means a new link; coming back online starts hosting again.
  }, [campaign.room, campaign.key, online]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sends the mixed sound to the players who should hear it, and stops it for those who shouldn't: while the DM
  // has it on and something is playing, every connected party member on an internet link gets it, late joiners too.
  useEffect(() => {
    const l = link.current;
    const stream = mixer.stream();
    if (!l?.addStream || !l.removeStream || !stream || status !== "hosting") return;
    const wanted = soundListeners({ enabled: sendSound, audible, connected, members: campaign.members, local: new Set(lanPeers.current.keys()) });
    const { add, remove } = streamChanges(streamedTo.current, wanted);
    // The player is told first, so the sound stops on their side even while the connection renegotiates.
    for (const u of remove) {
      sendTo({ t: "sound", v: PROTOCOL_VERSION, on: false }, u);
      l.removeStream(stream, u);
    }
    for (const u of add) {
      l.addStream(stream, u);
      sendTo({ t: "sound", v: PROTOCOL_VERSION, on: true }, u);
    }
    streamedTo.current = new Set(wanted);
    setListeners(wanted.length);
  }, [sendSound, audible, connected, campaign.members, status]);

  // The table display: read-only, on this device. It asks for the current view when it opens.
  useEffect(() => {
    const ch = new BroadcastChannel(displayChannelName(initial.id));
    display.current = ch;
    ch.onmessage = (e) => {
      if ((e.data as { t?: string })?.t === "display-hello") {
        sent.current.delete("display");
        ch.postMessage(displayView(ref.current, connectedRef.current, content));
        syncTiles();
      }
    };
    return () => {
      display.current = null;
      ch.close();
    };
  }, [initial.id, syncTiles]);

  useEffect(() => () => void saveCampaign(ref.current), []);

  // Another tab copied things into this campaign (Prepare → Campaign → Copy to another campaign): take the saved
  // campaign, so this tab doesn't write its older copy back over them.
  useEffect(() => {
    if (!globalThis.BroadcastChannel) return;
    const channel = new BroadcastChannel(STUDIO_CHANNEL);
    channel.onmessage = (e: MessageEvent<{ t?: string; id?: string }>) => {
      if (e.data?.t !== "campaign-changed" || e.data.id !== ref.current.id) return;
      void getCampaign(ref.current.id).then((saved) => saved && setCampaign({ ...ref.current, ...saved }));
    };
    return () => channel.close();
  }, [setCampaign]);

  const inviteUrl = hostId && status !== "offline"
    ? `${new URL("./", location.href).href}#/join/${encodeInvite({ room: campaign.room, key: campaign.key, host: hostId, campaign: campaign.name, relays: campaign.relays })}`
    : null;

  /** Applies a DM action to the newest campaign state. */
  const update = useCallback((fn: (c: StudioCampaign) => StudioCampaign) => setCampaign(fn(ref.current)), [setCampaign]);

  /** Sends damage, healing or a condition to one player's sheet. Only reaches players who are connected. */
  const sendEffect = useCallback((userId: string, effect: Effect) => {
    if (!connectedRef.current.has(userId)) return false;
    sendTo({ t: "effect", v: PROTOCOL_VERSION, effectId: newId(), effect }, userId);
    return true;
  }, []);

  /** Forget a map's cached tiles, after a new image is saved for it. */
  const forgetTiles = useCallback((mapId: string) => originals.current.delete(mapId), []);

  const remoteSound = { on: sendSound, set: setSendSound, listeners };

  const coDmUrl = coDmHostId && campaign.coDmInvite && status !== "offline"
    ? `${new URL("studio.html", location.href).href}#/co-dm/${encodeInvite({ room: campaign.coDmInvite.room, key: campaign.coDmInvite.key, host: coDmHostId, campaign: campaign.name, relays: campaign.relays, role: "co-dm" })}`
    : null;
  // Co-DMs connected now who still have access.
  const coDmsHere = coDmAudience(campaign, coDmHere);

  return { campaign, update, status, connected, inviteUrl, sendEffect, forgetTiles, startLanPlayer, startLanCoDm, remoteSound, coDmUrl, coDmsHere };
}
