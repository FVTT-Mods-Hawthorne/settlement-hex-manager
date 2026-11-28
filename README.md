# Settlement Tile Manager — v0.3.4 beta

A Foundry VTT v14 viewer and editor for tiles owned by **Settlement Core**. This module supplies the map UI; Settlement Core is the single source of truth for tile records, terrain and tag definitions, exploration, discoverables, calculated DCs, player visibility, building slots, and persistence.

## Requirements

- Foundry VTT 14.
- [Settlement Core](https://github.com/FVTT-Mods-Hawthorne/settlement-core-module) 0.3.3 or later.
- Optional: [Settlement Manager](https://github.com/FridgeboyAI/settlement-manager-module/tree/test). Both modules operate on the same Core tiles.

Install using:

`https://raw.githubusercontent.com/FVTT-Mods-Hawthorne/settlement-hex-manager/main/module.json`

Foundry should offer to install Settlement Core from the dependency declared in `module.json`.

This permanent manifest URL is also the automatic-update channel. Release ZIP URLs remain version-specific.

## What it does

Enable **Tile Viewer** in Scene controls, then click a Scene grid tile.

- Green outline: currently hovered tile.
- No persistent outline: unexplored tile.
- No persistent outline: zero successful Explores, including revealed tiles.
- Blue outline: revealed tile with one to five successful Explores.
- Gold outline: fully explored tile with six or more successful Explores.
- Gold outline with an inset white outline: a Secure tile, using Settlement Core's Security rule.
- No outlines or click interception while Tile Viewer mode is off.

The Tile Viewer renders terrain, Core tags, cleared/claimed state, and DCs from the selected Core tile. Travel, Explore, and Forage are marked **Core** when calculated normally and **Override** when the GM supplied an exact tile value. Work and Improve use Settlement Core's activity DCs. Player Notes are always included in the player-facing viewer and begin expanded, with a header that can collapse the section.

Viewer typography uses Arial in black with a clear hierarchy: the tile name is level 1, section names are level 2, value names are level 3, and body copy is 12px. Player and GM Notes place their collapse arrow beneath the section title. Dividers separate Explore actions, Teams, and Discoverables.

GMs can record a successful Explore directly from the Viewer with **+1 Explore** or **+2 Critical Explore**. Discoverables show their Core Work profile: produced resource, die, DC, improvement effects, and improvement levels used versus tier.

The GM editor uses Settlement Core's live registries for:

- Terrain choices, per-tile Difficulty adjustment, and optional exact Travel, Explore, and Forage DC overrides.
- Pathfinder-style tag entry for Boolean, state-valued, and custom Core tile tags.
- Revealed state and successful Explore count.
- Discoverable types, names, tiers, modifiers, and found state.
- Travel, Explore, and Forage DCs.
- Security from finished Core buildings.

Tile Manager adds presentation fields without competing with Core:

- Tile image, region, zone, owner, cleared, and claimed.
- Points of Interest with an image, plain-text description, and player visibility.
- Plain Player Notes and GM Notes.

## Settlement Manager interoperability

Settlement Manager's Hex Buildings panel reads the same Core tile returned by `settlement-core.api.getTile(sceneId, key)`.

- Tile Manager never writes its own tile database.
- Saving a tile preserves Core's tile building slots.
- Saving discoverables preserves each discoverable's Settlement Manager improvement slots and notes.
- Tile Manager does not define or calculate building effects, Security, Work profiles, or settlement state.
- When Tile Viewer and Hex Buildings modes are both active, a click may open both windows; Tile Manager no longer stops the event before Settlement Manager receives it.

## Optional Teams display

When Settlement Teams is active and exposes `getTeams()`, Tile Viewer lists teams whose `location.sceneId` and `location.hexKey` match the selected tile. It refreshes on `settlementTeams.changed`. Settlement Teams is not a declared dependency; all tile, exploration, and Secure-state rules still come from Settlement Core.

## Visibility

Settlement Core publishes the player-safe copy. Tile Manager does not maintain a second public database.

- Unrevealed tiles are absent for players.
- Unfound discoverables and GM Notes are removed by Core.
- Visible Points of Interest are stored in `tile.ext.settlement-hex-manager.public`.
- The complete Point of Interest list is stored in `tile.ext.settlement-hex-manager.gm`.

## Upgrade from v0.2.2.8

On the first load with a hosting GM and Settlement Core active, Tile Manager looks for its old private journal and copies tiles that do not already exist in Core. Existing Core tiles win and are never overwritten. The old journal remains untouched as a backup.

Legacy conversion maps common terrain/tag names, exploration state, discoverables, notes, images, and Points of Interest. Old free-text discoverable improvements are retained in the discoverable notes; Settlement Manager building slots cannot be inferred from those labels.

## Public API

```js
const tiles = game.modules.get("settlement-hex-manager").api;
```

- `tiles.showTileViewer()` opens the current viewer.
- `tiles.getTile(sceneId, key)` returns the UI view of the Core tile.
- `await tiles.saveTile(sceneId, key, draft)` saves through Core's GM-hosted pipeline.
- `tiles.neighbors(sceneId, key)` returns adjacent `"row,col"` keys for the currently displayed Scene using Foundry's grid geometry.
- `await tiles.deleteTile(sceneId, key)` clears Tile Manager's presentation extension while preserving the shared Core tile. `clearTilePresentation` is an explicit alias.
- `tiles.core` exposes the connected Settlement Core API for diagnostics only.

Every accepted tile click also fires `settlementHexManager.tileSelected` with `{ sceneId, key }`, allowing Teams and Settlement Manager to react without adding another canvas listener.

For rules, building, settlement, or raw tile operations, use `game.modules.get("settlement-core").api` directly.

## Creating Landmark Feature entries

Landmark Features are **Items**, not Journal Entries. To create one:

1. Open Foundry's **Items** directory in the right sidebar.
2. Select **Create Item**.
3. Enter the landmark's name.
4. Choose **Landmark Feature** as the Item type.
5. Create the Item, open it, and enter its description.
6. Use folders in the Items directory to organize landmarks by region, settlement, or campaign chapter.

Tile Points of Interest are still edited directly in Tile Manager. Landmark Feature Items are independent reusable records and are not automatically attached to a tile.

On the first host-GM load, legacy Items whose subtype is `settlement-hex-manager.landmarkFeature` are automatically moved to the plain `landmarkFeature` subtype. Items are updated in place whenever Foundry permits it.

## Development

```sh
node --test tests/core.test.mjs
node --check scripts/core.mjs
node --check scripts/module.mjs
```

See [HANDOFF.md](HANDOFF.md) for schemas, ownership boundaries, lifecycle hooks, migration rules, and extension guidance.

## License

MIT. See [LICENSE](LICENSE).

