/**
 * The player's connection to a DM's game. One character at a time can sit at a table. The connection is remembered
 * on this device, so the sheet rejoins after a reload. Messages are only accepted from the DM's device identity
 * named in the invite; anything else in the room is ignored.
 */
import type { Character } from "@mimicbox/ruleset-dnd5e";
import {
  PROTOCOL_VERSION,
  applyEffect,
  LAN_HOST,
  decodeInvite,
  describeEffect,
  encodeInvite,
  joinLan,
  lanLink,
  openLink,
  parseHostMessage,
  readHearing,
  type HearingSettings,
  type Invite,
  type PartyMember,
  type PlayerMessage,
  type PublicCombat,
  type PublicMap,
  type PublicWorldEntry,
  type Effect,
  type PublicHandout,
  type SharedRoll,
  type TableLink,
  type TemplatePlacement,
  type DrawingShape,
  type Point,
  isPublicTemplate,
  isPublicDrawing,
  isPublicPing,
  isPublicChatLine,
  type PublicChatLine,
} from "@mimicbox/table";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { newId } from "@mimicbox/ruleset-dnd5e";
import type { RollSentTo } from "@mimicbox/local-store";
import { content, summaryFor, useApp } from "./state";

export type TableStatus = "idle" | "connecting" | "waiting" | "connected" | "denied" | "error";

/** Who a player's rolls go to in a game: everyone at the table, the DM only, or nobody (kept on this device). */
export type RollAudience = RollSentTo;
export const ROLL_AUDIENCES: readonly RollAudience[] = ["everyone", "dm", "self"];
const ROLL_AUDIENCE_SETTING = "mimicbox:roll-audience";

const readStoredAudience = (): RollAudience => {
  try {
    const v = localStorage.getItem(ROLL_AUDIENCE_SETTING);
    return ROLL_AUDIENCES.includes(v as RollAudience) ? (v as RollAudience) : "everyone";
  } catch {
    return "everyone";
  }
};

export interface Seat {
  code: string;
  characterId: string;
  playerName: string;
  /** Joined on the DM's network without internet (ADR 0006): the link can't reopen by itself. */
  lan?: boolean;
}

interface TableState {
  seat: Seat | null;
  invite: Invite | null;
  status: TableStatus;
  /** Why the DM turned the player away, or what went wrong. */
  problem: string | null;
  party: PartyMember[];
  rolls: SharedRoll[];
  /** Handouts the DM has shown to the party. */
  handouts: PublicHandout[];
  /** Pictures for shown handouts and world entries, by image id, as they arrive. */
  pictures: Record<string, string>;
  /** The fight in progress, as players see it. */
  combat: PublicCombat | null;
  /** This device's identity in the game, from the DM's welcome. */
  memberId: string | null;
  /** World notes the DM has revealed. */
  world: PublicWorldEntry[];
  /** The table's lines and veils, and whether the X-card is on. */
  safety: { lines: string; veils: string; xcard: boolean } | null;
  /** The time in the game world, when the DM shows it: "Day 3, 2:05 pm (afternoon)". */
  clock: string | null;
  /** Taps the X-card: the DM's side is told someone did, never who. */
  xcard: () => void;
  /** The table chat as this player may read it. */
  chat: PublicChatLine[];
  /** Says something in the table chat: to everyone (to null), or whispered (to the DM alone with []). */
  say: (text: string, to: string[] | null, emote: boolean) => void;
  /** The map in play, and the tiles received for it so far. */
  map: PublicMap | null;
  mapTiles: { tx: number; ty: number; url: string }[];
  moveToken: (tokenId: string, x: number, y: number) => void;
  /** Opens or closes a door next to this player's token. */
  toggleDoor: (x: number, y: number) => void;
  /** Places an area template on the map in play, for everyone to see; the DM's answer brings it. */
  placeTemplate: (t: TemplatePlacement) => void;
  /** Takes one of this player's own templates off the map. */
  removeTemplate: (id: string) => void;
  /** Draws a line or puts a note on the map in play, for everyone to see. */
  draw: (d: DrawingShape) => void;
  /** Takes one of this player's own drawings off, or with null, all of them. */
  removeDrawing: (id: string | null) => void;
  /** Points everyone at a spot on the map for a moment. */
  pingMap: (p: Point) => void;
  join: (seat: Seat) => Promise<void>;
  /** Joins on the DM's network from the DM's code; returns the reply code to show the DM. */
  joinOnNetwork: (dmCode: string, characterId: string, playerName: string) => Promise<string>;
  leave: () => Promise<void>;
  shareCharacter: (c: Character) => void;
  /** Who this player's rolls go to; kept on this device until they change it. */
  rollAudience: RollAudience;
  setRollAudience: (a: RollAudience) => void;
  /** Whether the DM's app keeps DM-only rolls: null until it says, false for an app from before them. */
  privateRolls: boolean | null;
  /** Where a roll made now goes: "dm" becomes "self" when the DM's app can't keep it private. */
  rollGoesTo: () => RollAudience;
  /** Sends a roll to the table or the DM, as `to` says; a roll for "self" is never sent. */
  shareRoll: (roll: Omit<Extract<PlayerMessage, { t: "roll" }>["roll"], "visibility">, to: RollAudience) => void;
  /** The open sheet takes the DM's effects itself, so they land in its own state. */
  setEffectHandler: (handler: ((e: Effect) => void) | null) => void;
  /** The DM's ambient sound, when the DM sends it to remote players. */
  dmSound: DmSound;
}

