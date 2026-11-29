/**
 * The demo campaign: "The Dark Lamp", a short adventure written for Mimic Box, so a DM's first visit to the studio
 * has a whole campaign to look through and run instead of an empty screen. It is an ordinary campaign once made:
 * the DM owns it, can change any of it and can delete it.
 *
 * The story, for the DM: the Tide Lamp, Saltmere's lighthouse, went dark three nights ago. Teodric Venn, a
 * friendly chandler on the docks, leads a gang of wreckers, the Lantern Men; he stole the lighthouse's great lens
 * so ships would run onto the reef, and he hides it in the old cistern under his shop. The harbourmaster, Marla
 * Quill, hires the party, though she has been taking Venn's silver. The party are ambushed on the docks, follow
 * the gang down through the chandlery's trapdoor, face Venn in the dark cistern and carry the lens home.
 *
 * Everything here is original, except the creatures' numbers, which come from the SRD 5.2.1 bestiary (CC-BY-4.0).
 * Everything starts hidden from players, as anything the DM prepares does. This file is pure: the studio draws the
 * pictures and stores them (create.ts).
 */
import { figureForType, type Adventure, type ArtPiece, type Encounter, type EncounterGroup, type Handout, type HostCampaign, type MapScene, type Scene, type WorldEntry } from "@mimicbox/table";
import type { MonsterDef } from "@mimicbox/ruleset-dnd5e";
import { CISTERN, DOCKS, doorCells, planColumns, planRows, wallCells, type DemoLayout } from "./layouts";
import type { DemoArt } from "./draw";

export const DEMO_NAME = "The Dark Lamp (demo)";

/** The SRD's attribution, carried on the adventure because its fights use SRD creatures. */
export const DEMO_ATTRIBUTION = "Its creatures come from the SRD 5.2.1 by Wizards of the Coast LLC, under CC-BY-4.0.";

/** The SRD monsters the demo's fights use, by id. */
export const DEMO_MONSTERS = ["bandit", "tough", "pirate", "giant-crab"] as const;

export interface DemoBuild {
  campaign: HostCampaign;
  /** Maps to draw from their plans, and store as tiles under the map's id. */
  maps: { id: string; layout: DemoLayout }[];
  /** Pictures to draw and store under their id: scene art and a world page's picture. */
  pictures: { id: string; art: DemoArt }[];
}

type Monster = Pick<MonsterDef, "id" | "name" | "type" | "ac" | "hp" | "initiative" | "xp">;

const NPC_COLOR = "#C9973F";

function mapFrom(l: DemoLayout, id: string, newId: () => string, tokens: { name: string; x: number; y: number }[]): MapScene {
  return {
    id,
    name: l.name,
    width: planColumns(l) * l.cell,
    height: planRows(l) * l.cell,
    grid: { size: l.cell, offsetX: 0, offsetY: 0, kind: "square" },
    revealed: [],
    tokens: tokens.map((t) => ({ id: newId(), name: t.name, x: t.x, y: t.y, memberId: null, hidden: false, color: NPC_COLOR, figure: "humanoid" as const })),
    walls: wallCells(l),
    doors: doorCells(l),
    explore: { on: true, radius: l.explore },
    pins: l.pins.map((p) => ({ ...p, id: newId() })),
    ...(l.dark ? { dark: true } : {}),
    lights: l.lights.map((x) => ({ ...x, id: newId() })),
  };
}

