/**
 * The co-DM's studio (ADR 0009): someone the DM invited to help run the game from their own computer. The DM's
 * studio stays the host. This page holds only what the DM's host sends it (the DM audience's view) and asks the
 * host to do each play action; nothing is saved on this computer except the co-DM's name.
 */
import { newId } from "@mimicbox/ruleset-dnd5e";
import {
  PROTOCOL_VERSION,
  actingTokenId,
  columns,
  decodeInvite,
  gridKind,
  InviteError,
  openLink,
  parseCoDmHostMessage,
  partyVision,
  type CoDmCommand,
  type CoDmView,
  type HostCampaign,
  type Invite,
  type MapScene,
  type TableLink,
} from "@mimicbox/table";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MapView, type MapTool } from "../components/MapView";
import { PanelToggle, SidePanel, usePanelLayout, useWideTable } from "../components/SidePanel";
import { BackIcon } from "../lib/icons";
import { PictureSource } from "./pictures";
import { CombatPanel, DmDice, MemberCard, ReadyToReveal, RollLog } from "./StudioApp";

const NAME_SETTING = "mimicbox:co-dm-name";

export type CoDmStatus = "connecting" | "waiting" | "connected" | "denied" | "error";

/** The co-DM's link to the DM's host. Only the DM's device named in the invite is listened to. */
export function useCoDm(invite: Invite, name: string) {
  const [status, setStatus] = useState<CoDmStatus>("connecting");
  const [problem, setProblem] = useState<string | null>(null);
  const [view, setView] = useState<CoDmView | null>(null);
  const [images, setImages] = useState<Record<string, string>>({});
  // The map in play's tiles, uncovered, keyed "mapId:tx:ty".
  const [tiles, setTiles] = useState<Map<string, string>>(new Map());
  const link = useRef<TableLink | null>(null);
  const welcomed = useRef(false);
  // Commands wait here until the DM's host confirms them, and go again after a reconnect; the host applies each once.
  const outbox = useRef<{ t: "codm"; v: number; commandId: string; command: CoDmCommand }[]>([]);

  useEffect(() => {
    let cancelled = false;
    welcomed.current = false;
    setStatus("connecting");
    const hello = () => link.current?.send({ t: "codm-hello", v: PROTOCOL_VERSION, invite: invite.key, name }, invite.host);
    const retry = window.setInterval(() => {
      if (!cancelled && !welcomed.current && link.current?.connected().includes(invite.host)) hello();
    }, 2000);
    void (async () => {
      let l: TableLink;
      try {
        l = await openLink({ room: invite.room, key: invite.key, relays: invite.relays });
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
        } else if (m.t === "codm-state") setView(m.view);
        else if (m.t === "denied") {
          // Access ended or was never given: drop everything the DM's host sent, and stop listening.
          cancelled = true;
          welcomed.current = false;
          outbox.current = [];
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
      void l?.leave();
    };
  }, [invite, name]);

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

/** studio.html#/co-dm/<code>: the co-DM names themselves, then helps run the game. */
export function CoDmScreen({ code }: { code: string }) {
  const invite = useMemo(() => {
    try {
      const i = decodeInvite(code);
      return i.role === "co-dm" ? i : "player";
    } catch (e) {
      return e instanceof InviteError ? e.message : "That co-DM link can't be read. Ask the DM to send it again.";
    }
  }, [code]);
  const [name, setName] = useState(() => localStorage.getItem(NAME_SETTING) ?? "");
  const [joined, setJoined] = useState(false);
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
        </p>
        <form
          className="row"
          style={{ marginTop: 12 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            localStorage.setItem(NAME_SETTING, name.trim());
            setJoined(true);
          }}
        >
          <label className="field" style={{ flex: 1, minWidth: 200, maxWidth: 360 }}>
            <span>Your name</span>
            <input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Sam" />
          </label>
          <button className="btn btn-primary" style={{ alignSelf: "end" }} disabled={!name.trim()}>
            Join as co-DM
          </button>
        </form>
      </main>
    );
  }
  return <CoDmTable invite={invite} name={name.trim()} />;
}

function CoDmTable({ invite, name }: { invite: Invite; name: string }) {
  const { status, problem, view, images, tiles, send } = useCoDm(invite, name);
  const wide = useWideTable();
  const [panel, setPanel] = usePanelLayout("mimicbox:co-dm-layout", ["play"] as const, { open: true, width: 440, tab: "play" });

  if (status === "denied" || status === "error") {
    return (
      <main className="screen empty">
        <h1>{status === "denied" ? `You're no longer co-DM of ${invite.campaign}` : "Couldn't connect"}</h1>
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

  const playPanel = game && (
    <>
      <CombatPanel
        combat={game.combat ?? null}
        canStart={members.some((m) => m.character)}
        canPlace={Boolean(map)}
        // The DM's own creatures this campaign already keeps; adding one from the library is the DM's.
        creatures={game.creatures ?? []}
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
      <ReadyToReveal handouts={game.handouts ?? []} onReveal={(id, revealed) => send({ c: "handout", id, revealed })} hint={`${dmName} writes handouts; they wait here to be shown.`} hiddenLabel="Only the DMs" />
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
      <DmDice onRoll={({ label, expression, total, breakdown, flag, visibility }) => send({ c: "roll", roll: { label, expression, total, breakdown, visibility, ...(flag ? { flag } : {}) } })} secretNote={`Secret rolls go to ${dmName} and other co-DMs only. Players and the table display never receive them.`} />
      <RollLog rolls={game.rolls} secretLabel="DMs only" />
    </>
  );

  return (
    <PictureSource.Provider value={images}>
      <div className="studio play">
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
        {!game ? (
          <main className="screen empty">
            <h2>{status === "connected" ? "Opening the game…" : `Waiting for the DM of ${invite.campaign}`}</h2>
            <p className="muted">The game appears here once the DM's studio has this campaign open. Keep this page open.</p>
          </main>
        ) : (
          <div className={`studio-play ${wide ? "wide" : ""}`}>
            <main className="play-map">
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
                  {playPanel}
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
  ];
  const revealed = useMemo(() => new Set(map.revealed), [map.revealed]);
  const walls = useMemo(() => new Set(map.walls ?? []), [map.walls]);
  const seen = useMemo(() => (map.dark ? new Set(partyVision(map)) : undefined), [map]);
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
      <p className="muted small" style={{ margin: 0 }}>
        {
          {
            move: "Drag any token. Players see the move at once.",
            reveal: `Drag across ${cellWord} to show them to players.`,
            hide: `Drag across ${cellWord} to hide them again.`,
            door: "Tap a door to open or close it. The DM places doors when preparing the map.",
            measure: "Drag between two points to measure.",
          }[tool as "move"]
        }
      </p>
      <MapView
        label={`${map.name}, as you see it`}
        map={map}
        tiles={mapTiles}
        tokens={map.tokens}
        revealed={revealed}
        tool={tool}
        canMove={() => tool === "move"}
        walls={walls}
        doors={(map.doors ?? []).map((d) => ({ x: d.index % columns(map), y: Math.floor(d.index / columns(map)), open: d.open }))}
        pins={map.pins ?? []}
        seen={seen}
        lights={map.dark ? map.lights ?? [] : undefined}
        activeTokenId={actingTokenId(game)}
        onMove={(t, x, y) => send({ c: "move", mapId: map.id, tokenId: t.id, x, y })}
        onPaint={(cells, paintTool) => (paintTool === "reveal" || paintTool === "hide") && send({ c: "reveal", mapId: map.id, cells, revealed: paintTool === "reveal" })}
        onDoor={(x, y) => send({ c: "door", mapId: map.id, x, y })}
      />
    </div>
  );
}
