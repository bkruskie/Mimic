/**
 * The DM's page: campaigns kept on this device, and hosting one so players can join from their sheets.
 */
import { DiceSyntaxError, describeRoll, formatModifier, parseDice, roll as rollDice, type RollResult } from "@mimicbox/dice";
import { ABILITIES, ABILITY_NAMES, CONDITIONS, SKILLS, SKILL_IDS, creatureMonster, derive, homebrewCreatureId, newId, srdContent as content, type HomebrewCreature } from "@mimicbox/ruleset-dnd5e";
import {
  CampaignImportError,
  HANDOUT_MAX_LENGTH,
  handoutImageIds,
  addToFight,
  addDmRoll,
  dmChat,
  sayInChat,
  setCampaignMacros,
  inviteCoDm,
  revokeCoDm,
  setDmName,
  DEFAULT_DM_NAME,
  endCombat,
  conditionRoundsLeft,
  initiativeOrder,
  memberConditions,
  nextTurn,
  removeCreatureCondition,
  setCreatureCondition,
  CONDITION_ROUNDS_MAX,
  previousTurn,
  removeCombatant,
  startCombat,
  updateCombatant,
  type Combat,
  type Combatant,
  type Effect,
  createCampaign,
  LanCodeError,
  campaignImageIds,
  exportCampaign,
  importCampaign,
  keepCreature,
  randomSecret,
  removeHandout,
  removeMember,
  replaceInvite,
  saveHandout,
  setActiveMap,
  setHandoutRevealed,
  type Handout,
  type Member,
  type SharedRoll,
} from "@mimicbox/table";
import { Markdown } from "../lib/markdown";
import { downloadJson, fileSafe } from "../lib/download";
import { QrCode, QrScanner } from "../components/qr";
import { useEffect, useMemo, useRef, useState, type ComponentType, type SVGProps } from "react";
import { BackIcon, BookIcon, CalendarIcon, GearIcon, GlobeIcon, MapIcon, PeopleIcon, SceneIcon, ScrollIcon, SwordIcon } from "../lib/icons";
import { scaleHandoutImage } from "../lib/mapImages";
import { StoredImage } from "./pictures";
import { HandoutPages } from "../components/HandoutPages";
import { isPdfFile, loadPdfReader, pdfToPages } from "./pdfPages";
import { CopyToCampaign } from "./CopyToCampaign";
import { deleteCampaign, deleteImage, getCampaign, listCampaigns, loadImage, loadTiles, relaysFromAddress, saveCampaign, saveImage, saveTiles, type StudioCampaign } from "./store";
import { MapEditor, MapsPanel } from "./MapsPanel";
import { SessionPlay, SessionsPanel } from "./Sessions";
import { ThemePicker } from "../components/ThemePicker";
import { DICE_CREDIT } from "../dice3d/credit";
import { DiceSettings } from "../dice3d/DiceSettings";
import { DiceTumble } from "../dice3d/DiceTumble";
import { shouldTumble } from "../dice3d/settings";
import { ScenePlay, ScenesPanel } from "./Scenes";
import { useSceneEvents } from "./SceneEvents";
import { TableArt } from "./TableArt";
import { SoundPanel, stopAllSound } from "./Sounds";
import { EncountersPanel, RunEncounters } from "./Encounters";
import { BestiaryAdd, StatBlock, useMonsters, type NewCombatant } from "./Bestiary";
import { Drawer } from "../components/Drawer";
import { PanelToggle, SidePanel, usePanelLayout, useWideTable } from "../components/SidePanel";
import { WorldPanel } from "./WorldPanel";
import { useHost } from "./useHost";
import { CoDmNetworkJoin, CoDmScreen, endLanCoDm, type CoDmLanStart } from "./CoDm";
import { LibraryScreen, PrepareLibrary } from "./Library";
import { ChatBox } from "../components/ChatBox";
import { RandomTables } from "./RandomTables";
import { SafetySettings, XCardAlert } from "./SafetyTools";
import { GameClockPlay } from "./GameClock";