export interface DmSound {
  /** The DM is sending sound now. */
  live: boolean;
  /** It is playing on this device. */
  hearing: boolean;
  volume: number;
  /** Starts it: call from a tap, which browsers need before a page may play sound. */
  hear: () => void;
  mute: () => void;
  setVolume: (v: number) => void;
}

const TableContext = createContext<TableState | null>(null);
const SEAT_SETTING = "tableSeat";
/** The player's choice about the DM's sound, kept on this device. */
const HEARING_SETTING = "mimicbox:dm-sound";

const readStoredHearing = (): HearingSettings => {
  try {
    return readHearing(localStorage.getItem(HEARING_SETTING));
  } catch {
    return readHearing(null);
  }
};

/** Whether a stream from the DM still carries a live audio track. */
const hasAudio = (s: MediaStream | null) => !!s && s.getAudioTracks().some((t) => t.readyState === "live");

type Command = Extract<PlayerMessage, { commandId: string }>;

export function TableProvider({ children }: { children: ReactNode }) {
  const { vault, toast } = useApp();
  const [handouts, setHandouts] = useState<PublicHandout[]>([]);
  const [pictures, setPictures] = useState<Record<string, string>>({});
  const [combat, setCombat] = useState<PublicCombat | null>(null);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [map, setMap] = useState<PublicMap | null>(null);
  const [world, setWorld] = useState<PublicWorldEntry[]>([]);
  const [chat, setChat] = useState<PublicChatLine[]>([]);
  const [safety, setSafety] = useState<{ lines: string; veils: string; xcard: boolean } | null>(null);
  const [clock, setClock] = useState<string | null>(null);
  const knownWorld = useRef<Set<string> | null>(null);
  // A handout or picture the DM hides again takes the picture with it.
  useEffect(() => {
    const used = new Set([...handouts.flatMap((h) => [h.imageId, ...(h.pages ?? [])]), ...world.map((e) => e.imageId)]);
    setPictures((prev) => {
      const keep = Object.entries(prev).filter(([id]) => used.has(id));
      return keep.length === Object.keys(prev).length ? prev : Object.fromEntries(keep);
    });
  }, [handouts, world]);
  const [tileStore, setTileStore] = useState<Map<string, string>>(new Map());
  const effectHandler = useRef<((e: Effect) => void) | null>(null);
  const appliedEffects = useRef(new Set<string>());
  const setEffectHandler = useCallback((h: ((e: Effect) => void) | null) => {
    effectHandler.current = h;
  }, []);
  // Handouts already seen on this connection, so only new reveals are announced.
  const knownHandouts = useRef<Set<string> | null>(null);
  const [seat, setSeat] = useState<Seat | null>(null);
  const [status, setStatus] = useState<TableStatus>("idle");
  const [problem, setProblem] = useState<string | null>(null);
  const [party, setParty] = useState<PartyMember[]>([]);
  const [rolls, setRolls] = useState<SharedRoll[]>([]);
  const [rollAudience, setAudienceState] = useState<RollAudience>(readStoredAudience);
  const setRollAudience = useCallback((a: RollAudience) => {
    setAudienceState(a);
    try {
      localStorage.setItem(ROLL_AUDIENCE_SETTING, a);
    } catch {
      /* Private browsing can refuse storage; the choice lasts until the page closes. */
    }
  }, []);
  // What the DM's app said in its welcome about DM-only rolls; a ref too, for the outbox.
  const [privateRolls, setPrivateRolls] = useState<boolean | null>(null);
  const privateRollsRef = useRef<boolean | null>(null);
  // The DM's sound: the stream as it arrives, and this player's choice about it.
  const [dmStream, setDmStream] = useState<MediaStream | null>(null);
  const [trackLive, setTrackLive] = useState(false);
  // What the DM last said about sending sound: null until they say anything (a host from before this message), when
  // the audio track alone decides.
  const [soundOffered, setSoundOffered] = useState<boolean | null>(null);
  const soundLive = trackLive && soundOffered !== false;
  const [hearing, setHearing] = useState<HearingSettings>(readStoredHearing);
  const [playingSound, setPlayingSound] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const link = useRef<TableLink | null>(null);
  // A local-network link for a seat; it outlives re-renders, because it can't be reopened without the DM.
  const lanSeat = useRef<{ code: string; link: TableLink } | null>(null);
  const welcomed = useRef(false);
  // Commands wait here until the DM confirms them, and are sent again after a reconnect. The DM's app
  // recognises a command it has already applied, so nothing happens twice.
  const outbox = useRef<Command[]>([]);
  const invite = useMemo(() => {
    try {
      return seat ? decodeInvite(seat.code) : null;
    } catch {
      return null;
    }
  }, [seat]);

  const flushOutbox = useCallback(() => {
    if (!link.current || !invite || !welcomed.current) return;
    for (const cmd of outbox.current) link.current.send(cmd, invite.host);
  }, [invite]);

  const enqueue = useCallback(
    (cmd: Command) => {
      // Only the newest copy of the character matters.
      if (cmd.t === "character") outbox.current = outbox.current.filter((c) => c.t !== "character");
      outbox.current.push(cmd);
      if (link.current && invite && welcomed.current) link.current.send(cmd, invite.host);
    },
    [invite],
  );

  // Restore the seat this device had.
  useEffect(() => {
    if (!vault) return;
    void vault.getSetting<Seat>(SEAT_SETTING).then((s) => s && setSeat(s));
  }, [vault]);

  // Open the link whenever there is a seat.
  useEffect(() => {
    if (!seat || !invite || !vault) return;
    let cancelled = false;
    welcomed.current = false;
    // A new seat may be another DM's app: ask again whether it keeps DM-only rolls.
    privateRollsRef.current = null;
    setPrivateRolls(null);
    knownHandouts.current = null;
    knownWorld.current = null;
    setStatus("connecting");
    setProblem(null);
    const hello = () => link.current?.send({ t: "hello", v: PROTOCOL_VERSION, invite: invite.key, playerName: seat.playerName }, invite.host);
    // Say hello again until the DM answers: a message sent the instant a link opens can be lost (seen with Chrome's
    // local-network links), and the DM's app treats a repeated hello as the same player.
    const retry = window.setInterval(() => {
      if (!cancelled && !welcomed.current && link.current?.connected().includes(invite.host)) hello();
    }, 2000);
    void (async () => {
      let l: TableLink;
      if (seat.lan) {
        const held = lanSeat.current?.code === seat.code ? lanSeat.current.link : null;
        if (!held) {
          setStatus("error");
          setProblem("You played on the DM's network without internet. To reconnect, ask the DM for a new code and scan it in Join a game.");
          return;
        }
        l = held;
      } else try {
        l = await openLink({ room: invite.room, key: invite.key, relays: invite.relays });
      } catch {
        if (!cancelled) {
          setStatus("error");
          setProblem("Couldn't start the connection. Check you're online, then try again.");
        }
        return;
      }
      if (cancelled) return void l.leave();
      link.current = l;
      setStatus("waiting");
      l.onJoin((userId) => !cancelled && userId === invite.host && hello());
      l.onLeave((userId) => {
        if (cancelled || userId !== invite.host) return;
        welcomed.current = false;
        setStatus("waiting");
        setDmStream(null);
        setSoundOffered(null);
      });
      // Only the DM's own device can send sound; anyone else's stream is ignored.
      l.onStream?.((stream, from) => !cancelled && from === invite.host && setDmStream(stream));
      l.onMessage((raw, from) => {
        if (cancelled || from !== invite.host) return; // Only the DM named in the invite speaks for the game.
        const m = parseHostMessage(raw);
        if (!m) return;
        if (m.t === "welcome") {
          welcomed.current = true;
          privateRollsRef.current = m.privateRolls === true;
          setPrivateRolls(m.privateRolls === true);
          // An older DM's app would show a DM-only roll to everyone: those waiting to go stay on this device.
          if (!m.privateRolls) outbox.current = outbox.current.filter((c) => !(c.t === "roll" && c.roll.visibility === "dm"));
          setMemberId(m.memberId);
          setStatus("connected");
          setProblem(null);
          // Bring the newest copy of the character, then resend anything the DM hasn't confirmed.
          void vault.get<Character>(seat.characterId).then((e) => {
            if (e) outbox.current = [...outbox.current.filter((c) => c.t !== "character"), { t: "character", v: PROTOCOL_VERSION, commandId: newId(), character: e.doc }];
            flushOutbox();
          });
        } else if (m.t === "denied") {
          setStatus("denied");
          setProblem(m.reason);
        } else if (m.t === "party") setParty(m.members);
        else if (m.t === "rolls") setRolls(m.rolls);
        else if (m.t === "combat") setCombat(m.combat);
        else if (m.t === "chat") setChat(m.lines.filter(isPublicChatLine));
        else if (m.t === "safety") setSafety({ lines: m.lines, veils: m.veils, xcard: m.xcard });
        else if (m.t === "clock") setClock(m.text);
        else if (m.t === "sound") setSoundOffered(m.on);
        else if (m.t === "world") {
          const fresh = m.entries.filter((e) => knownWorld.current && !knownWorld.current.has(e.id));
          knownWorld.current = new Set(m.entries.map((e) => e.id));
          setWorld(m.entries);
          if (fresh.length) toast(fresh.length === 1 ? `New in your journal: ${fresh[0]!.title}` : `${fresh.length} new journal entries`);
        }
        else if (m.t === "map") {
          // Templates are drawn from their numbers: any that aren't well formed are left out.
          setMap(m.map && { ...m.map, templates: (m.map.templates ?? []).filter(isPublicTemplate), drawings: (m.map.drawings ?? []).filter(isPublicDrawing), pings: (m.map.pings ?? []).filter(isPublicPing) });
          // Keep only tiles of the current versions; older ones show squares that have changed.
          const keep = new Set((m.map?.tiles ?? []).map((t) => `${m.map!.id}:${t.tx}:${t.ty}:${t.version}`));
          setTileStore((prev) => new Map([...prev].filter(([k]) => keep.has(k))));
        } else if (m.t === "image") setPictures((prev) => ({ ...prev, [m.id]: m.data }));
        else if (m.t === "tile") setTileStore((prev) => new Map(prev).set(`${m.mapId}:${m.tx}:${m.ty}:${m.version}`, m.data));
        else if (m.t === "effect") {
          if (appliedEffects.current.has(m.effectId)) return;
          appliedEffects.current.add(m.effectId);
          toast(describeEffect(m.effect));
          if (effectHandler.current) effectHandler.current(m.effect);
          else {
            // The sheet isn't open: change the vault copy and send the DM the result.
            void vault.get<Character>(seat.characterId).then(async (entry) => {
              if (!entry) return;
              const next = applyEffect(entry.doc, content, m.effect);
              await vault.put(next, summaryFor(next));
              outbox.current = [...outbox.current.filter((c) => c.t !== "character"), { t: "character", v: PROTOCOL_VERSION, commandId: newId(), character: next }];
              flushOutbox();
            });
          }
        }
        else if (m.t === "handouts") {
          const fresh = m.handouts.filter((h) => knownHandouts.current && !knownHandouts.current.has(h.id));
          knownHandouts.current = new Set(m.handouts.map((h) => h.id));
          setHandouts(m.handouts);
          if (fresh.length) toast(fresh.length === 1 ? `New handout: ${fresh[0]!.title}` : `${fresh.length} new handouts`);
        }
        else if (m.t === "ack") outbox.current = outbox.current.filter((c) => c.commandId !== m.commandId);
      });
      if (l.connected().includes(invite.host)) hello();
    })();
    return () => {
      cancelled = true;
      window.clearInterval(retry);
      welcomed.current = false;
      setDmStream(null);
      setSoundOffered(null);
      const l = link.current;
      link.current = null;
      if (l && l !== lanSeat.current?.link) void l.leave();
    };
  }, [seat, invite, vault, flushOutbox, toast]);

  const join = useCallback(
    async (next: Seat) => {
      if (lanSeat.current && lanSeat.current.code !== next.code) {
        void lanSeat.current.link.leave();
        lanSeat.current = null;
      }
      outbox.current = [];
      setParty([]);
      setRolls([]);
      setHandouts([]);
      setPictures({});
      setCombat(null);
      setMap(null);
      setWorld([]);
      setChat([]);
      setTileStore(new Map());
      await vault?.setSetting(SEAT_SETTING, next);
      setSeat(next);
    },
    [vault],
  );

  const joinOnNetwork = useCallback(
    async (dmCode: string, characterId: string, playerName: string) => {
      if (!vault) throw new Error("This device's storage isn't ready yet. Try again in a moment.");
      let lanId = await vault.getSetting<string>("lanId");
      if (!lanId) {
        lanId = `lan-${newId()}`;
        await vault.setSetting("lanId", lanId);
      }
      const { offer, reply, peer } = await joinLan(dmCode, lanId);
      const code = encodeInvite({ room: "lan", key: offer.key, host: LAN_HOST, campaign: offer.campaign });
      // Close an older local link only after the new one exists, then sit down with the new one.
      const old = lanSeat.current;
      lanSeat.current = { code, link: lanLink(peer, lanId) };
      if (old && old.link !== lanSeat.current.link) void old.link.leave();
      await join({ code, characterId, playerName, lan: true });
      return reply;
    },
    [vault, join],
  );

  const leave = useCallback(async () => {
    void lanSeat.current?.link.leave();
    lanSeat.current = null;
    outbox.current = [];
    await vault?.setSetting(SEAT_SETTING, null);
    setSeat(null);
    setStatus("idle");
    setParty([]);
    setRolls([]);
    setHandouts([]);
    setPictures({});
    setCombat(null);
    setMap(null);
    setWorld([]);
    setChat([]);
    setTileStore(new Map());
  }, [vault]);

  const shareCharacter = useCallback(
    (c: Character) => {
      if (seat && c.id === seat.characterId) enqueue({ t: "character", v: PROTOCOL_VERSION, commandId: newId(), character: c });
    },
    [seat, enqueue],
  );

  const rollGoesTo = useCallback((): RollAudience => (rollAudience === "dm" && privateRolls === false ? "self" : rollAudience), [rollAudience, privateRolls]);

  const shareRoll = useCallback(
    (roll: Omit<Extract<PlayerMessage, { t: "roll" }>["roll"], "visibility">, to: RollAudience) => {
      // An initiative roll during a fight takes this character's place in the order, wherever the roll itself goes:
      // the turn order shows everyone the total anyway, and a player left out of it can't play their turn.
      const mine = combat?.order.find((c) => c.memberId === memberId);
      if (/^Initiative\b/.test(roll.label) && mine && mine.initiative === null) enqueue({ t: "initiative", v: PROTOCOL_VERSION, commandId: newId(), total: roll.total });
      // Just me: the roll itself leaves this device in no form.
      if (to === "self" || (to === "dm" && privateRollsRef.current === false)) return;
      enqueue({ t: "roll", v: PROTOCOL_VERSION, commandId: newId(), roll: { ...roll, visibility: to === "dm" ? "dm" : "public" } });
    },
    [enqueue, combat, memberId],
  );

  const mapTiles = useMemo(
    () =>
      (map?.tiles ?? []).flatMap((t) => {
        const url = tileStore.get(`${map!.id}:${t.tx}:${t.ty}:${t.version}`);
        return url ? [{ tx: t.tx, ty: t.ty, url }] : [];
      }),
    [map, tileStore],
  );

  const moveToken = useCallback(
    (tokenId: string, x: number, y: number) => {
      // Move it here at once; the DM's answer confirms it or puts it back.
      setMap((m) => (m ? { ...m, tokens: m.tokens.map((t) => (t.id === tokenId ? { ...t, x, y } : t)) } : m));
      enqueue({ t: "move", v: PROTOCOL_VERSION, commandId: newId(), tokenId, x, y });
    },
    [enqueue],
  );

  const toggleDoor = useCallback((x: number, y: number) => enqueue({ t: "door", v: PROTOCOL_VERSION, commandId: newId(), x, y }), [enqueue]);
  const placeTemplate = useCallback((template: TemplatePlacement) => enqueue({ t: "template", v: PROTOCOL_VERSION, commandId: newId(), template }), [enqueue]);
  const removeTemplate = useCallback(
    (id: string) => {
      // Off the map here at once; the DM's answer confirms it.
      setMap((m) => (m ? { ...m, templates: (m.templates ?? []).filter((t) => t.id !== id) } : m));
      enqueue({ t: "template-remove", v: PROTOCOL_VERSION, commandId: newId(), id });
    },
    [enqueue],
  );

  const draw = useCallback((drawing: DrawingShape) => enqueue({ t: "draw", v: PROTOCOL_VERSION, commandId: newId(), drawing }), [enqueue]);
  const removeDrawing = useCallback(
    (id: string | null) => {
      setMap((m) => (m ? { ...m, drawings: (m.drawings ?? []).filter((d) => (id === null ? !d.mine : d.id !== id)) } : m));
      enqueue({ t: "draw-remove", v: PROTOCOL_VERSION, commandId: newId(), id });
    },
    [enqueue],
  );
  const xcard = useCallback(() => enqueue({ t: "xcard", v: PROTOCOL_VERSION, commandId: newId() }), [enqueue]);
  const say = useCallback((text: string, to: string[] | null, emote: boolean) => enqueue({ t: "chat", v: PROTOCOL_VERSION, commandId: newId(), text, to, emote }), [enqueue]);
  const pingMap = useCallback((p: Point) => enqueue({ t: "ping", v: PROTOCOL_VERSION, commandId: newId(), x: p.x, y: p.y }), [enqueue]);

  // Follow the DM's stream as its track comes and goes (the DM stops all sound, or turns sending off).
  useEffect(() => {
    const follow = () => setTrackLive(hasAudio(dmStream));
    follow();
    if (!dmStream) return;
    const tracks = new Set<MediaStreamTrack>();
    const watch = () => {
      for (const t of dmStream.getAudioTracks()) if (!tracks.has(t)) {
        tracks.add(t);
        t.addEventListener("ended", follow);
      }
      follow();
    };
    watch();
    dmStream.addEventListener("addtrack", watch);
    dmStream.addEventListener("removetrack", follow);
    return () => {
      dmStream.removeEventListener("addtrack", watch);
      dmStream.removeEventListener("removetrack", follow);
      for (const t of tracks) t.removeEventListener("ended", follow);
    };
  }, [dmStream]);

  const saveHearing = useCallback((next: HearingSettings) => {
    setHearing(next);
    try {
      localStorage.setItem(HEARING_SETTING, JSON.stringify(next));
    } catch {
      // Storage is full or blocked: the choice lasts until the page closes.
    }
  }, []);

  // Play the DM's sound only while it is live and the player chose to hear it. A browser that wants a tap first
  // refuses, and the control asks for one again; nothing plays unasked.
  useEffect(() => {
    const el = audio.current;
    if (!el) return;
    el.volume = hearing.volume;
    if (!soundLive || !hearing.hear || !dmStream) {
      el.pause();
      el.srcObject = null;
      setPlayingSound(false);
      return;
    }
    if (el.srcObject !== dmStream) el.srcObject = dmStream;
    let current = true;
    el.play().then(
      () => current && setPlayingSound(true),
      () => current && setPlayingSound(false),
    );
    return () => {
      current = false;
    };
  }, [soundLive, hearing.hear, dmStream]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (audio.current) audio.current.volume = hearing.volume;
  }, [hearing.volume]);

  const dmSound = useMemo<DmSound>(
    () => ({
      live: soundLive,
      hearing: soundLive && hearing.hear && playingSound,
      volume: hearing.volume,
      hear: () => {
        const el = audio.current;
        // Start playing inside the tap itself, which is what lets the browser allow it.
        if (el && dmStream) {
          el.srcObject = dmStream;
          el.volume = hearing.volume;
          void el.play().then(() => setPlayingSound(true), () => setPlayingSound(false));
        }
        saveHearing({ ...hearing, hear: true });
      },
      mute: () => saveHearing({ ...hearing, hear: false }),
      setVolume: (volume: number) => saveHearing({ ...hearing, volume }),
    }),
    [soundLive, hearing, playingSound, dmStream, saveHearing],
  );

  const value = useMemo<TableState>(
    () => ({ seat, invite, status, problem, party, rolls, handouts, pictures, combat, memberId, world, chat, say, safety, clock, xcard, map, mapTiles, moveToken, toggleDoor, placeTemplate, removeTemplate, draw, removeDrawing, pingMap, join, joinOnNetwork, leave, shareCharacter, rollAudience, setRollAudience, privateRolls, rollGoesTo, shareRoll, setEffectHandler, dmSound }),
    [seat, invite, status, problem, party, rolls, handouts, pictures, combat, memberId, world, chat, say, safety, clock, xcard, map, mapTiles, moveToken, toggleDoor, placeTemplate, removeTemplate, draw, removeDrawing, pingMap, join, joinOnNetwork, leave, shareCharacter, rollAudience, setRollAudience, privateRolls, rollGoesTo, shareRoll, setEffectHandler, dmSound],
  );
  return (
    <TableContext.Provider value={value}>
      {children}
      {/* The DM's sound plays here, whichever screen is open. It has no controls of its own: see DmSoundControl. */}
      <audio ref={audio} data-dm-sound hidden />
    </TableContext.Provider>
  );
}

export function useTable(): TableState {
  const ctx = useContext(TableContext);
  if (!ctx) throw new Error("useTable must be used inside TableProvider.");
  return ctx;
}

/** Reads an invite code from a pasted link or a bare code. */
export function inviteCodeFrom(text: string): string {
  const t = text.trim();
  const m = /#\/join\/([\w-]+)/.exec(t);
  return m ? m[1]! : t;
}
