/**
 * The co-DM's studio (ADR 0009): someone the DM invited to help run the game from their own computer. The DM's
 * studio stays the host. This page holds only what the DM's host sends it (the DM audience's view) and asks the
 * host to do each play action; nothing is saved on this computer except the co-DM's name.
 */
import { newId } from "@mimicbox/ruleset-dnd5e";
import {
  PROTOCOL_VERSION,
  actingTokenId,
  applyCoDmUpdate,
  campaignTokenConditions,
  memberConditions,
  columns,
  decodeInvite,
  decodeLanCode,
  gridKind,
  InviteError,
  joinLanCoDm,
  LAN_HOST,
  LanCodeError,
  lanLink,
  openLink,
  parseCoDmHostMessage,
  partyVision,
  liveTemplates,
  liveDrawings,
  tokenHealth,
  dmChat,
  livePings,
  tokensInTemplate,
  type TemplateSpec,
  type CoDmCommand,
  type CoDmSent,
  type CoDmView,
  type HostCampaign,
  type Invite,
  type LanCoDmOffer,
  type LanPeer,
  type MapScene,
  type TableLink,
} from "@mimicbox/table";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MapView, type MapTool, type ShownDrawing, type ShownTemplate } from "../components/MapView";
import { DEFAULT_DRAW_STYLE, DrawTools, type DrawStyle } from "../components/DrawTools";
import { TemplateTools } from "../components/TemplateTools";
import { PanelToggle, SidePanel, usePanelLayout, useWideTable } from "../components/SidePanel";
import { BackIcon } from "../lib/icons";
import { PictureSource } from "./pictures";
import { QrCode, QrScanner } from "../components/qr";
import { TumbleHost, tumbleDice } from "../dice3d/tumble";
import { CombatPanel, DmDice, MemberCard, ReadyToReveal } from "./StudioApp";
import { TOOL_ICONS, TOOL_SHORT } from "./MapsPanel";
import { ChatBox } from "../components/ChatBox";
import { XCardAlert } from "./SafetyTools";
import { DiceSyntaxError, describeRoll, roll as rollDice } from "@mimicbox/dice";

const NAME_SETTING = "mimicbox:co-dm-name";

export type CoDmStatus = "connecting" | "waiting" | "connected" | "denied" | "error" | "lost";

/** A co-DM code read from the DM's screen, to join on the DM's network without internet (ADR 0006). */
export interface CoDmLanStart {
  code: string;
  offer: LanCoDmOffer;
}

// The local connection of the co-DM's page, held outside React so a re-render never drops it. The studio closes
// it when the co-DM leaves the page (endLanCoDm).
let heldLan: LanPeer | null = null;
export function endLanCoDm() {
  heldLan?.close();
  heldLan = null;
}

/**
 * The co-DM's link to the DM's host. Only the DM's device named in the invite is listened to. With `lan`, the link
 * is the local-network connection already made by scanning codes, and a dropped connection ends the page's game.
 */