const route = () => (location.hash === "#/library" ? "library" : (/^#\/c\/([\w-]+)$/.exec(location.hash)?.[1] ?? null));
/** A co-DM's invite: studio.html#/co-dm/<code> (ADR 0009). */
const coDmRoute = () => /^#\/co-dm\/([\w-]+)$/.exec(location.hash)?.[1] ?? null;
/** A co-DM joining on the DM's network: studio.html#/co-dm-lan, with the code read on the campaign list. */
const CO_DM_LAN = "#/co-dm-lan";

export function StudioApp() {
  const [id, setId] = useState(route);
  const [coDm, setCoDm] = useState(coDmRoute);
  // The code a co-DM read from the DM's screen. It lives only in this page: a reload starts again.
  const [coDmLan, setCoDmLan] = useState<CoDmLanStart | null>(null);
  const [atCoDmLan, setAtCoDmLan] = useState(() => location.hash === CO_DM_LAN);
  useEffect(() => {
    const on = () => {
      setId(route());
      setCoDm(coDmRoute());
      const here = location.hash === CO_DM_LAN;
      setAtCoDmLan(here);
      if (!here) {
        // Leaving the co-DM's page ends its local connection.
        setCoDmLan(null);
        endLanCoDm();
      }
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  if (coDm) return <CoDmScreen key={coDm} code={coDm} />;
  if (atCoDmLan && coDmLan) return <CoDmScreen key={coDmLan.code} lan={coDmLan} />;
  if (id === "library") return <LibraryScreen />;
  return id ? (
    <CampaignLoader key={id} id={id} />
  ) : (
    <CampaignList
      onCoDmCode={(start) => {
        setCoDmLan(start);
        if (location.hash === CO_DM_LAN) setAtCoDmLan(true);
        else location.hash = CO_DM_LAN;
      }}
    />
  );
}

function CampaignList({ onCoDmCode }: { onCoDmCode: (start: CoDmLanStart) => void }) {
  const [campaigns, setCampaigns] = useState<StudioCampaign[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    listCampaigns().then(setCampaigns, (e: Error) => setError(e.message));
  }, []);
  const fileInput = useRef<HTMLInputElement>(null);
  const [coDmOnNetwork, setCoDmOnNetwork] = useState(false);
  async function onImport(file: File) {
    setError(null);
    try {
      const { campaign, problems, tiles, images } = importCampaign(JSON.parse(await file.text()), content, { room: randomSecret(), key: randomSecret() });
      for (const [mapId, t] of Object.entries(tiles)) await saveTiles(mapId, new Map(Object.entries(t)));
      for (const [id, data] of Object.entries(images)) await saveImage(id, data);
      const taken = (campaigns ?? []).some((c) => c.id === campaign.id);
      const c: StudioCampaign = { ...campaign, ...(taken ? { id: newId(), name: `${campaign.name} (copy)` } : {}), relays: relaysFromAddress() };
      await saveCampaign(c);
      sessionStorage.setItem(`imported:${c.id}`, "1");
      if (problems.length) sessionStorage.setItem(`import-problems:${c.id}`, problems.join(" "));
      location.hash = `#/c/${c.id}`;
    } catch (e) {
      setError(e instanceof SyntaxError ? "That file isn't valid JSON, so it can't be a campaign." : e instanceof CampaignImportError ? e.message : "That campaign file couldn't be read.");
    }
  }
  const [makingDemo, setMakingDemo] = useState(false);
  async function tryDemo() {
    setError(null);
    setMakingDemo(true);
    try {
      const { createDemoCampaign } = await import("./demo/demoCampaign");
      const c = await createDemoCampaign();
      sessionStorage.setItem(`demo:${c.id}`, "1");
      location.hash = `#/c/${c.id}`;
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The demo campaign couldn't be made. Try again.");
      setMakingDemo(false);
    }
  }
  const demoButton = (
    <button className="btn" disabled={makingDemo} onClick={() => void tryDemo()}>
      {makingDemo ? "Making the demo campaign…" : "Try the demo campaign"}
    </button>
  );
  async function create() {
    const c: StudioCampaign = { ...createCampaign({ id: newId(), name: name.trim(), room: randomSecret(), key: randomSecret() }), relays: relaysFromAddress() };
    await saveCampaign(c);
    location.hash = `#/c/${c.id}`;
  }
  return (
    <main className="screen">
      <header className="vault-head">
        <img src="./icon.svg" alt="" />
        <div>
          <h1>Mimic Box for DMs</h1>
          <p className="muted small" style={{ margin: 0 }}>
            Host a game from this browser. Campaigns stay on this device; players join from their own sheets.
          </p>
        </div>
      </header>
      {error && <p className="notice">{error}</p>}
      <section className="section panel">
        <h2>New campaign</h2>
        <form
          className="row"
          style={{ marginTop: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void create();
          }}
        >
          <label className="field" style={{ flex: 1, minWidth: 200 }}>
            <span>Campaign name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="The Sunken Bell" maxLength={80} />
          </label>
          <button className="btn btn-primary" style={{ alignSelf: "end" }} disabled={!name.trim()}>
            Create campaign
          </button>
        </form>
      </section>
      <div className="row" style={{ marginTop: 12, flexWrap: "wrap" }}>
        <a className="btn" href="#/library">
          Your library
        </a>
        <button className="btn" onClick={() => fileInput.current?.click()}>
          Import a campaign
        </button>
        {campaigns && campaigns.length > 0 && demoButton}
        <button className="btn" aria-expanded={coDmOnNetwork} onClick={() => setCoDmOnNetwork((o) => !o)}>
          Help run a game on the DM's network
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".mimicbox-campaign,.json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onImport(f);
            e.target.value = "";
          }}
        />
      </div>
      {coDmOnNetwork && <CoDmNetworkJoin onRead={onCoDmCode} />}
      {campaigns && campaigns.length === 0 && (
        <section className="section panel demo-offer">
          <h2>New here? Try the demo campaign</h2>
          <p className="muted small">
            The Dark Lamp: a short adventure for two to four level 1 characters, with two maps, two fights, handouts and world pages, ready to run. It becomes
            a campaign of your own to change or delete, and nothing in it is shown to players until you reveal it.
          </p>
          {demoButton}
        </section>
      )}
      {campaigns && campaigns.length > 0 && (
        <section className="section">
          <h2>Your campaigns</h2>
          <ul className="rows">
            {campaigns.map((c) => (
              <li key={c.id} className="resource spread">
                <span>
                  <strong>{c.name}</strong>
                  <br />
                  <span className="muted small">
                    {Object.keys(c.members).length} player{Object.keys(c.members).length === 1 ? "" : "s"}
                  </span>
                </span>
                <a className="btn" href={`#/c/${c.id}`}>
                  Open
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="row theme-row">
        <span className="muted small">Theme on this device</span>
        <ThemePicker />
      </div>
      <p className="muted small" style={{ marginTop: 12 }}>
        Players use the <a href="./">Mimic Box sheet</a>. Nothing here needs an account, and no server stores your game.
      </p>
    </main>
  );
}

function CampaignLoader({ id }: { id: string }) {
  const [c, setC] = useState<StudioCampaign | null | undefined>(undefined);
  useEffect(() => {
    getCampaign(id).then((x) => setC(x ?? null), () => setC(null));
  }, [id]);
  if (c === undefined) return <main className="screen muted">Opening the campaign…</main>;
  if (c === null)
    return (
      <main className="screen empty">
        <h1>That campaign isn't on this device</h1>
        <a className="btn" href="#/">
          See your campaigns
        </a>
      </main>
    );
  return <CampaignScreen initial={c} />;
}

function CampaignScreen({ initial }: { initial: StudioCampaign }) {
  const host = useHost(initial);
  // Leaving the campaign stops its sound.
  useEffect(() => stopAllSound, []);
  const { campaign, update } = host;
  const members = Object.values(campaign.members).sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
  const here = members.filter((m) => host.connected.includes(m.userId)).length;
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [importProblems] = useState(() => sessionStorage.getItem(`import-problems:${initial.id}`));
  const [imported] = useState(() => sessionStorage.getItem(`imported:${initial.id}`) === "1");
  const [demo, setDemo] = useState(() => sessionStorage.getItem(`demo:${initial.id}`) === "1");
  // Prepare and Play (docs/design.md): prep tools never crowd the play screen. Both are remembered per campaign.
  const [mode, setMode] = useStoredChoice<Mode>(`studio-mode:${initial.id}`, MODES, "prepare");
  const [prep, setPrep] = useStoredChoice<PrepTab>(`studio-prep:${initial.id}`, PREP_TABS, members.length ? "world" : "players");
  const wide = useWideTable();
  // The bar's height, for anything that must sit or scroll clear of it (it wraps onto more lines on a phone).
  const barRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const set = () => document.documentElement.style.setProperty("--studio-bar", `${bar.offsetHeight}px`);
    set();
    const watch = new ResizeObserver(set);
    watch.observe(bar);
    return () => {
      watch.disconnect();
      document.documentElement.style.removeProperty("--studio-bar");
    };
  }, []);
  // How many of each thing Prepare holds, beside each name in its list.
  const prepCounts: Partial<Record<PrepTab, number>> = {
    world: campaign.world?.length ?? 0,
    maps: campaign.maps?.length ?? 0,
    encounters: campaign.encounters?.length ?? 0,
    handouts: campaign.handouts?.length ?? 0,
    scenes: campaign.scenes?.length ?? 0,
    sessions: campaign.sessions?.length ?? 0,
    players: members.length,
  };
  const [panel, setPanel] = usePanelLayout(`mimicbox:play-layout:${initial.id}`, PLAY_TABS, { open: true, width: 440, tab: "session" });
  const playTab = panel.tab;
  const setPlayTab = (tab: PlayTab) => setPanel((l) => ({ ...l, tab }));
  // The Map tab's body: the map in play puts its settings and token list there.
  const [mapSide, setMapSide] = useState<HTMLElement | null>(null);
  // A fight starting brings its tab forward; when it ends, the tab the DM was on comes back.
  const fighting = Boolean(campaign.combat);
  const wasFighting = useRef(fighting);
  const beforeFight = useRef<PlayTab | null>(null);
  useEffect(() => {
    if (fighting && !wasFighting.current)
      setPanel((l) => {
        beforeFight.current = l.tab === "fight" ? null : l.tab;
        return { ...l, tab: "fight" };
      });
    if (!fighting && wasFighting.current)
      setPanel((l) => {
        const back = beforeFight.current;
        beforeFight.current = null;
        return back && l.tab === "fight" ? { ...l, tab: back } : l;
      });
    wasFighting.current = fighting;
  }, [fighting, setPanel]);
  const activeMap = (campaign.maps ?? []).find((m) => m.id === campaign.activeMapId) ?? null;
  // Scene events go off by the DM's tap, as a scene begins, after each other and as the party explores.
  const fireSceneEvent = useSceneEvents(campaign, update);
  const [openSession, setOpenSession] = useState<string | null>(null);
  const sessionPlay = (
    <SessionPlay
      campaign={campaign}
      update={update}
      onRecap={(id) => {
        setOpenSession(id);
        setMode("prepare");
        setPrep("sessions");
      }}
    />
  );
  const status =
    host.status === "hosting"
      ? members.length
        ? `${here} of ${members.length} player${members.length === 1 ? "" : "s"} here`
        : "Invite players"
      : host.status === "starting"
        ? "Starting to host…"
        : host.status === "offline"
          ? "Offline"
          : "Can't reach the network";
  const combatPanel = (
    <CombatPanel
      combat={campaign.combat ?? null}
      canStart={members.some((m) => m.character)}
      onStart={() => update((c) => ({ ...c, ...startCombat(c, newId) }))}
      onEnd={() => update((c) => ({ ...c, ...endCombat(c) }))}
      onNext={() => update((c) => ({ ...c, ...nextTurn(c) }))}
      onPrevious={() => update((c) => ({ ...c, ...previousTurn(c) }))}
      canPlace={Boolean(campaign.activeMapId)}
      creatures={campaign.creatures ?? []}
      partyConditions={(id) => memberConditions(campaign, id)}
      onAdd={(list, place, monster) =>
        update((c) => {
          // One of the DM's own creatures: the campaign keeps its stat block from now on.
          const kept = monster.own ? keepCreature(c, monster.own) : c;
          return { ...kept, ...addToFight(kept, list, place, newId) };
        })
      }
      onRoll={(r) => update((c) => ({ ...c, ...addDmRoll(c, r, newId) }))}
      onChange={(id, patch) => update((c) => ({ ...c, ...updateCombatant(c, id, patch) }))}
      onCondition={(id, condition, rounds) => update((c) => ({ ...c, ...(rounds === false ? removeCreatureCondition(c, id, condition) : setCreatureCondition(c, id, condition, rounds)) }))}
      onRemove={(id) => update((c) => ({ ...c, ...removeCombatant(c, id) }))}
    />
  );
  const partySection = (
    <section className="section">
      <h2>Party</h2>
      {members.length === 0 && <p className="muted">No one has joined yet. Send your players the invite link.</p>}
      {members.map((m) => (
        <MemberCard
          key={m.userId}
          member={m}
          here={host.connected.includes(m.userId)}
          onEffect={(e) => host.sendEffect(m.userId, e)}
          onRemove={() => update((c) => ({ ...c, ...removeMember(c, m.userId) }))}
        />
      ))}
    </section>
  );
  const revealHandout = (id: string, revealed: boolean) => update((c) => ({ ...c, ...setHandoutRevealed(c, id, revealed) }));
  // The table chat beside every roll, and the quick dice below it.
  const chatPeople = members.filter((m) => m.character).map((m) => ({ id: m.userId, label: m.character!.name, names: [m.character!.name, m.playerName] }));
  const npcNames = useMemo(
    () => [...new Set([...(campaign.creatures ?? []).map((x) => x.name), ...(campaign.world ?? []).filter((e) => e.kind === "person").map((e) => e.title), ...(activeMap?.tokens ?? []).filter((t) => !t.memberId).map((t) => t.name)])].sort(),
    [campaign.creatures, campaign.world, activeMap?.tokens],
  );
  const dice = (
    <>
      <ChatBox
        lines={dmChat(campaign, { kind: "dm" })}
        rolls={campaign.rolls}
        people={chatPeople}
        dmSide
        npcNames={npcNames}
        macros={campaign.macros ?? []}
        onMacros={(list) => update((c) => ({ ...c, ...setCampaignMacros(c, list) }))}
        macroNote="Macros are kept with this campaign and its backups. Co-DMs can run them too."
        onSay={(line) => update((c) => ({ ...c, ...(sayInChat(c, { kind: "dm" }, line, newId) ?? c) }))}
        onRoll={(expression, label, secret) => {
          try {
            const result = rollDice(expression);
            const flag = result.naturalD20 === 20 ? "crit" : result.naturalD20 === 1 ? "fumble" : undefined;
            update((c) => ({ ...c, ...addDmRoll(c, { by: "DM", characterName: "DM", label: label || expression, expression, total: result.total, breakdown: describeRoll(result), visibility: secret ? "dm" : "public", ...(flag ? { flag } : {}) }, newId) }));
            return null;
          } catch (e) {
            return e instanceof DiceSyntaxError ? e.message : "That isn't a dice roll.";
          }
        }}
      />
      <DmDice onRoll={(r) => update((c) => ({ ...c, ...addDmRoll(c, r, newId) }))} />
      <RandomTables campaign={campaign} update={update} />
    </>
  );
  const inviteSection = (
    <section className="section panel">
      <h2>Invite players</h2>
      {host.inviteUrl ? (
        <>
          <p className="muted small" style={{ marginTop: 4 }}>
            Players open this link on their phone or computer and choose a character. Anyone with the link can join, so share it only with your group.
          </p>
          <div className="invite">
            <QrCode text={host.inviteUrl} label="QR code of the invite link" />
            <div className="stack" style={{ minWidth: 0, flex: 1 }}>
              <input className="input" readOnly value={host.inviteUrl} aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} />
              <div className="row">
                <button
                  className="btn btn-primary"
                  onClick={() =>
                    navigator.clipboard?.writeText(host.inviteUrl!).then(
                      () => setCopied(true),
                      () => setCopied(false),
                    )
                  }
                >
                  {copied ? "Copied" : "Copy link"}
                </button>
                <button
                  className="btn"
                  onClick={() => {
                    setCopied(false);
                    update((c) => ({ ...c, ...replaceInvite(c, randomSecret(), randomSecret()) }));
                  }}
                >
                  Replace link
                </button>
              </div>
              <p className="muted small">Replacing the link stops the old one working. Players already in the party need the new link too.</p>
            </div>
          </div>
        </>
      ) : (
        <p className="muted">{host.status === "offline" ? "The invite link appears when this computer is back online." : "Preparing the invite link…"}</p>
      )}
      <LanInvite start={host.startLanPlayer} connected={host.connected} />
    </section>
  );
  const coDmSection = (
    <CoDmInvite
      campaign={campaign}
      url={host.coDmUrl}
      here={host.coDmsHere}
      offline={host.status === "offline"}
      onInvite={() => update((c) => ({ ...c, ...inviteCoDm(c, randomSecret(), randomSecret()) }))}
      onEnd={() => update((c) => ({ ...c, ...revokeCoDm(c) }))}
      onName={(name) => update((c) => ({ ...c, ...setDmName(c, name) }))}
      startLan={host.startLanCoDm}
    />
  );

  return (
    <div className={`studio ${mode}${mode === "play" && wide ? " fill" : ""}`}>
      <header className="studio-bar" ref={barRef}>
        <a className="btn btn-quiet table-bar-btn" href="#/" aria-label="Back to your campaigns">
          <BackIcon width={22} height={22} />
        </a>
        <h1 className="studio-name">{campaign.name}</h1>
        <div role="group" aria-label="Mode" className="mode-switch">
          {MODES.map((m) => (
            <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
              {m === "prepare" ? "Prepare" : "Play"}
            </button>
          ))}
        </div>
        <span className="table-bar-gap" />
        <button
          className={`chip studio-players ${host.status}`}
          onClick={() => {
            setMode("prepare");
            setPrep("players");
          }}
          title="Invite players"
        >
          {status}
          {host.coDmsHere.length ? `, ${host.coDmsHere.length === 1 ? "co-DM" : `${host.coDmsHere.length} co-DMs`} here` : ""}
        </button>
        {mode === "play" && wide && <PanelToggle open={panel.open} onToggle={() => setPanel((l) => ({ ...l, open: !l.open }))} />}
        <button className="btn table-bar-btn" onClick={() => window.open(`display.html#${campaign.id}`, `mimicbox-display-${campaign.id}`)}>
          Open table display
        </button>
      </header>
      <XCardAlert at={campaign.xcardAt} />
      {host.status === "offline" && <p className="notice studio-notice">You're offline. Keep preparing: everything saves on this computer. Players on this Wi-Fi can join with Add a player without internet, and co-DMs with Add a co-DM without internet.</p>}
      {host.status === "error" && <p className="notice studio-notice">Couldn't reach the signalling networks. Check this device is online, then reload the page.</p>}
      {importProblems && <p className="notice studio-notice">{importProblems}</p>}
      {demo && (
        <div className="notice notice-todo studio-notice demo-notice">
          <span>
            The demo campaign is yours to change or delete. Invite players under Players, then begin its first scene in Play. Nothing is shown to players
            until you reveal it.
          </span>
          <button
            className="btn btn-quiet"
            onClick={() => {
              sessionStorage.removeItem(`demo:${initial.id}`);
              setDemo(false);
            }}
          >
            Got it
          </button>
        </div>
      )}
      {imported && <p className="notice notice-todo studio-notice">Imported. Send your players the new invite link (under Players): links from before the import don't work.</p>}

      {mode === "prepare" ? (
        <div className="studio-prepare">
          <nav className="prep-tabs" aria-label="Prepare">
            {PREP_TABS.map((t) => {
              const Icon = PREP_ICONS[t];
              const n = prepCounts[t];
              return (
                <button key={t} className="prep-tab" aria-current={prep === t ? "page" : undefined} aria-pressed={prep === t} onClick={() => setPrep(t)}>
                  <Icon width={18} height={18} />
                  <span className="grow">{PREP_NAMES[t]}</span>
                  {n !== undefined && (
                    <span className="prep-count" aria-hidden="true">
                      {n}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
          <main className="prep-body">
            {prep === "world" && <WorldPanel campaign={campaign} update={update} />}
            {prep === "maps" && <MapsPanel campaign={campaign} update={update} onTilesChanged={host.forgetTiles} />}
            {prep === "encounters" && <EncountersPanel campaign={campaign} update={update} />}
            {prep === "handouts" && (
              <Handouts
                handouts={campaign.handouts ?? []}
                onSave={(h) => {
                  const before = campaign.handouts?.find((x) => x.id === h.id);
                  update((c) => ({ ...c, ...saveHandout(c, h) }));
                  const kept = new Set(handoutImageIds(h));
                  for (const id of before ? handoutImageIds(before) : []) if (!kept.has(id)) void deleteImage(id);
                }}
                onReveal={revealHandout}
                onRemove={(id) => {
                  const before = campaign.handouts?.find((x) => x.id === id);
                  update((c) => ({ ...c, ...removeHandout(c, id) }));
                  for (const old of before ? handoutImageIds(before) : []) void deleteImage(old);
                }}
              />
            )}
            {prep === "scenes" && <ScenesPanel campaign={campaign} update={update} />}
            {prep === "library" && <PrepareLibrary campaign={campaign} update={update} />}
            {prep === "sessions" && <SessionsPanel campaign={campaign} update={update} open={openSession} onOpen={setOpenSession} />}
            {prep === "players" && (
              <>
                {inviteSection}
                {coDmSection}
                {partySection}
              </>
            )}
            {prep === "campaign" && (
              <>
                <section className="section">
                  <h2>Theme</h2>
                  <p className="muted small" style={{ marginTop: 4 }}>
                    For this device. Light suits a bright room or a projector; the table display opened from here follows it.
                  </p>
                  <ThemePicker />
                </section>
                <SafetySettings campaign={campaign} update={update} />
                <section className="section">
                  <h2>Dice</h2>
                  <p className="muted small" style={{ marginTop: 4 }}>
                    For this device, like the theme.
                  </p>
                  <DiceSettings />
                  <p className="muted small">{DICE_CREDIT}</p>
                </section>
                <section className="section">
                  <h2>Backup</h2>
                  <p className="muted small" style={{ marginTop: 4 }}>
                    Your campaign lives only in this browser. Download a backup now and then, or to move to another computer. The file includes your players' characters, so keep it private.
                  </p>
                  <button
                    className="btn"
                    onClick={async () => {
                      const tiles: Record<string, Record<string, string>> = {};
                      for (const m of campaign.maps ?? []) tiles[m.id] = Object.fromEntries(await loadTiles(m.id));
                      const images: Record<string, string> = {};
                      for (const id of campaignImageIds(campaign)) {
                        const data = await loadImage(id);
                        if (data) images[id] = data;
                      }
                      downloadJson(exportCampaign(campaign, tiles, images), `${fileSafe(campaign.name, "campaign")}.mimicbox-campaign`);
                    }}
                  >
                    Download a backup
                  </button>
                </section>
                <CopyToCampaign campaign={campaign} />
                <section className="section">
                  {confirmDelete ? (
                    <div className="row">
                      <button
                        className="btn btn-danger"
                        onClick={async () => {
                          await deleteCampaign(campaign.id);
                          location.hash = "#/";
                        }}
                      >
                        Delete {campaign.name} from this device
                      </button>
                      <button className="btn" onClick={() => setConfirmDelete(false)}>
                        Keep it
                      </button>
                    </div>
                  ) : (
                    <button className="btn btn-quiet" onClick={() => setConfirmDelete(true)}>
                      Delete campaign
                    </button>
                  )}
                </section>
              </>
            )}
          </main>
        </div>
      ) : (
        <div className={`studio-play ${wide ? "wide" : ""}`}>
          <main className={`play-map${wide && activeMap ? " with-rail" : ""}`}>
            {activeMap && <h2 className="visually-hidden">{activeMap.name}</h2>}
            {activeMap ? (
              <MapEditor key={activeMap.id} campaign={campaign} map={activeMap} update={update} onDeleted={() => undefined} play side={wide ? mapSide : null} />
            ) : (
              <NoMapInPlay campaign={campaign} onShow={(id) => update((c) => ({ ...c, ...setActiveMap(c, id) }))} onPrepare={() => {
                setMode("prepare");
                setPrep("maps");
              }} />
            )}
          </main>
          {(wide ? panel.open : true) &&
            (wide ? (
              <SidePanel
                width={panel.width}
                onWidth={(width) => setPanel((l) => ({ ...l, width }))}
                label="Play panel"
                // The newest roll stays in sight on every other tab: a stat block's attack rolled in Fight shows here.
                footer={
                  <div role="status" className="latest-roll-box">
                    {playTab !== "chat" && campaign.rolls.length > 0 && <LatestRoll roll={campaign.rolls[campaign.rolls.length - 1]!} onOpen={() => setPlayTab("chat")} />}
                  </div>
                }
              >
                <div className="row table-panel-tabs play-tabs" role="tablist" aria-label="Play panel">
                  {PLAY_TABS.map((t) => (
                    <button
                      key={t}
                      role="tab"
                      id={`play-tab-${t}`}
                      aria-controls={`play-pane-${t}`}
                      className="chip"
                      aria-selected={playTab === t}
                      // In a fight the tab shows the round, short enough that the tabs stay on one line.
                      aria-label={t === "fight" && campaign.combat ? `Fight, round ${campaign.combat.round}` : undefined}
                      onClick={() => setPlayTab(t)}
                    >
                      {t === "fight" && campaign.combat ? `Round ${campaign.combat.round}` : PLAY_NAMES[t]}
                    </button>
                  ))}
                </div>
                {/* Every tab stays mounted, so a half-typed form or a playing sound survives switching tabs. */}
                <div role="tabpanel" id="play-pane-session" aria-labelledby="play-tab-session" hidden={playTab !== "session"}>
                  {sessionPlay}
                  <GameClockPlay campaign={campaign} update={update} />
                  <ScenePlay campaign={campaign} update={update} onFire={fireSceneEvent} />
                  <ReadyToReveal handouts={campaign.handouts ?? []} onReveal={revealHandout} />
                  <TableArt campaign={campaign} update={update} />
                </div>
                <div role="tabpanel" id="play-pane-fight" aria-labelledby="play-tab-fight" hidden={playTab !== "fight"}>
                  {combatPanel}
                  <RunEncounters campaign={campaign} update={update} />
                </div>
                <div role="tabpanel" id="play-pane-party" aria-labelledby="play-tab-party" hidden={playTab !== "party"}>
                  {partySection}
                </div>
                <div role="tabpanel" id="play-pane-map" aria-labelledby="play-tab-map" hidden={playTab !== "map"} ref={setMapSide}>
                  {!activeMap && <p className="muted">No map is in play. Choose one in the middle.</p>}
                </div>
                <div role="tabpanel" id="play-pane-sound" aria-labelledby="play-tab-sound" hidden={playTab !== "sound"}>
                  <SoundPanel campaign={campaign} update={update} remote={host.remoteSound} />
                </div>
                <div role="tabpanel" id="play-pane-chat" aria-labelledby="play-tab-chat" hidden={playTab !== "chat"}>
                  {dice}
                </div>
              </SidePanel>
            ) : (
              <aside className="play-below" aria-label="Play panel">
                {sessionPlay}
                <GameClockPlay campaign={campaign} update={update} />
                <ScenePlay campaign={campaign} update={update} onFire={fireSceneEvent} />
                {combatPanel}
                <RunEncounters campaign={campaign} update={update} />
                <ReadyToReveal handouts={campaign.handouts ?? []} onReveal={revealHandout} />
                <TableArt campaign={campaign} update={update} />
                <SoundPanel campaign={campaign} update={update} remote={host.remoteSound} />
                {partySection}
                {dice}
              </aside>
            ))}
        </div>
      )}
    </div>
  );
}

const MODES = ["prepare", "play"] as const;
/** Play's side panel, one tab at a time (ADR 0010). */
const PLAY_TABS = ["session", "fight", "party", "map", "sound", "chat"] as const;
type PlayTab = (typeof PLAY_TABS)[number];
const PLAY_NAMES: Record<PlayTab, string> = { session: "Session", fight: "Fight", party: "Party", map: "Map", sound: "Sound", chat: "Chat" };
type Mode = (typeof MODES)[number];
const PREP_TABS = ["world", "maps", "encounters", "handouts", "scenes", "sessions", "library", "players", "campaign"] as const;
type PrepTab = (typeof PREP_TABS)[number];
const PREP_ICONS: Record<PrepTab, ComponentType<SVGProps<SVGSVGElement>>> = {
  world: GlobeIcon,
  maps: MapIcon,
  encounters: SwordIcon,
  handouts: ScrollIcon,
  scenes: SceneIcon,
  sessions: CalendarIcon,
  library: BookIcon,
  players: PeopleIcon,
  campaign: GearIcon,
};
const PREP_NAMES: Record<PrepTab, string> = { world: "World", maps: "Maps", encounters: "Encounters", handouts: "Handouts", scenes: "Scenes", sessions: "Sessions", library: "Library", players: "Players", campaign: "Campaign" };

/** A choice remembered on this device, such as the studio's mode. */
function useStoredChoice<T extends string>(key: string, options: readonly T[], fallback: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const v = localStorage.getItem(key) as T | null;
      return v && options.includes(v) ? v : fallback;
    } catch {
      return fallback;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* Not remembered in private browsing. */
    }
  }, [key, value]);
  return [value, setValue] as const;
}

/** Play mode with no map shown: pick one of the prepared maps, or go and prepare one. */
function NoMapInPlay({ campaign, onShow, onPrepare }: { campaign: StudioCampaign; onShow: (id: string) => void; onPrepare: () => void }) {
  const maps = campaign.maps ?? [];
  return (
    <div className="play-empty">
      <h2>No map on the table</h2>
      {maps.length ? (
        <>
          <p className="muted">Show one of your maps to the players:</p>
          <div className="row" style={{ justifyContent: "center" }}>
            {maps.map((m) => (
              <button key={m.id} className="btn" onClick={() => onShow(m.id)}>
                Show {m.name}
              </button>
            ))}
          </div>
        </>
      ) : (
        <p className="muted">You haven't added a map yet.</p>
      )}
      <button className="btn btn-quiet" onClick={onPrepare}>
        Prepare a map
      </button>
    </div>
  );
}

/** Handouts one tap from the table: show or hide each without leaving Play. */
export function ReadyToReveal({
  handouts,
  onReveal,
  hint = "Write handouts in Prepare; they wait here to be shown.",
  hiddenLabel = "Only you",
}: {
  handouts: Handout[];
  onReveal: (id: string, revealed: boolean) => void;
  hint?: string;
  hiddenLabel?: string;
}) {
  return (
    <section className="section" aria-label="Ready to reveal">
      <h2>Handouts</h2>
      {handouts.length === 0 && <p className="muted small">{hint}</p>}
      <ul className="rows">
        {handouts.map((h) => (
          <li key={h.id} className="resource spread">
            <span>
              {h.title}
              <br />
              <span className="muted small">{h.revealed ? "Shown to the party" : hiddenLabel}</span>
            </span>
            <button className={h.revealed ? "btn btn-quiet" : "btn"} aria-label={`${h.revealed ? "Hide" : "Show"} ${h.title}`} onClick={() => onReveal(h.id, !h.revealed)}>
              {h.revealed ? "Hide" : "Show"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

type LanStep =
  | { at: "idle" }
  | { at: "making" }
  | { at: "code"; code: string; accept: (reply: string) => Promise<{ player: string }>; cancel: () => void; scanning: boolean; reply: string; busy: boolean }
  | { at: "connecting"; player: string };

/** The words of the local-network handshake, for a player or a co-DM: the steps are the same. */
const LAN_COPY = {
  player: {
    about: "Players on the same Wi-Fi as this computer can join without internet. You scan each other's codes; their phone needs to have opened Mimic Box once before.",
    add: "Add a player without internet",
    fallback: "This browser couldn't make a code. Try again, or use the invite link instead.",
    connecting: "Connecting to the player… If nothing happens within a minute, check you're both on the same Wi-Fi and start again.",
    adding: "Adding a player on this Wi-Fi without internet. One code per player.",
    scans: "1. The player scans this",
    where: "On their phone: Join a game, then Join on the DM's network.",
    qr: "QR code for the player",
    field: "Code for the player",
    reply: "Player's reply",
  },
  "co-dm": {
    about: "A co-DM on the same Wi-Fi as this computer can join without internet. You scan each other's codes; their computer needs to have opened the Mimic Box studio once before.",
    add: "Add a co-DM without internet",
    fallback: "This browser couldn't make a code. Try again, or use the co-DM link instead.",
    connecting: "Connecting to the co-DM… If nothing happens within a minute, check you're both on the same Wi-Fi and start again.",
    adding: "Adding a co-DM on this Wi-Fi without internet. One code per co-DM, and it's not for players: anyone with it sees your secrets.",
    scans: "1. The co-DM scans this",
    where: "In their studio: Help run a game on the DM's network.",
    qr: "QR code for the co-DM",
    field: "Code for the co-DM",
    reply: "Co-DM's reply",
  },
} as const;

/** Adding a player or a co-DM on this network without internet: show a code, then read their reply (ADR 0006). */
function LanInvite({
  start,
  connected,
  who = "player",
}: {
  start: () => Promise<{ code: string; accept: (reply: string) => Promise<{ player: string }>; cancel: () => void }>;
  connected: string[];
  who?: keyof typeof LAN_COPY;
}) {
  const words = LAN_COPY[who];
  const [step, setStep] = useState<LanStep>({ at: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const cancelRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelRef.current?.(), []);
  useEffect(() => {
    if (step.at === "connecting" && connected.includes(step.player)) setStep({ at: "idle" });
  }, [step, connected]);
  const finish = async (reply: string) => {
    if (step.at !== "code" || step.busy) return;
    setError(null);
    setStep({ ...step, busy: true, scanning: false });
    try {
      const { player } = await step.accept(reply);
      cancelRef.current = null;
      setStep({ at: "connecting", player });
    } catch (e) {
      setError((e as Error).message);
      setStep({ ...step, busy: false, scanning: false });
    }
  };
  if (step.at === "idle" || step.at === "making") {
    return (
      <div className="stack" style={{ marginTop: 16 }}>
        <h3>No internet?</h3>
        <p className="muted small">{words.about}</p>
        <button
          className="btn"
          disabled={step.at === "making"}
          onClick={async () => {
            setError(null);
            setCopied(false);
            setStep({ at: "making" });
            try {
              const s = await start();
              cancelRef.current = s.cancel;
              setStep({ at: "code", ...s, scanning: false, reply: "", busy: false });
            } catch (e) {
              setStep({ at: "idle" });
              setError(e instanceof LanCodeError ? e.message : words.fallback);
            }
          }}
        >
          {step.at === "making" ? "Making a code…" : words.add}
        </button>
        {error && <p className="error small">{error}</p>}
      </div>
    );
  }
  if (step.at === "connecting") {
    return (
      <div className="stack" style={{ marginTop: 16 }}>
        <h3>No internet?</h3>
        <p className="muted small" role="status">
          {words.connecting}
        </p>
        <button className="btn" onClick={() => setStep({ at: "idle" })}>
          Start again
        </button>
      </div>
    );
  }
  return (
    <div className="stack" style={{ marginTop: 16 }} aria-label={words.add} role="group">
      <p className="muted small">{words.adding}</p>
      <h3>{words.scans}</h3>
      <p className="muted small">{words.where}</p>
      <QrCode text={step.code} label={words.qr} level="L" />
      <div className="row">
        <input className="input" readOnly value={step.code} aria-label={words.field} onFocus={(e) => e.currentTarget.select()} style={{ flex: 1, minWidth: 0 }} />
        <button
          className="btn"
          onClick={() =>
            navigator.clipboard?.writeText(step.code).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          {copied ? "Copied" : "Copy code"}
        </button>
      </div>
      <h3>2. Scan their reply</h3>
      {step.scanning ? (
        <QrScanner
          accept={(text) => {
            if (!text.includes("MB-LAN1.")) return false;
            void finish(text);
            return true;
          }}
          onClose={() => setStep({ ...step, scanning: false })}
        />
      ) : (
        <button className="btn btn-primary" disabled={step.busy} onClick={() => setStep({ ...step, scanning: true })}>
          Scan their reply
        </button>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void finish(step.reply);
        }}
      >
        <input className="input" style={{ flex: 1, minWidth: 0 }} value={step.reply} onChange={(e) => setStep({ ...step, reply: e.target.value })} aria-label={words.reply} placeholder="Or paste their reply code" />
        <button className="btn" disabled={!step.reply.trim() || step.busy}>
          Connect
        </button>
      </form>
      {error && <p className="error small">{error}</p>}
      <button
        className="btn btn-quiet"
        onClick={() => {
          step.cancel();
          cancelRef.current = null;
          setStep({ at: "idle" });
          setError(null);
        }}
      >
        Cancel
      </button>
    </div>
  );
}

/** A party member's card. Without `onRemove` (a co-DM's view) there is no way to remove them. */
export function MemberCard({ member, here, onEffect, onRemove }: { member: Member; here: boolean; onEffect: (e: Effect) => boolean; onRemove?: () => void }) {
  const [amount, setAmount] = useState("");
  const n = Number.parseInt(amount, 10);
  const valid = Number.isInteger(n) && n > 0 && n <= 999;
  const send = (e: Effect) => {
    if (onEffect(e)) setAmount("");
  };
  const sheet = useMemo(() => (member.character ? derive(member.character, content) : null), [member.character]);
  const [confirm, setConfirm] = useState(false);
  const c = member.character;
  const hpPct = sheet ? Math.max(0, Math.min(100, (sheet.hp.current / sheet.hp.max.value) * 100)) : 0;
  return (
    <article className="panel member" aria-label={c?.name ?? member.playerName}>
      <div className="spread">
        <span>
          <strong className="member-name">{c?.name ?? member.playerName}</strong>
          <br />
          <span className="muted small">{sheet ? `${sheet.classSummary}, ${sheet.speciesName}. Played by ${member.playerName}` : `${member.playerName} hasn't shared a character yet`}</span>
        </span>
        <span className={here ? "presence here" : "presence"}>{here ? "Here" : "Away"}</span>
      </div>
      {sheet && c && (
        <>
          <div className="member-vitals">
            <div>
              <span className="label">HP</span>
              <span className="value">
                {sheet.hp.current}
                <small> / {sheet.hp.max.value}</small>
                {sheet.hp.temp ? <small> +{sheet.hp.temp}</small> : null}
              </span>
              <div className="hp-bar">
                <span style={{ width: `${hpPct}%` }} />
              </div>
            </div>
            <div>
              <span className="label">AC</span>
              <span className="value">{sheet.ac.value}</span>
            </div>
            <div>
              <span className="label">Passive Perception</span>
              <span className="value">{sheet.passive.perception}</span>
            </div>
            {sheet.spellcasting && (
              <div>
                <span className="label">Spell save DC</span>
                <span className="value">{sheet.spellcasting.saveDc.value}</span>
              </div>
            )}
          </div>
          {(c.state.conditions.length > 0 || c.state.exhaustion > 0) && (
            <p className="small" style={{ margin: "8px 0 0" }}>
              {[...c.state.conditions, ...(c.state.exhaustion ? [`Exhaustion ${c.state.exhaustion}`] : [])].join(", ")}
            </p>
          )}
          {here ? (
            <div className="row dm-effects" style={{ marginTop: 10 }} role="group" aria-label={`Change ${c.name}'s hit points`}>
              <input
                className="input init-input"
                inputMode="numeric"
                aria-label={`Amount for ${c.name}`}
                value={amount}
                placeholder="0"
                onChange={(e) => setAmount(e.target.value)}
              />
              <button className="btn" disabled={!valid} onClick={() => send({ kind: "damage", amount: n })}>
                Damage
              </button>
              <button className="btn" disabled={!valid} onClick={() => send({ kind: "heal", amount: n })}>
                Heal
              </button>
              <button className="btn btn-quiet" disabled={!valid} onClick={() => send({ kind: "temp", amount: n })}>
                Temporary HP
              </button>
            </div>
          ) : (
            <p className="muted small" style={{ margin: "8px 0 0" }}>
              Away: damage and conditions can be sent once {member.playerName} is back.
            </p>
          )}
          {here && (
            <details className="small" style={{ marginTop: 8 }}>
              <summary style={{ cursor: "pointer" }}>Conditions</summary>
              <div className="row" style={{ marginTop: 8 }} role="group" aria-label={`${c.name}'s conditions`}>
                {CONDITIONS.map((cond) => (
                  <button key={cond} className="chip" aria-pressed={c.state.conditions.includes(cond)} onClick={() => send({ kind: "condition", condition: cond, on: !c.state.conditions.includes(cond) })}>
                    {cond}
                  </button>
                ))}
              </div>
            </details>
          )}
          <details className="small" style={{ marginTop: 8 }}>
            <summary style={{ cursor: "pointer" }}>Saves and skills</summary>
            <p style={{ margin: "6px 0" }}>
              {ABILITIES.map((a) => `${ABILITY_NAMES[a].slice(0, 3)} ${formatModifier(sheet.abilities[a].save.value)}`).join(", ")}
            </p>
            <p className="muted" style={{ margin: 0 }}>
              {SKILL_IDS.filter((s) => sheet.skills[s].proficiency === "proficient" || sheet.skills[s].proficiency === "expertise")
                .map((s) => `${SKILLS[s].name} ${formatModifier(sheet.skills[s].total.value)}`)
                .join(", ") || "No skill proficiencies"}
            </p>
          </details>
        </>
      )}
      {onRemove && (
      <div style={{ marginTop: 8 }}>
        {confirm ? (
          <span className="row">
            <button className="btn btn-danger" onClick={onRemove}>
              Remove {member.playerName}
            </button>
            <button className="btn" onClick={() => setConfirm(false)}>
              Keep
            </button>
          </span>
        ) : (
          <button className="btn btn-quiet small" onClick={() => setConfirm(true)}>
            Remove from party
          </button>
        )}
      </div>
      )}
    </article>
  );
}

export function DmDice({
  onRoll,
  secretNote = "Secret rolls stay on this device. Players and the table display never receive them.",
}: {
  onRoll: (r: Omit<SharedRoll, "id" | "at">) => void;
  secretNote?: string;
}) {
  const [label, setLabel] = useState("");
  const [expression, setExpression] = useState("1d20");
  // A roll tumbling as 3D dice. It is already in the log; the dice only show it.
  const [tumbling, setTumbling] = useState<RollResult | null>(null);
  let problem: string | null = null;
  try {
    parseDice(expression);
  } catch (e) {
    problem = e instanceof DiceSyntaxError ? e.message : "That isn't a dice roll.";
  }
  const go = (visibility: "public" | "dm") => {
    const result = rollDice(expression);
    const flag = result.naturalD20 === 20 ? "crit" : result.naturalD20 === 1 ? "fumble" : undefined;
    onRoll({ by: "DM", characterName: "DM", label: label.trim() || expression, expression, total: result.total, breakdown: describeRoll(result), visibility, ...(flag ? { flag } : {}) });
    if (shouldTumble(result)) setTumbling(result);
  };
  return (
    <section className="section panel">
      <h2>Roll</h2>
      <div className="row" style={{ marginTop: 8 }}>
        <label className="field" style={{ flex: 2, minWidth: 140 }}>
          <span>For</span>
          <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Goblin attack" />
        </label>
        <label className="field" style={{ flex: 1, minWidth: 100 }}>
          <span>Dice</span>
          <input className="input" value={expression} onChange={(e) => setExpression(e.target.value)} />
        </label>
      </div>
      {problem && <p className="notice small">{problem}</p>}
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn btn-primary" disabled={Boolean(problem)} onClick={() => go("public")}>
          Roll for the table
        </button>
        <button className="btn" disabled={Boolean(problem)} onClick={() => go("dm")}>
          Roll in secret
        </button>
      </div>
      <p className="muted small">{secretNote}</p>
      {tumbling && <DiceTumble result={tumbling} onDone={() => setTumbling(null)} />}
    </section>
  );
}

/** The newest roll, one line, at the foot of Play's side panel; tapping it opens the Chat tab, where every roll is. */
function LatestRoll({ roll, onOpen }: { roll: SharedRoll; onOpen: () => void }) {
  return (
    <button className="latest-roll" onClick={onOpen}>
      <span className={`t ${roll.flag ?? ""}`}>{roll.total}</span>
      <span className="grow">
        {roll.characterName === "DM" ? "DM" : roll.characterName}: {roll.label}
        {roll.visibility === "dm" ? " (only you)" : ""}
        <span className="breakdown small"> {roll.breakdown}</span>
      </span>
      <span className="muted small">Open chat</span>
    </button>
  );
}


function Handouts({
  handouts,
  onSave,
  onReveal,
  onRemove,
}: {
  handouts: Handout[];
  onSave: (h: Pick<Handout, "id" | "title" | "body" | "imageId"> & { pages: string[] }) => void;
  onReveal: (id: string, revealed: boolean) => void;
  onRemove: (id: string) => void;
}) {
  const [editing, setEditing] = useState<{ id: string; title: string; body: string; imageId: string | null; pages: string[] } | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  // While a picture or a PDF is being added: what to say on the button (a PDF counts its pages), or null.
  const [picture, setPicture] = useState<{ busy: string | null; error: string | null }>({ busy: null, error: null });
  const pictureInput = useRef<HTMLInputElement>(null);
  // Pictures added in the editor and not yet saved; dropped if the edit is cancelled.
  const unsaved = useRef(new Set<string>());
  const cancel = () => {
    for (const id of unsaved.current) void deleteImage(id);
    unsaved.current.clear();
    setEditing(null);
    setPicture({ busy: null, error: null });
  };
  return (
    <section className="section">
      <h2>Handouts</h2>
      <p className="muted small" style={{ marginTop: 4 }}>
        Letters, clues and notes. Each one stays on this device until you show it; then the party and the table display get it.
      </p>
      {handouts.map((h) =>
        editing?.id === h.id ? null : (
          <article key={h.id} className="panel handout-card" aria-label={h.title}>
            <div className="spread">
              <strong className="member-name">{h.title}</strong>
              <span className={h.revealed ? "presence here" : "presence"}>{h.revealed ? "Shown to the party" : "Only you"}</span>
            </div>
            <details className="small" style={{ marginTop: 6 }}>
              <summary style={{ cursor: "pointer" }}>Read</summary>
              {h.imageId && <StoredImage id={h.imageId} alt={h.title} />}
              <HandoutPages title={h.title} pages={h.pages ?? []} picture={(id, alt) => <StoredImage id={id} alt={alt} />} />
              <Markdown text={h.body} />
            </details>
            <div className="row" style={{ marginTop: 8 }}>
              <button className={h.revealed ? "btn" : "btn btn-primary"} onClick={() => onReveal(h.id, !h.revealed)}>
                {h.revealed ? "Hide again" : "Show to the party"}
              </button>
              <button className="btn btn-quiet" onClick={() => setEditing({ id: h.id, title: h.title, body: h.body, imageId: h.imageId ?? null, pages: h.pages ?? [] })}>
                Edit
              </button>
              {confirm === h.id ? (
                <button className="btn btn-danger" onClick={() => onRemove(h.id)}>
                  Delete {h.title}
                </button>
              ) : (
                <button className="btn btn-quiet" onClick={() => setConfirm(h.id)}>
                  Delete
                </button>
              )}
            </div>
          </article>
        ),
      )}
      {editing ? (
        <form
          className="panel stack handout-card"
          onSubmit={(e) => {
            e.preventDefault();
            if (!editing.title.trim() || picture.busy) return;
            onSave({ id: editing.id, title: editing.title.trim(), body: editing.body, imageId: editing.imageId, pages: editing.pages });
            const kept = new Set(handoutImageIds(editing));
            for (const id of unsaved.current) if (!kept.has(id)) void deleteImage(id);
            unsaved.current.clear();
            setEditing(null);
          }}
        >
          <label className="field">
            <span>Title</span>
            <input className="input" value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} maxLength={120} placeholder="The ferryman's letter" />
          </label>
          <label className="field">
            <span>Text</span>
            <textarea
              className="input"
              style={{ minHeight: 160 }}
              value={editing.body}
              maxLength={HANDOUT_MAX_LENGTH}
              onChange={(e) => setEditing({ ...editing, body: e.target.value })}
              placeholder="Use **bold** and *italic*. A blank line starts a new paragraph."
            />
          </label>
          <div className="field">
            <span>Picture or PDF</span>
            {editing.imageId && <StoredImage id={editing.imageId} alt={`Picture for ${editing.title || "this handout"}`} />}
            <HandoutPages title={editing.title || "This handout"} pages={editing.pages} limit={1} picture={(id, alt) => <StoredImage id={id} alt={alt} />} />
            <div className="row">
              <button type="button" className="btn" disabled={Boolean(picture.busy)} onClick={() => pictureInput.current?.click()}>
                {picture.busy ?? (editing.pages.length ? "Replace PDF" : editing.imageId ? "Replace picture" : "Add a picture or PDF")}
              </button>
              {(editing.imageId || editing.pages.length > 0) && (
                <button type="button" className="btn btn-quiet" onClick={() => setEditing({ ...editing, imageId: null, pages: [] })}>
                  {editing.pages.length ? "Remove PDF" : "Remove picture"}
                </button>
              )}
            </div>
            <input
              ref={pictureInput}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf,.pdf"
              aria-label="Handout picture or PDF"
              hidden
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                const added: string[] = [];
                try {
                  if (isPdfFile(file)) {
                    // A PDF becomes pictures of its pages, here; the PDF itself is not kept or sent.
                    setPicture({ busy: "Reading the PDF…", error: null });
                    const pages = await pdfToPages(file, loadPdfReader, (done, total) => setPicture({ busy: `Turning the PDF into pages: ${done} of ${total}…`, error: null }));
                    for (const data of pages) {
                      const id = newId();
                      await saveImage(id, data);
                      added.push(id);
                    }
                    for (const id of added) unsaved.current.add(id);
                    setEditing((cur) => (cur ? { ...cur, imageId: null, pages: added } : cur));
                  } else {
                    setPicture({ busy: "Adding the picture…", error: null });
                    const id = newId();
                    await saveImage(id, await scaleHandoutImage(file));
                    unsaved.current.add(id);
                    setEditing((cur) => (cur ? { ...cur, imageId: id, pages: [] } : cur));
                  }
                  setPicture({ busy: null, error: null });
                } catch (err) {
                  for (const id of added) void deleteImage(id);
                  setPicture({ busy: null, error: (err as Error).message });
                }
              }}
            />
            {picture.error && <p className="error small">{picture.error}</p>}
          </div>
          <div className="row">
            <button className="btn btn-primary" disabled={!editing.title.trim() || Boolean(picture.busy)}>
              Save handout
            </button>
            <button type="button" className="btn" onClick={cancel}>
              Cancel
            </button>
          </div>
          <p className="muted small">Saving doesn't show it to anyone. Use Show to the party when you're ready.</p>
        </form>
      ) : (
        <button className="btn" style={{ marginTop: 10 }} onClick={() => setEditing({ id: newId(), title: "", body: "", imageId: null, pages: [] })}>
          Write a handout
        </button>
      )}
    </section>
  );
}

export function CombatPanel({
  combat,
  canStart,
  canPlace,
  creatures,
  partyConditions,
  onStart,
  onEnd,
  onNext,
  onPrevious,
  onAdd,
  onChange,
  onCondition,
  onRemove,
  onRoll,
}: {
  combat: Combat | null;
  canStart: boolean;
  canPlace: boolean;
  /** The DM's own creatures this campaign carries, for their stat blocks. */
  creatures: HomebrewCreature[];
  /** A party member's conditions, from their character as last shared (memberConditions). */
  partyConditions: (memberId: string) => string[] | null;
  onStart: () => void;
  onEnd: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onAdd: (list: NewCombatant[], placeOnMap: boolean, monster: { own?: HomebrewCreature }) => void;
  onChange: (id: string, patch: { initiative?: number | null; hidden?: boolean; hp?: { current: number; max: number } | null }) => void;
  /** A creature's condition: on for a number of its turns (null until removed), or off (false). */
  onCondition: (id: string, condition: string, rounds: number | null | false) => void;
  onRemove: (id: string) => void;
  onRoll: (r: Omit<SharedRoll, "id" | "at">) => void;
}) {
  const [statFor, setStatFor] = useState<string | null>(null);
  const statWho = combat?.combatants.find((c) => c.id === statFor);
  const monsters = useMonsters(Boolean(statFor) && !homebrewCreatureId(statWho?.monsterId));
  const [name, setName] = useState("");
  const [mod, setMod] = useState("0");
  const [hp, setHp] = useState("");
  const [hidden, setHidden] = useState(false);
  const [place, setPlace] = useState(true);
  const [confirmEnd, setConfirmEnd] = useState(false);
  if (!combat) {
    return (
      <section className="section panel">
        <h2>Combat</h2>
        <p className="muted small" style={{ marginTop: 4 }}>
          Starting combat adds every player's character and asks them to roll initiative on their sheet.
        </p>
        <button className="btn btn-primary" disabled={!canStart} onClick={onStart}>
          Start combat
        </button>
        {!canStart && <p className="muted small">Players join and share a character first.</p>}
      </section>
    );
  }
  const order = initiativeOrder(combat.combatants);
  const modifier = Number.parseInt(mod, 10);
  const maxHp = Number.parseInt(hp, 10);
  return (
    <section className="section panel" aria-label="Combat">
      <div className="spread" style={{ flexWrap: "wrap", gap: 8 }}>
        <h2>Combat, round {combat.round}</h2>
        <span className="row">
          <button className="btn" onClick={onPrevious} disabled={combat.turnId === null}>
            Previous
          </button>
          <button className="btn btn-primary" onClick={onNext} disabled={order.length === 0}>
            {combat.turnId === null ? "First turn" : "Next turn"}
          </button>
        </span>
      </div>
      <ol className="initiative dm-initiative" aria-label="Initiative order">
        {order.map((c) => (
          <li key={c.id} aria-current={c.id === combat.turnId ? "true" : undefined}>
            <input
              className="input init-input"
              inputMode="numeric"
              aria-label={`${c.name} initiative`}
              value={c.initiative ?? ""}
              placeholder="–"
              onChange={(e) => {
                const v = e.target.value.trim();
                const n = Number.parseInt(v, 10);
                onChange(c.id, { initiative: v === "" || Number.isNaN(n) ? null : n });
              }}
            />
            <span className="grow">
              {c.monsterId ? (
                <button className="wiki-link" aria-label={`Stat block for ${c.name}`} title="Open the stat block" onClick={() => setStatFor(c.id)}>
                  {c.name}
                </button>
              ) : (
                c.name
              )}
              <br />
              <span className="muted small">
                {c.memberId ? (c.initiative === null ? "Player, waiting for their roll" : "Player") : c.hidden ? "Hidden from players" : "Creature"}
                {c.memberId && partyConditions(c.memberId)?.length ? `, ${partyConditions(c.memberId)!.join(", ").toLowerCase()}` : ""}
                {c.ac ? `, AC ${c.ac}` : ""}
              </span>
            </span>
            {(c.hp || !c.memberId) && (
            <span className="combat-controls">
            {c.hp && (
              <span className="row" style={{ gap: 4, alignItems: "center", flexWrap: "nowrap" }}>
                <button className="btn btn-quiet" aria-label={`${c.name} loses 1 HP`} onClick={() => onChange(c.id, { hp: { ...c.hp!, current: Math.max(0, c.hp!.current - 1) } })}>
                  −
                </button>
                <input
                  className="input init-input"
                  inputMode="numeric"
                  aria-label={`${c.name} hit points`}
                  value={c.hp.current}
                  onChange={(e) => {
                    const n = Number.parseInt(e.target.value, 10);
                    if (!Number.isNaN(n)) onChange(c.id, { hp: { ...c.hp!, current: Math.max(0, n) } });
                  }}
                />
                <span className="muted small">/ {c.hp.max}</span>
              </span>
            )}
            {!c.memberId && (
              <span className="combat-actions">
                <button className="btn btn-quiet small" onClick={() => onChange(c.id, { hidden: !c.hidden })}>
                  {c.hidden ? "Reveal" : "Hide"}
                </button>
                <button className="btn btn-quiet small" aria-label={`Remove ${c.name}`} onClick={() => onRemove(c.id)}>
                  Remove
                </button>
              </span>
            )}
            </span>
            )}
            {!c.memberId && <CreatureConditions combat={combat} who={c} onCondition={(cond, rounds) => onCondition(c.id, cond, rounds)} />}
          </li>
        ))}
      </ol>
      <BestiaryAdd existing={combat.combatants.map((c) => c.name)} canPlace={canPlace} onAdd={onAdd} extra={creatures} />
      {statFor &&
        (() => {
          const who = statWho;
          const ownId = homebrewCreatureId(who?.monsterId);
          const own = ownId ? creatures.find((x) => x.id === ownId) : undefined;
          const monster = own ? creatureMonster(own) : Array.isArray(monsters) ? monsters.find((m) => m.id === who?.monsterId) : undefined;
          return (
            <Drawer title={who?.name ?? "Stat block"} onClose={() => setStatFor(null)}>
              {!who ? <p className="muted">That creature has left the fight.</p> : ownId && !own ? <p className="notice">This creature's stat block isn't in this campaign. Add it again from your library, in Prepare → Library.</p> : monster && who ? <StatBlock monster={monster} who={who.name} hp={who.hp} onRoll={onRoll} /> : monsters === "unavailable" ? <p className="notice">The stat block isn't on this computer yet. Open the studio once while online and the bestiary is kept for play without internet.</p> : <p className="muted">Loading the stat block…</p>}
            </Drawer>
          );
        })()}
      <form
        className="row"
        style={{ marginTop: 12, alignItems: "end" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim() || Number.isNaN(modifier)) return;
          const roll = rollDice(`1d20${modifier >= 0 ? "+" : ""}${modifier}`).total;
          onAdd([{ id: newId(), name: name.trim(), initiative: roll, hidden, hp: maxHp > 0 ? { current: maxHp, max: maxHp } : null }], canPlace && place, {});
          setName("");
          setHp("");
        }}
      >
        <label className="field" style={{ flex: 2, minWidth: 140 }}>
          <span>Creature</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ogre" maxLength={60} />
        </label>
        <label className="field" style={{ width: 90 }}>
          <span>Init bonus</span>
          <input className="input" inputMode="numeric" value={mod} onChange={(e) => setMod(e.target.value)} />
        </label>
        <label className="field" style={{ width: 90 }}>
          <span>HP</span>
          <input className="input" inputMode="numeric" value={hp} onChange={(e) => setHp(e.target.value)} />
        </label>
        <label className="row" style={{ alignItems: "center", gap: 6, minHeight: 44 }}>
          <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
          <span>Hidden</span>
        </label>
        {canPlace && (
          <label className="row" style={{ alignItems: "center", gap: 6, minHeight: 44 }}>
            <input type="checkbox" checked={place} onChange={(e) => setPlace(e.target.checked)} />
            <span>Place on the map</span>
          </label>
        )}
        <button className="btn" disabled={!name.trim() || Number.isNaN(modifier)}>
          Add and roll
        </button>
      </form>
      <div style={{ marginTop: 12 }}>
        {confirmEnd ? (
          <span className="row">
            <button
              className="btn btn-danger"
              onClick={() => {
                setConfirmEnd(false);
                onEnd();
              }}
            >
              End combat
            </button>
            <button className="btn" onClick={() => setConfirmEnd(false)}>
              Keep fighting
            </button>
          </span>
        ) : (
          <button className="btn btn-quiet" onClick={() => setConfirmEnd(true)}>
            End combat
          </button>
        )}
      </div>
    </section>
  );
}

/** Reads a rounds field: a whole number from 1 up, or blank for "until removed". undefined when it isn't either. */
function parseRounds(text: string): number | null | undefined {
  const v = text.trim();
  if (v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= CONDITION_ROUNDS_MAX ? n : undefined;
}

/**
 * A creature's conditions, inside its row in the turn order: what it has and for how long, folded to one line,
 * opening to change a duration, remove one or add another. Players see the names only.
 */
function CreatureConditions({ combat, who, onCondition }: { combat: Combat; who: Combatant; onCondition: (condition: string, rounds: number | null | false) => void }) {
  const [lasts, setLasts] = useState("");
  const rounds = parseRounds(lasts);
  const active = who.conditions ?? [];
  const has = new Set(active.map((x) => x.name));
  const left = (x: (typeof active)[number]) => conditionRoundsLeft(combat, who.id, x);
  const line = active.map((x) => {
    const n = left(x);
    return n === null ? x.name : `${x.name}, ${n} round${n === 1 ? "" : "s"} left`;
  });
  return (
    <details className="small creature-conditions">
      <summary>{active.length ? line.join("; ") : "Conditions"}</summary>
      {active.length > 0 && (
        <div className="creature-condition-list" role="group" aria-label={`${who.name}'s conditions`}>
          {active.map((x) => (
            <div key={x.name} className="row">
              <span className="grow">{x.name}</span>
              <input
                className="input init-input"
                inputMode="numeric"
                aria-label={`Rounds of ${x.name.toLowerCase()} left for ${who.name}, empty until removed`}
                value={left(x) ?? ""}
                placeholder="–"
                onChange={(e) => {
                  const n = parseRounds(e.target.value);
                  if (n !== undefined) onCondition(x.name, n);
                }}
              />
              <span className="muted">rounds left</span>
              <button className="btn btn-quiet small" aria-label={`Remove ${x.name.toLowerCase()} from ${who.name}`} onClick={() => onCondition(x.name, false)}>
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
      <label className="row" style={{ alignItems: "center", gap: 6, marginTop: 6 }}>
        <span>New condition lasts</span>
        <input className="input init-input" inputMode="numeric" aria-label={`Rounds a new condition lasts on ${who.name}, empty until removed`} value={lasts} placeholder="–" onChange={(e) => setLasts(e.target.value)} />
        <span>rounds</span>
      </label>
      <p className="muted" style={{ margin: "4px 0" }}>
        {rounds === undefined ? `Rounds must be a whole number from 1 to ${CONDITION_ROUNDS_MAX}.` : rounds === null ? "Leave rounds empty to keep a condition until you remove it." : rounds === 1 ? `Ends when ${who.name}'s turn ends.` : `Ends when ${who.name}'s turn has ended ${rounds} times.`}
      </p>
      <div className="row" role="group" aria-label={`Add a condition to ${who.name}`}>
        {CONDITIONS.filter((x) => !has.has(x)).map((x) => (
          <button key={x} className="chip" disabled={rounds === undefined} onClick={() => onCondition(x, rounds ?? null)}>
            {x}
          </button>
        ))}
      </div>
    </details>
  );
}

/**
 * Inviting a co-DM (ADR 0009): someone who helps run the game from their own computer. Their link is separate from
 * the players' one; ending access stops it at once and drops every co-DM.
 */
function CoDmInvite({
  campaign,
  url,
  here,
  offline,
  onInvite,
  onEnd,
  onName,
  startLan,
}: {
  campaign: StudioCampaign;
  url: string | null;
  here: string[];
  offline: boolean;
  onInvite: () => void;
  onEnd: () => void;
  onName: (name: string) => void;
  startLan: () => Promise<{ code: string; accept: (reply: string) => Promise<{ player: string }>; cancel: () => void }>;
}) {
  const [copied, setCopied] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [name, setName] = useState(campaign.dmName ?? "");
  const coDms = Object.values(campaign.coDms ?? {}).sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
  // Ending access works with or without internet: it ends co-DMs on the local network too.
  const endAccess = confirmEnd ? (
    <>
      <button
        className="btn btn-danger"
        onClick={() => {
          setConfirmEnd(false);
          setCopied(false);
          onEnd();
        }}
      >
        End co-DM access now
      </button>
      <button className="btn" onClick={() => setConfirmEnd(false)}>
        Keep it
      </button>
    </>
  ) : (
    <button className="btn btn-quiet" onClick={() => setConfirmEnd(true)}>
      End co-DM access
    </button>
  );
  return (
    <section className="section panel" aria-label="Co-DM">
      <h2>Co-DM</h2>
      <p className="muted small" style={{ marginTop: 4 }}>
        A co-DM helps run the game from their own computer: the fight, the map in play, handouts and secret rolls. They see everything you see, secrets included. Preparing, deleting, backups and invites stay with you.
      </p>
      {coDms.length > 0 && (
        <ul className="rows" aria-label="Co-DMs">
          {coDms.map((d) => (
            <li key={d.userId} className="resource spread">
              <strong>{d.name}</strong>
              <span className={here.includes(d.userId) ? "presence here" : "presence"}>{here.includes(d.userId) ? "Here" : "Away"}</span>
            </li>
          ))}
        </ul>
      )}
      {!campaign.coDmInvite ? (
        <button className="btn" onClick={onInvite}>
          Invite a co-DM
        </button>
      ) : (
        <>
          <form
            className="row"
            style={{ alignItems: "end" }}
            onSubmit={(e) => {
              e.preventDefault();
              onName(name);
            }}
          >
            <label className="field" style={{ flex: 1, minWidth: 180, maxWidth: 360 }}>
              <span>Your name, as co-DMs see it</span>
              <input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onBlur={() => name !== (campaign.dmName ?? "") && onName(name)} placeholder={DEFAULT_DM_NAME} />
            </label>
          </form>
          {url ? (
            <div className="invite">
              <QrCode text={url} label="QR code of the co-DM link" />
              <div className="stack" style={{ minWidth: 0, flex: 1 }}>
                <input className="input" readOnly value={url} aria-label="Co-DM link" onFocus={(e) => e.currentTarget.select()} />
                <div className="row">
                  <button
                    className="btn"
                    onClick={() =>
                      navigator.clipboard?.writeText(url).then(
                        () => setCopied(true),
                        () => setCopied(false),
                      )
                    }
                  >
                    {copied ? "Copied" : "Copy co-DM link"}
                  </button>
                  {endAccess}
                </div>
                <p className="muted small">The co-DM opens this in a browser on a computer, with your studio open here. It's not for players: anyone with it sees your secrets.</p>
              </div>
            </div>
          ) : (
            <>
              <p className="muted">{offline ? "The co-DM link appears when this computer is back online. A co-DM on this Wi-Fi can still join without internet." : "Preparing the co-DM link…"}</p>
              {offline && <div className="row">{endAccess}</div>}
            </>
          )}
          {/* A new invite key makes a new handshake: a code made for the old one is gone with it. */}
          <LanInvite key={campaign.coDmInvite.key} start={startLan} connected={here} who="co-dm" />
        </>
      )}
    </section>
  );
}