/** Builds the demo campaign. `monsters` is the SRD bestiary (or at least DEMO_MONSTERS). */
export function buildDemoCampaign(opts: { newId: () => string; room: string; key: string; monsters: readonly Monster[] }): DemoBuild {
  const { newId } = opts;
  const now = new Date().toISOString();
  const monster = (id: (typeof DEMO_MONSTERS)[number]) => {
    const m = opts.monsters.find((x) => x.id === id);
    if (!m) throw new Error(`The bestiary has no ${id}, so the demo campaign couldn't be made.`);
    return m;
  };
  const group = (id: (typeof DEMO_MONSTERS)[number], count: number, name?: string, hidden = false): EncounterGroup => {
    const m = monster(id);
    return { id: newId(), name: name ?? m.name, count, hidden, monsterId: m.id, initiativeBonus: m.initiative.bonus, hp: m.hp.average, hpFormula: m.hp.formula.replace(/\s+/g, " "), ac: m.ac, xp: m.xp, ...(figureForType(m.type) ? { figure: figureForType(m.type) } : {}) };
  };

  // ----- maps -----
  const docksId = newId();
  const cisternId = newId();
  const maps = [
    mapFrom(DOCKS, docksId, newId, [
      { name: "Marla Quill", x: 4, y: 3 },
      { name: "Teodric Venn", x: 12, y: 2 },
    ]),
    mapFrom(CISTERN, cisternId, newId, []),
  ];

  // ----- pictures -----
  const harbourArt = newId();
  const harbourPage = newId();
  const lensArt = newId();
  const art: ArtPiece[] = [
    { id: newId(), imageId: harbourArt, caption: "Saltmere harbour at dusk" },
    { id: newId(), imageId: lensArt, caption: "The great lens in the cistern" },
  ];

  // ----- world -----
  const block = (text: string) => ({ id: newId(), text, revealed: false });
  const entry = (e: Pick<WorldEntry, "kind" | "title" | "parentId"> & { blocks: string[]; image?: string }): WorldEntry => ({
    id: newId(),
    kind: e.kind,
    title: e.title,
    parentId: e.parentId,
    revealed: false,
    blocks: e.blocks.map(block),
    questStatus: e.kind === "quest" ? "active" : null,
    image: e.image ? { id: e.image, revealed: false } : null,
    updatedAt: now,
  });
  const harbour = entry({
    kind: "place",
    title: "Saltmere harbour",
    parentId: null,
    image: harbourPage,
    blocks: [
      "A fishing town of grey stone and tarred timber, built around a horseshoe harbour. Its lighthouse, the Tide Lamp, has guided boats past the Teeth, the reef at the harbour mouth, for two hundred years.",
      "Netmender's Row runs along the quay: the harbour office, kept by [[Marla Quill]]; the chandlery of [[Teodric Venn]]; the Gull and Anchor; and a warehouse that never seems to empty.",
      "Under the Row lies the town's old cistern, sealed when the new wells were dug. A tunnel from it opens into a sea cave below the quay, and someone has been using it.",
    ],
  });
  const marla = entry({
    kind: "person",
    title: "Marla Quill",
    parentId: harbour.id,
    blocks: [
      "The harbourmaster: sharp-eyed, fifty, with a voice that carries across the whole harbour. She keeps the Tide Lamp's keys and the town's patience.",
      "She offers 50 gold pieces to whoever finds out why the Tide Lamp went dark, and 100 more if it burns again.",
      "For a year Marla has taken silver from [[Teodric Venn]] to look away from boats that land after dark. She thought it was brandy. Now a ship has broken on the Teeth, and she's afraid of what she let in.",
      "If the party press her and promise to keep her name out of it, she tells them Venn's cellar runs deeper than any chandler needs.",
    ],
  });
  const venn = entry({
    kind: "person",
    title: "Teodric Venn",
    parentId: harbour.id,
    blocks: [
      "A cheerful chandler who sells lamp oil, rope and tar on Netmender's Row. He knows everyone's boat and everyone's debts.",
      "Venn leads the Lantern Men, a gang of wreckers. He stole the great lens from the Tide Lamp so ships would run onto the Teeth, and brings their cargo in through the sea cave.",
      "He keeps the lens in the vault of the old cistern, waiting for a glassmaker up the coast to pay for it. A trapdoor behind his counter leads down.",
    ],
  });
  const quest = entry({
    kind: "quest",
    title: "Relight the Tide Lamp",
    parentId: null,
    blocks: [
      "Find out why Saltmere's lighthouse went dark and make it shine again before another ship is lost. [[Marla Quill]] is paying.",
      "The lamp's great lens is gone. It lies in the vault under the chandlery of [[Teodric Venn]]; carrying it back to the lighthouse finishes the quest.",
    ],
  });
  const world = [harbour, marla, venn, quest];

  // ----- handouts -----
  const handout = (title: string, body: string): Handout => ({ id: newId(), title, body, revealed: false, revealedAt: null, createdAt: now, imageId: null });
  const notice = handout(
    "Notice from the harbour office",
    [
      "**By order of the harbourmaster of Saltmere**",
      "",
      "The Tide Lamp has been dark these three nights. A reward of **50 gold pieces** is offered for news of who darkened it, and **100 more** when it burns again.",
      "",
      "Ask for Marla Quill at the harbour office, Netmender's Row.",
      "",
      "*No questions asked of those who come forward.*",
    ].join("\n"),
  );
  const log = handout(
    "The lighthouse keeper's log",
    [
      "*The last page, in a shaking hand:*",
      "",
      "Third night of the new moon. Lamp trimmed at dusk, burning well. Near midnight, a boat with no light under the rock. Men on the stair. I hid in the oil store like a coward.",
      "",
      "When I came up the lamp was out and the lens was gone, the whole great glass, frame and all. I heard a cart on the causeway, going towards the Row.",
      "",
      "*No ship should try the Teeth until it burns again.*",
    ].join("\n"),
  );
  const tally = handout(
    "A smuggler's tally",
    [
      "*A greasy slip of paper from a fallen bandit's boot:*",
      "",
      "| Night | Ship | Taken |",
      "| --- | --- | --- |",
      "| First | *Kestrel* | wine, 12 casks |",
      "| Second | *Merrow's Luck* | wool and dyed cloth |",
      "| Third | none | lamp went dark too early, no ship came |",
      "",
      "*Down through the shop. Mind the crabs. Glass stays in the vault till the glassman pays. T.*",
    ].join("\n"),
  );
  const handouts = [notice, log, tally];

  // ----- encounters -----
  const ambush: Encounter = {
    id: newId(),
    name: "Ambush on Netmender's Row",
    notes:
      "Three bandits wait in the alley beside the Gull and Anchor, the bruiser behind the crates. They want the party scared off, not dead: when two fall, the rest run for the chandlery and down the trapdoor. One carries the smuggler's tally.",
    mapId: docksId,
    groups: [group("bandit", 3), group("tough", 1, "Lantern Man bruiser")],
    updatedAt: now,
  };
  const cistern: Encounter = {
    id: newId(),
    name: "Venn in the cistern",
    notes:
      "Venn fights from the far side of the pool and calls the crabs up when the party come close. The giant crabs are hidden until they surface. If Venn drops below half his hit points he runs for the sea cave and the boat.",
    mapId: cisternId,
    groups: [group("pirate", 1, "Teodric Venn"), group("giant-crab", 2, "Giant Crab", true)],
    updatedAt: now,
  };
  const encounters = [ambush, cistern];

  // ----- the adventure and its scenes -----
  const adventure: Adventure = {
    id: newId(),
    title: "The Dark Lamp",
    summary: `One evening for two to four level 1 characters: who darkened Saltmere's lighthouse? It ends when the great lens burns again, or Venn's gang gets it away to sea. ${DEMO_ATTRIBUTION}`,
  };
  const scene = (s: Omit<Scene, "id" | "done" | "adventureId">): Scene => ({ id: newId(), done: false, adventureId: adventure.id, ...s });
  const scenes: Scene[] = [
    scene({
      title: "A dark harbour",
      notes: [
        "Night, three days after the Tide Lamp went dark. The party answer the notice at the harbour office on Netmender's Row.",
        "",
        "- Show **Notice from the harbour office** as they arrive. Marla offers the reward and shows them **The lighthouse keeper's log**.",
        "- Reveal [[Saltmere harbour]], [[Marla Quill]] and the quest as the party learn of them.",
        "- **Insight DC 13**: Marla is hiding something: her last two paragraphs, which stay yours unless she confesses.",
        "- To begin: add the party's tokens on the map, outside the harbour office. The street shows as they look around.",
      ].join("\n"),
      mapId: docksId,
      encounterId: null,
      handoutIds: [notice.id, log.id],
      entryIds: [harbour.id, marla.id, quest.id],
    }),
    scene({
      title: "Trouble on Netmender's Row",
      notes: [
        "As the party pass the Gull and Anchor, the Lantern Men try to scare them off.",
        "",
        "- Run **Ambush on Netmender's Row**, then move the bandits to the alley and the crates (your pins mark the spots).",
        "- A fallen bandit carries **A smuggler's tally**: show it.",
        "- If the party knock at the chandlery, Venn is all smiles: he heard a scuffle. **Insight DC 12** sees him sweat.",
        "- For a moonless night, make this map dark: the three street lamps light it.",
      ].join("\n"),
      mapId: docksId,
      encounterId: ambush.id,
      handoutIds: [tally.id],
      entryIds: [venn.id],
    }),
    scene({
      title: "Under the chandlery",
      notes: [
        "The trapdoor behind Venn's counter opens on stairs into the old cistern. It is dark: only the braziers, the vault's lantern and the glow in the sea cave give light, so darkvision and torches matter.",
        "",
        "- Venn waits in the hall with any bandits who ran. Two giant crabs lie hidden in the pool.",
        "- The vault door is locked: Venn has the key, or **Thieves' Tools DC 13**, or **Strength DC 15** to force it.",
        "- The lens sits on its frame in the vault. It weighs 60 pounds and takes two to carry.",
        "- Put **The great lens in the cistern** up on the table display when they open the vault.",
      ].join("\n"),
      mapId: cisternId,
      encounterId: cistern.id,
      handoutIds: [],
      entryIds: [quest.id],
    }),
    scene({
      title: "Light on the water",
      notes: [
        "Back up the causeway to the lighthouse with the lens. When the beam sweeps the harbour again, the town comes out to watch. Put **Saltmere harbour at dusk** up on the table display.",
        "",
        "- Marla pays the reward, and a little more if the party kept her secret.",
        "- If Venn escaped through the sea cave, he will be back: a thread for your next adventure.",
        "- Mark the quest done, then end the session to write its recap.",
      ].join("\n"),
      mapId: null,
      encounterId: null,
      handoutIds: [],
      entryIds: [quest.id, marla.id],
    }),
  ];

  const campaign: HostCampaign = {
    id: newId(),
    name: DEMO_NAME,
    room: opts.room,
    key: opts.key,
    members: {},
    rolls: [],
    handouts,
    combat: null,
    world,
    encounters,
    maps,
    activeMapId: null,
    sessions: [],
    scenes,
    currentSceneId: null,
    adventures: [adventure],
    art,
    shownArtId: null,
    seen: {},
    createdAt: now,
    updatedAt: now,
  };
  return {
    campaign,
    maps: [
      { id: docksId, layout: DOCKS },
      { id: cisternId, layout: CISTERN },
    ],
    pictures: [
      { id: harbourArt, art: "harbour" },
      { id: harbourPage, art: "harbour" },
      { id: lensArt, art: "cistern" },
    ],
  };
}