export function useCoDm(invite: Invite, name: string, lan?: TableLink) {
  const [status, setStatus] = useState<CoDmStatus>("connecting");
  const [problem, setProblem] = useState<string | null>(null);
  const [view, setView] = useState<CoDmView | null>(null);
  const [images, setImages] = useState<Record<string, string>>({});
  // The map in play's tiles, uncovered, keyed "mapId:tx:ty".
  const [tiles, setTiles] = useState<Map<string, string>>(new Map());
  const link = useRef<TableLink | null>(null);
  const welcomed = useRef(false);
  // The view as the host last sent it, numbered, so changes apply in order; and when the whole view was last asked for.
  const holds = useRef<CoDmSent | null>(null);
  const askedAt = useRef(0);
  // Commands wait here until the DM's host confirms them, and go again after a reconnect; the host applies each once.
  const outbox = useRef<{ t: "codm"; v: number; commandId: string; command: CoDmCommand }[]>([]);

  useEffect(() => {
    let cancelled = false;
    welcomed.current = false;
    setStatus("connecting");
    holds.current = null;
    const hello = () => link.current?.send({ t: "codm-hello", v: PROTOCOL_VERSION, invite: invite.key, name, patches: true }, invite.host);
    const retry = window.setInterval(() => {
      if (!cancelled && !welcomed.current && link.current?.connected().includes(invite.host)) hello();
    }, 2000);
    void (async () => {
      let l: TableLink;
      try {
        l = lan ?? (await openLink({ room: invite.room, key: invite.key, relays: invite.relays }));
      } catch {
        if (!cancelled) {
          setStatus("error");
          setProblem("Couldn't start the connection. Check this computer is online, then reload the page.");
        }
        return;
      }
      if (cancelled) return void l.leave();
      link.current = l;
      setStatus("waiting");
      l.onJoin((id) => !cancelled && id === invite.host && hello());
      l.onLeave((id) => {
        if (cancelled || id !== invite.host) return;
        welcomed.current = false;
        if (lan) {
          // A local connection doesn't come back by itself (ADR 0006): drop what it sent, and say what to do.
          cancelled = true;
          outbox.current = [];
          holds.current = null;
          setView(null);
          setImages({});
          setTiles(new Map());
          setStatus((s) => (s === "denied" ? s : "lost"));
          setProblem("The connection to the DM's computer dropped. Ask the DM for a new code under Co-DM, Add a co-DM without internet, and scan it again.");
          return;
        }
        setStatus((s) => (s === "denied" ? s : "waiting"));
      });
      l.onMessage((raw, from) => {
        if (cancelled || from !== invite.host) return;
        const m = parseCoDmHostMessage(raw);
        if (!m) return;
        if (m.t === "codm-welcome") {
          welcomed.current = true;
          setStatus("connected");
          setProblem(null);
          for (const cmd of outbox.current) l.send(cmd, invite.host);
        } else if (m.t === "codm-state" || m.t === "codm-patch") {
          const next = applyCoDmUpdate(holds.current, m);
          if (next) {
            holds.current = next;
            askedAt.current = 0;
            setView(next.view);
          } else if (Date.now() - askedAt.current > 2000) {
            // A change out of order or that doesn't fit: ask for the whole view, once until it comes or a while passes.
            askedAt.current = Date.now();
            l.send({ t: "codm-resync", v: PROTOCOL_VERSION }, invite.host);
          }
        }
        else if (m.t === "denied") {
          // Access ended or was never given: drop everything the DM's host sent, and stop listening.
          cancelled = true;
          welcomed.current = false;
          outbox.current = [];
          holds.current = null;
          setView(null);
          setImages({});
          setTiles(new Map());
          setStatus("denied");
          setProblem(m.reason);
          link.current = null;
          void l.leave();
        } else if (m.t === "ack") outbox.current = outbox.current.filter((c) => c.commandId !== m.commandId);
        else if (m.t === "image") setImages((prev) => ({ ...prev, [m.id]: m.data }));
        else if (m.t === "tile") setTiles((prev) => new Map(prev).set(`${m.mapId}:${m.tx}:${m.ty}`, m.data));
      });
      if (l.connected().includes(invite.host)) hello();
    })();
    return () => {
      cancelled = true;
      window.clearInterval(retry);
      const l = link.current;
      link.current = null;
      // A local connection belongs to the page, not this effect: it closes when the co-DM leaves (endLanCoDm).
      if (l !== lan) void l?.leave();
    };
  }, [invite, name, lan]);

  const send = useCallback(
    (command: CoDmCommand) => {
      const msg = { t: "codm" as const, v: PROTOCOL_VERSION, commandId: newId(), command };
      outbox.current.push(msg);
      if (welcomed.current) link.current?.send(msg, invite.host);
    },
    [invite],
  );
  return { status, problem, view, images, tiles, send };
}

/**
 * studio.html#/co-dm/<code>: the co-DM names themselves, then helps run the game. With `lan` (a code read from the
 * DM's screen, studio.html#/co-dm-lan), the co-DM then shows the DM a reply code and connects on the local network.
 */
export function CoDmScreen({ code = "", lan }: { code?: string; lan?: CoDmLanStart }) {
  const invite = useMemo<Invite | string>(() => {
    // On the local network the DM's host is the other end of the connection the codes make.
    if (lan) return { room: "lan", key: lan.offer.key, host: LAN_HOST, campaign: lan.offer.campaign, role: "co-dm" };
    try {
      const i = decodeInvite(code);
      return i.role === "co-dm" ? i : "player";
    } catch (e) {
      return e instanceof InviteError ? e.message : "That co-DM link can't be read. Ask the DM to send it again.";
    }
  }, [code, lan]);
  const [name, setName] = useState(() => localStorage.getItem(NAME_SETTING) ?? "");
  const [joined, setJoined] = useState(false);
  const [local, setLocal] = useState<{ reply: string; link: TableLink; peer: LanPeer } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  if (typeof invite === "string") {
    return (
      <main className="screen empty">
        <h1>{invite === "player" ? "That's a player's invite" : "That co-DM link doesn't work"}</h1>
        <p className="muted">{invite === "player" ? "Players join from their character sheet. Ask the DM for a co-DM link to help run the game." : invite}</p>
        <a className="btn" href="#/">
          See your campaigns
        </a>
      </main>
    );
  }
  if (!joined) {
    return (
      <main className="screen">
        <h1>Help run {invite.campaign}</h1>
        <p className="muted" style={{ maxWidth: "62ch" }}>
          The DM invited you as co-DM. You'll see what they see, secrets included, and run the fight, the map, handouts and secret rolls with them. The campaign stays on the DM's computer, and their studio needs to be open.
          {lan && " You'll connect over this Wi-Fi, with no internet: next you show the DM a reply code."}
        </p>
        <form
          className="row"
          style={{ marginTop: 12 }}
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim() || working) return;
            localStorage.setItem(NAME_SETTING, name.trim());
            if (lan) {
              setProblem(null);
              setWorking(true);
              try {
                const { reply, peer } = await joinLanCoDm(lan.code);
                endLanCoDm();
                heldLan = peer;
                setLocal({ reply, peer, link: lanLink(peer, "co-dm") });
              } catch (err) {
                setProblem(err instanceof LanCodeError ? err.message : "This browser couldn't make a reply. Check Wi-Fi is on, then scan the DM's code again.");
                setWorking(false);
                return;
              }
              setWorking(false);
            }
            setJoined(true);
          }}
        >
          <label className="field" style={{ flex: 1, minWidth: 200, maxWidth: 360 }}>
            <span>Your name</span>
            <input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Sam" />
          </label>
          <button className="btn btn-primary" style={{ alignSelf: "end" }} disabled={!name.trim() || working}>
            {working ? "Making your reply…" : "Join as co-DM"}
          </button>
        </form>
        {problem && <p className="notice">{problem}</p>}
      </main>
    );
  }
  if (local) return <LocalCoDm invite={invite} name={name.trim()} reply={local.reply} link={local.link} peer={local.peer} />;
  return <CoDmTable invite={invite} name={name.trim()} />;
}

/** On the DM's network: the co-DM's reply code, shown until the DM scans it and the connection opens. */
function LocalCoDm({ invite, name, reply, link, peer }: { invite: Invite; name: string; reply: string; link: TableLink; peer: LanPeer }) {
  const [open, setOpen] = useState(() => peer.isOpen());
  const [copied, setCopied] = useState(false);
  useEffect(() => peer.onOpen(() => setOpen(true)), [peer]);
  if (open) return <CoDmTable invite={invite} name={name} lan={link} />;
  return (
    <main className="screen">
      <h1>Show the DM your reply</h1>
      <p className="muted" style={{ maxWidth: "62ch" }}>
        Hold your screen up to the DM's camera, or send them this code. You connect to {invite.campaign} as soon as they scan it, under Co-DM in their studio.
      </p>
      <QrCode text={reply} label="QR code of your reply" level="L" />
      <div className="row" style={{ marginTop: 12, maxWidth: 560 }}>
        <input className="input" readOnly value={reply} aria-label="Your reply" onFocus={(e) => e.currentTarget.select()} style={{ flex: 1, minWidth: 0 }} />
        <button
          className="btn"
          onClick={() =>
            navigator.clipboard?.writeText(reply).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <p className="muted small" role="status">
        Waiting for the DM to scan your reply… If nothing happens within a minute, check you're both on the same Wi-Fi and scan a new code.
      </p>
      <a className="btn btn-quiet" href="#/">
        Cancel
      </a>
    </main>
  );
}

/**
 * On the studio's campaign list: read a co-DM code from the DM's screen, to help run their game on this Wi-Fi with
 * no internet. A player's code is refused here, as a co-DM code is on a player's join screen.
 */
export function CoDmNetworkJoin({ onRead }: { onRead: (start: CoDmLanStart) => void }) {
  const [text, setText] = useState("");
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = async (value: string) => {
    setError(null);
    try {
      const offer = await decodeLanCode(value, "codm-offer");
      setScanning(false);
      onRead({ code: value, offer });
    } catch (e) {
      setError(e instanceof LanCodeError ? e.message : "That code can't be read.");
    }
  };
  return (
    <section className="section panel" aria-label="Help run a game on the DM's network">
      <h2>Help run a game on the DM's network</h2>
      <p className="muted small" style={{ marginTop: 4 }}>
        For a co-DM with no internet. Be on the same Wi-Fi as the DM's computer. In their studio, under Players, they choose Add a co-DM without internet and show you a code.
      </p>
      {scanning ? (
        <QrScanner
          accept={(value) => {
            if (!value.includes("MB-LAN1.")) return false;
            void read(value);
            return true;
          }}
          onClose={() => setScanning(false)}
        />
      ) : (
        <button className="btn" onClick={() => setScanning(true)}>
          Scan the DM's code
        </button>
      )}
      <form
        className="row"
        style={{ marginTop: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          void read(text);
        }}
      >
        <input className="input" style={{ flex: 1, minWidth: 0 }} value={text} onChange={(e) => setText(e.target.value)} aria-label="Co-DM code from the DM" placeholder="Or paste the DM's code" />
        <button className="btn" disabled={!text.trim()}>
          Read the code
        </button>
      </form>
      {error && <p className="error small">{error}</p>}
    </section>
  );
}

function CoDmTable({ invite, name, lan }: { invite: Invite; name: string; lan?: TableLink }) {
  const { status, problem, view, images, tiles, send } = useCoDm(invite, name, lan);
  const wide = useWideTable();
  const [panel, setPanel] = usePanelLayout("mimicbox:co-dm-layout", CO_TABS, { open: true, width: 440, tab: "fight" });

  if (status === "denied" || status === "error" || status === "lost") {
    return (
      <main className="screen empty">
        <h1>{status === "denied" ? `You're no longer co-DM of ${invite.campaign}` : status === "lost" ? "Lost the connection to the DM" : "Couldn't connect"}</h1>
        <p className="muted">{problem}</p>
        <a className="btn" href="#/">
          See your campaigns
        </a>
      </main>
    );
  }
  const game = view?.game;
  const dmName = view?.dmName ?? "the DM";
  const members = game ? Object.values(game.members).sort((a, b) => a.joinedAt.localeCompare(b.joinedAt)) : [];
  const here = new Set(view?.connected ?? []);
  const map = game ? (game.maps ?? []).find((m) => m.id === game.activeMapId) ?? null : null;

  const fightPart = game && (
      <CombatPanel
        combat={game.combat ?? null}
        canStart={members.some((m) => m.character)}
        canPlace={Boolean(map)}
        // The DM's own creatures this campaign already keeps; adding one from the library is the DM's.
        creatures={game.creatures ?? []}
        partyConditions={(id) => memberConditions(game, id)}
        onStart={() => send({ c: "start-combat" })}
        onEnd={() => send({ c: "end-combat" })}
        onNext={() => send({ c: "next-turn" })}
        onPrevious={() => send({ c: "previous-turn" })}
        onAdd={(list, place) => send({ c: "add-combatants", place, list: list.map(({ id: _id, ...f }) => f) })}
        onChange={(id, patch) => send({ c: "combatant", id, ...patch })}
        onCondition={(id, condition, rounds) => send(rounds === false ? { c: "condition", id, condition, on: false } : { c: "condition", id, condition, on: true, rounds })}
        onRemove={(id) => send({ c: "remove-combatant", id })}
        onRoll={({ label, expression, total, breakdown, flag, visibility }) => send({ c: "roll", roll: { label, expression, total, breakdown, visibility, ...(flag ? { flag } : {}) } })}
      />
  );
  const handoutPart = game && (
      <ReadyToReveal handouts={game.handouts ?? []} onReveal={(id, revealed) => send({ c: "handout", id, revealed })} hint={`${dmName} writes handouts; they wait here to be shown.`} hiddenLabel="Only the DMs" />
  );
  const partyPart = game && (
      <section className="section">
        <h2>Party</h2>
        {members.length === 0 && <p className="muted">No one has joined yet.</p>}
        {members.map((m) => (
          <MemberCard
            key={m.userId}
            member={m}
            here={here.has(m.userId)}
            onEffect={(effect) => {
              if (!here.has(m.userId)) return false;
              send({ c: "effect", userId: m.userId, effect });
              return true;
            }}
          />
        ))}
      </section>
  );
  const chatPart = game && (
    <>
      <DmDice onRoll={({ label, expression, total, breakdown, flag, visibility }) => send({ c: "roll", roll: { label, expression, total, breakdown, visibility, ...(flag ? { flag } : {}) } })} secretNote={`Secret rolls go to ${dmName} and other co-DMs only. Players and the table display never receive them.`} />
      <ChatBox
        lines={dmChat(game, { kind: "codm", id: "" })}
        rolls={game.rolls}
        people={members.filter((m) => m.character).map((m) => ({ id: m.userId, label: m.character!.name, names: [m.character!.name, m.playerName] }))}
        dmSide
        npcNames={[...new Set([...(game.creatures ?? []).map((x) => x.name), ...(game.world ?? []).filter((e) => e.kind === "person").map((e) => e.title)])].sort()}
        secretLabel="DMs only"
        macros={game.macros ?? []}
        onSay={(line) => send({ c: "chat", text: line.text, to: line.to, as: line.as ?? null, emote: line.emote ?? false, desc: line.desc ?? false })}
        onRoll={(expression, label, secret) => {
          try {
            const result = rollDice(expression);
            const flag = result.naturalD20 === 20 ? "crit" : result.naturalD20 === 1 ? "fumble" : undefined;
            send({ c: "roll", roll: { label: label || expression, expression, total: result.total, breakdown: describeRoll(result), visibility: secret ? "dm" : "public", ...(flag ? { flag } : {}) } });
            tumbleDice(result);
            return null;
          } catch (e) {
            return e instanceof DiceSyntaxError ? e.message : "That isn't a dice roll.";
          }
        }}
      />
    </>
  );
  const playPanel = game && (
    <>
      {fightPart}
      {handoutPart}
      {partyPart}
      {chatPart}
    </>
  );
  const coTab = panel.tab;
  const tabbedPanel = game && (
    <>
      <div className="row table-panel-tabs play-tabs" role="tablist" aria-label="Play panel">
        {CO_TABS.map((t) => (
          <button key={t} role="tab" id={`co-tab-${t}`} aria-controls={`co-pane-${t}`} className="chip" aria-selected={coTab === t} onClick={() => setPanel((l) => ({ ...l, tab: t }))}>
            {CO_NAMES[t]}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="co-pane-fight" aria-labelledby="co-tab-fight" hidden={coTab !== "fight"}>
        {fightPart}
      </div>
      <div role="tabpanel" id="co-pane-handouts" aria-labelledby="co-tab-handouts" hidden={coTab !== "handouts"}>
        {handoutPart}
      </div>
      <div role="tabpanel" id="co-pane-party" aria-labelledby="co-tab-party" hidden={coTab !== "party"}>
        {partyPart}
      </div>
      <div role="tabpanel" id="co-pane-chat" aria-labelledby="co-tab-chat" hidden={coTab !== "chat"}>
        {chatPart}
      </div>
    </>
  );

  return (
    <PictureSource.Provider value={images}>
      <div className={`studio play${wide && game ? " fill" : ""}`}>
        <TumbleHost />
        <header className="studio-bar">
          <a className="btn btn-quiet table-bar-btn" href="#/" aria-label="Back to your campaigns">
            <BackIcon width={22} height={22} />
          </a>
          <div className="studio-title">
            <h1 className="studio-name">{invite.campaign}</h1>
            <span className="studio-role">{view ? `Co-DM, hosted by ${dmName}` : "Co-DM"}</span>
          </div>
          <span className={`chip studio-players ${status === "connected" ? "hosting" : "starting"}`} role="status">
            {status === "connected" ? `${here.size} of ${members.length} player${members.length === 1 ? "" : "s"} here` : "Connecting…"}
          </span>
          {wide && game && <PanelToggle open={panel.open} onToggle={() => setPanel((l) => ({ ...l, open: !l.open }))} />}
        </header>
        <XCardAlert at={game?.xcardAt} />
        {!game ? (
          <main className="screen empty">
            <h2>{status === "connected" ? "Opening the game…" : `Waiting for the DM of ${invite.campaign}`}</h2>
            <p className="muted">The game appears here once the DM's studio has this campaign open. Keep this page open.</p>
          </main>
        ) : (
          <div className={`studio-play ${wide ? "wide" : ""}`}>
            <main className={`play-map${wide && map ? " with-rail" : ""}`}>
              {map ? (
                <>
                  <h2 className="visually-hidden">{map.name}</h2>
                  <CoDmMap key={map.id} game={game as HostCampaign} map={map} tiles={tiles} send={send} />
                </>
              ) : (
                <div className="play-empty">
                  <h2>No map on the table</h2>
                  <p className="muted">{dmName} chooses which map the players see. It appears here when they show one.</p>
                </div>
              )}
            </main>
            {(wide ? panel.open : true) &&
              (wide ? (
                <SidePanel width={panel.width} onWidth={(width) => setPanel((l) => ({ ...l, width }))} label="Play panel">
                  {tabbedPanel}
                </SidePanel>
              ) : (
                <aside className="play-below" aria-label="Play panel">
                  {playPanel}
                </aside>
              ))}
          </div>
        )}
      </div>
    </PictureSource.Provider>
  );
}

/** A co-DM's Play panel, one tab at a time on a wide screen, as on the DM's own. */
const CO_TABS = ["fight", "handouts", "party", "chat"] as const;
const CO_NAMES: Record<(typeof CO_TABS)[number], string> = { fight: "Fight", handouts: "Handouts", party: "Party", chat: "Chat" };

/** The map in play, for a co-DM: move any token, reveal and hide squares, open and close doors, measure. */
function CoDmMap({ game, map, tiles, send }: { game: HostCampaign; map: MapScene; tiles: Map<string, string>; send: (c: CoDmCommand) => void }) {
  const [tool, setTool] = useState<MapTool>("move");
  const narrow = !useWideTable();
  const kind = gridKind(map);
  const cellWord = kind === "square" ? "squares" : kind === "none" ? "areas" : "hexes";
  const tools: [MapTool, string][] = [
    ["move", "Move tokens"],
    ["reveal", `Reveal ${cellWord}`],
    ["hide", `Hide ${cellWord}`],
    ["door", "Doors"],
    ["measure", "Measure"],
    ["template", "Templates"],
    ["draw", "Draw"],
    ["note", "Notes"],
    ["ping", "Ping"],
  ];
  const [drawStyle, setDrawStyle] = useState<DrawStyle>(DEFAULT_DRAW_STYLE);
  const [noteText, setNoteText] = useState("");
  const [noteHint, setNoteHint] = useState(false);
  const [drawSecret, setDrawSecret] = useState(false);
  const drawings = useMemo((): ShownDrawing[] => liveDrawings(game).map((d) => ({ ...d, label: d.byName, dmOnly: d.dmOnly })), [game]);
  const pings = useMemo(() => livePings(game).map((x) => ({ id: x.id, x: x.x, y: x.y, label: x.byName })), [game]);
  const [templateSpec, setTemplateSpec] = useState<TemplateSpec>({ shape: "sphere", size: 20 });
  const [templateSecret, setTemplateSecret] = useState(false);
  const templates = useMemo(() => liveTemplates(game), [game]);
  const shownTemplates = useMemo((): ShownTemplate[] => templates.map((t) => ({ ...t, label: t.byName, dmOnly: t.dmOnly })), [templates]);
  const revealed = useMemo(() => new Set(map.revealed), [map.revealed]);
  const walls = useMemo(() => new Set(map.walls ?? []), [map.walls]);
  const seen = useMemo(() => (map.dark ? new Set(partyVision(map)) : undefined), [map]);
  // Condition markers: every creature's in the fight, hidden ones too, and the party's.
  const conditions = useMemo(() => campaignTokenConditions(game, map.tokens), [game.combat, game.members, map.tokens]); // eslint-disable-line react-hooks/exhaustive-deps
  const mapTiles = useMemo(
    () =>
      [...tiles]
        .filter(([k]) => k.startsWith(`${map.id}:`))
        .map(([k, url]) => {
          const [, tx, ty] = k.split(":");
          return { tx: Number(tx), ty: Number(ty), url };
        }),
    [tiles, map.id],
  );
  const hint = (
    <>
      <p className="muted small" style={{ margin: 0 }}>
        {
          {
            move: "Drag any token. Players see the move at once.",
            reveal: `Drag across ${cellWord} to show them to players.`,
            hide: `Drag across ${cellWord} to hide them again.`,
            door: "Tap a door to open or close it. The DM places doors when preparing the map.",
            measure: "Drag between two points to measure.",
            template: "",
            draw: "Draw on the map. Everyone at the table sees it until the map stops being shown.",
            note: "Type a note, then tap where it goes on the map.",
            ping: "Tap the map to point everyone there for a moment.",
          }[tool as "move"]
        }
      </p>
    </>
  );
  const options = (
    <>
      {(tool === "draw" || tool === "note") && (
        <DrawTools
          note={tool === "note"}
          style={drawStyle}
          onStyle={setDrawStyle}
          text={noteText}
          onText={(t) => {
            setNoteText(t);
            setNoteHint(false);
          }}
          onClear={drawings.length ? () => send({ c: "draw-remove", mapId: map.id, id: null }) : undefined}
          clearLabel="Clear all drawings"
          secret={{ on: drawSecret, set: setDrawSecret, label: "Only you and the DM" }}
        />
      )}
      {noteHint && tool === "note" && <p className="notice small">Type the note first, then tap where it goes.</p>}
      {tool === "ping" && (
        <button type="button" className="chip" aria-pressed={drawSecret} onClick={() => setDrawSecret(!drawSecret)}>
          Only you and the DM
        </button>
      )}
      {tool === "template" && (
        <TemplateTools
          spec={templateSpec}
          onSpec={setTemplateSpec}
          rows={templates.map((t) => ({ id: t.id, label: t.byName, spec: t, covers: tokensInTemplate(map, t, map.tokens).map((k) => k.name), canRemove: true, dmOnly: t.dmOnly }))}
          onRemove={(id) => send({ c: "template-remove", mapId: map.id, id })}
          onClear={() => send({ c: "templates-clear", mapId: map.id })}
          secret={{ on: templateSecret, set: setTemplateSecret, label: "Only you and the DM" }}
        />
      )}
    </>
  );
  const mapView = (
    <>
      <MapView
        fit={narrow ? "width" : "contain"}
        label={`${map.name}, as you see it`}
        map={map}
        tiles={mapTiles}
        tokens={map.tokens}
        revealed={revealed}
        tool={tool}
        canMove={() => tool === "move"}
        walls={walls}
        doors={(map.doors ?? []).map((d) => ({ x: d.index % columns(map), y: Math.floor(d.index / columns(map)), open: d.open, locked: d.locked }))}
        pins={map.pins ?? []}
        seen={seen}
        lights={map.dark ? map.lights ?? [] : undefined}
        activeTokenId={actingTokenId(game)}
        conditions={conditions}
        health={tokenHealth(game.combat ?? null)}
        onMove={(t, x, y) => send({ c: "move", mapId: map.id, tokenId: t.id, x, y })}
        onPaint={(cells, paintTool) => (paintTool === "reveal" || paintTool === "hide") && send({ c: "reveal", mapId: map.id, cells, revealed: paintTool === "reveal" })}
        onDoor={(x, y) => send({ c: "door", mapId: map.id, x, y })}
        templates={shownTemplates}
        templateSpec={templateSpec}
        onTemplate={tool === "template" ? (template) => send({ c: "template", mapId: map.id, template, dmOnly: templateSecret }) : undefined}
        drawings={drawings}
        drawStyle={drawStyle}
        onDraw={(drawing) => send({ c: "draw", mapId: map.id, drawing, dmOnly: drawSecret })}
        onNote={(at) => {
          if (!noteText.trim()) return setNoteHint(true);
          send({ c: "draw", mapId: map.id, drawing: { kind: "text", points: [at], colour: drawStyle.colour, width: drawStyle.width, text: noteText }, dmOnly: drawSecret });
          setNoteText("");
        }}
        pings={pings}
        onPing={(at) => send({ c: "ping", mapId: map.id, x: at.x, y: at.y, dmOnly: drawSecret })}
      />
    </>
  );
  // A laptop or tablet: the tools in a rail beside the map, as on the DM's own Play (ADR 0010).
  if (!narrow)
    return (
      <div className="map-work">
        <nav className="map-rail" aria-label="Map tools">
          <div role="group" aria-label="Map tool" className="map-rail-tools">
            {tools.map(([t, name]) => {
              const Icon = TOOL_ICONS[t];
              return (
                <button key={t} className="rail-btn" aria-pressed={tool === t} aria-label={name} title={name} onClick={() => setTool(t)}>
                  <Icon width={20} height={20} />
                  <span>{TOOL_SHORT[t]}</span>
                </button>
              );
            })}
          </div>
        </nav>
        <div className="map-middle">
          <div className="map-options">
            {hint}
            {options}
          </div>
          {mapView}
        </div>
      </div>
    );
  return (
    <div className="stack">
      {narrow ? (
        <label className="field">
          <span>Tool</span>
          <select className="input" aria-label="Map tool" value={tool} onChange={(e) => setTool(e.target.value as MapTool)}>
            {tools.map(([t, label]) => (
              <option key={t} value={t}>
                {label}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <div className="row" role="group" aria-label="Map tool">
          {tools.map(([t, label]) => (
            <button key={t} className="chip" aria-pressed={tool === t} onClick={() => setTool(t)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {hint}
      {options}
      {mapView}
    </div>
  );
}
