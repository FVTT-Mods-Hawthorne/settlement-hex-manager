import { MODULE_ID as ID, CORE_ID, CORE_MIN_VERSION, uid, keyOf, checkCoreApi, viewTile, toCorePatch, migrateLegacyHex } from "./core.mjs";

const LANDMARK_TYPE = "landmarkFeature";
const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const clone = value => structuredClone(value);
const gm = () => !!game.user?.isGM;
const sceneId = () => canvas?.scene?.id || "";
const notify = (message, type = "info") => ui.notifications?.[type]?.(String(message));
const debug = (event, details = {}) => { try { if (game.settings.get(ID, "debugLogging")) console.debug(`[${ID}] ${event}`, details); } catch {} };
const button = (action, label, attrs = "") => `<button type="button" data-action="${esc(action)}" ${attrs}>${esc(label)}</button>`;
const field = (label, name, value, type = "text") => `<label>${esc(label)}<input type="${type}" name="${esc(name)}" value="${esc(value)}"></label>`;
const check = (label, name, value) => `<label class="shm-check"><input type="checkbox" name="${esc(name)}" ${value ? "checked" : ""}>${esc(label)}</label>`;
const image = (src, cls = "shm-thumb") => src ? `<img class="${cls}" src="${esc(src)}" alt="">` : `<span class="${cls} shm-placeholder">◇</span>`;
const imageField = (label, name, value) => `<label class="shm-image-field">${esc(label)}<span class="shm-image-controls"><input type="text" name="${esc(name)}" value="${esc(value)}"><button type="button" data-action="pick-image" data-target="${esc(name)}" data-type="image">Browse…</button></span></label>`;
const valueOf = (name, root = modal) => root?.querySelector(`[name="${CSS.escape(name)}"]`)?.value ?? "";
const slug = value => String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

let coreApi = null, coreStatus = { ok: false, version: "", missing: ["api"] };
let active = null, modal = null, hoverKey = null, tileViewerMode = false, canvasElement = null, canvasHandlers = [], graphics = null;

function connectCore(api = game.modules.get(CORE_ID)?.api) {
  coreApi = api || null;
  coreStatus = checkCoreApi(coreApi);
  return coreStatus;
}
function core() {
  if (!coreApi) connectCore();
  if (!coreStatus.ok) throw Error(`Settlement Core ${CORE_MIN_VERSION}+ must be active${coreStatus.missing.length ? ` (missing ${coreStatus.missing.join(", ")})` : ""}`);
  return coreApi;
}
const definitions = kind => { try { return core().all(kind).slice().sort((a, b) => String(a.label || a.id).localeCompare(String(b.label || b.id))); } catch { return []; } };
const definition = (kind, id) => { try { return core().get(kind, id); } catch { return null; } };
const existingTile = (sid, key) => { try { return core().getTile(sid, key); } catch { return null; } };
function displayTile(sid, key) {
  const tile = existingTile(sid, key);
  if (!tile) return null;
  const security = core().tileSecurity(sid, key), fullyExplored = core().isFullyExplored(sid, key);
  const population = core().getSettlements().filter(settlement => settlement.home?.sceneId === sid && (settlement.home?.key === key || settlement.home?.hexKey === key)).reduce((total, settlement) => total + (Number(settlement.population) || 0), 0);
  const secure = core().isSecure(security, population);
  const view = viewTile(tile, { isGM: gm(), dcs: core().tileDCs(sid, key), security, fullyExplored });
  view.secure = secure;
  view.explorationState = secure ? "Secured" : fullyExplored ? "Explored" : tile.revealed || tile.explores > 0 ? "Revealed" : "Unexplored";
  return view;
}
function teamsApi() { const module = game.modules.get("settlement-teams"); return module?.active && typeof module.api?.getTeams === "function" ? module.api : null; }
function teamsAt(sid, key) { try { return (teamsApi()?.getTeams() || []).filter(team => team.location?.sceneId === sid && team.location?.hexKey === key); } catch (error) { debug("optional Teams lookup failed", { sceneId: sid, key, error: error.message }); return []; } }
function dataChanged() { renderOverlay(); if (modal?.isConnected) renderModal(); }
async function clearPresentation(sid, key) {
  const tile = existingTile(sid, key); if (!tile) return false;
  const ext = clone(tile.ext || {}); delete ext[ID];
  await core().saveTile(sid, key, { ext });
  return true;
}

function options(items, selected, includeUnknown = true) {
  const list = [...items];
  if (includeUnknown && selected && !list.some(item => item.id === selected)) list.unshift({ id: selected, label: selected });
  return list.map(item => `<option value="${esc(item.id)}" ${item.id === selected ? "selected" : ""}>${esc(item.label || item.id)}</option>`).join("");
}
function featureRow(feature = { id: uid(), name: "", thumbnail: "", description: "", revealed: false }) {
  const imageName = `feature-image-${feature.id}`;
  return `<div class="shm-feature" data-id="${esc(feature.id)}"><label>Point of Interest name<input data-field="name" type="text" value="${esc(feature.name || "")}"></label><label class="shm-image-field">Image<span class="shm-image-controls"><input data-field="thumbnail" type="text" name="${esc(imageName)}" value="${esc(feature.thumbnail || "")}"><button type="button" data-action="pick-image" data-target="${esc(imageName)}" data-type="image">Browse…</button></span></label><span data-image-preview>${image(feature.thumbnail || "")}</span><label class="shm-poi-description">Description<textarea data-field="description">${esc(feature.description || "")}</textarea></label><label class="shm-check"><input data-field="revealed" type="checkbox" ${feature.revealed ? "checked" : ""}>Visible to players</label>${button("remove-feature", "Remove")}</div>`;
}
function slotSummary(slots = []) {
  if (!slots.length) return "";
  return slots.map(slot => { const id = slot.pending?.building || slot.built; const label = definition("buildings", id)?.label || id; return `${label}${slot.pending ? " (building)" : ""}${slot.damaged ? " (damaged)" : ""}`; }).filter(Boolean).join(", ");
}
function discoverableRow(item = { id: uid(), type: "", name: "", tier: 1, modifier: "", found: false, slots: [] }) {
  const types = definitions("discoverables");
  const protectedByBuildings = !!item.slots?.length;
  return `<div class="shm-discoverable" data-id="${esc(item.id)}"><label>Type<select data-field="type"><option value="">Custom / unknown</option>${options(types, item.type)}</select></label><label>Name<input data-field="name" type="text" value="${esc(item.name || "")}"></label><label>Tier<select data-field="tier">${[1, 2, 3, 4].map(tier => `<option value="${tier}" ${tier === Number(item.tier) ? "selected" : ""}>${tier}</option>`).join("")}</select></label><label>Modifier<input data-field="modifier" type="text" value="${esc(item.modifier || "")}"></label><label class="shm-check"><input data-field="found" type="checkbox" ${item.found ? "checked" : ""}>Found (visible to players)</label>${protectedByBuildings ? `<small class="shm-improvements">Settlement Manager improvements: ${esc(slotSummary(item.slots))}. Remove them in Settlement Manager before deleting this discoverable.</small>` : ""}${button("remove-discoverable", "Remove Discoverable", protectedByBuildings ? 'disabled title="Remove its Settlement Manager improvements first"' : "")}</div>`;
}
function readDiscoverableRow(element) {
  return { id: element.dataset.id, type: element.querySelector('[data-field="type"]')?.value || "", name: element.querySelector('[data-field="name"]')?.value || "", tier: Number(element.querySelector('[data-field="tier"]')?.value) || 1, modifier: element.querySelector('[data-field="modifier"]')?.value || "", found: !!element.querySelector('[data-field="found"]')?.checked };
}
function tagChoices() {
  return definitions("tags").flatMap(tag => tag.states?.length
    ? tag.states.map(state => ({ token: `${tag.id}:${state}`, label: `${tag.label || tag.id}: ${state}` }))
    : [{ token: tag.id, label: tag.label || tag.id }]);
}
function tagTokenLabel(token) {
  const [id, state] = String(token).split(":", 2), def = definition("tags", id);
  return `${def?.label || id}${state ? `: ${state}` : ""}`;
}
function tagPill(token) {
  return `<button type="button" class="tag shm-tag-pill" data-action="tag-remove" data-tag-token="${esc(token)}" title="Remove ${esc(tagTokenLabel(token))}"><span>${esc(tagTokenLabel(token))}</span><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>`;
}
function tagEditor(tags = {}) {
  const tokens = Object.entries(tags || {}).filter(([, value]) => value).map(([id, value]) => value === true ? id : `${id}:${value}`);
  const list = `shm-tag-options-${Math.random().toString(36).slice(2)}`;
  return `<label class="shm-tag-label">Tile tags<div class="tags paizo-style pf2e-tagify tagify shm-tagify" data-core-tags><span class="shm-tag-pills">${tokens.map(tagPill).join("")}</span><input type="text" data-tag-entry list="${list}" placeholder="Add a tag and press Enter" autocomplete="off"></div><datalist id="${list}">${tagChoices().map(choice => `<option value="${esc(choice.label)}"></option>`).join("")}</datalist><small>Uses Settlement Core tag IDs. Pathfinder-style entries accept custom tags and Core state tags such as “Crystal Waters: dense”.</small></label>`;
}
function normalizeTagToken(raw) {
  const input = String(raw || "").trim(); if (!input) return "";
  const choice = tagChoices().find(value => value.token.toLowerCase() === input.toLowerCase() || value.label.toLowerCase() === input.toLowerCase());
  if (choice) return choice.token;
  const [name, state] = input.split(":", 2); const id = slug(name), cleanState = slug(state);
  return id ? `${id}${cleanState ? `:${cleanState}` : ""}` : "";
}
function commitTagEntry(root) {
  const input = root?.querySelector?.("[data-tag-entry]"); if (!input) return;
  for (const raw of input.value.split(",")) {
    const token = normalizeTagToken(raw); if (!token) continue;
    const pills = input.closest("[data-core-tags]")?.querySelector(".shm-tag-pills");
    if (pills && !pills.querySelector(`[data-tag-token="${CSS.escape(token)}"]`)) pills.insertAdjacentHTML("beforeend", tagPill(token));
  }
  input.value = "";
}
function mountTagEditor(root = modal) {
  const input = root?.querySelector?.("[data-tag-entry]"); if (!input || input.dataset.bound) return;
  input.dataset.bound = "true";
  input.addEventListener("keydown", event => { if (event.key !== "Enter" && event.key !== ",") return; event.preventDefault(); commitTagEntry(input.closest("[data-core-tags]")); });
  input.addEventListener("blur", () => commitTagEntry(input.closest("[data-core-tags]")));
}
function readTags(form) {
  commitTagEntry(form);
  return Object.fromEntries([...form.querySelectorAll("[data-tag-token]")].map(element => {
    const [id, state] = element.dataset.tagToken.split(":", 2); return [id, state || true];
  }));
}
function discoverablePreview(item, sid, key) {
  const def = definition("discoverables", item.type) || {};
  const buildings = slotSummary(item.slots);
  let profile = null; try { profile = core().workProfile({ kind: "discoverable", sceneId: sid, key, id: item.id }); } catch (error) { debug("discoverable work profile unavailable", { sceneId: sid, key, id: item.id, error: error.message }); }
  const resource = def.produces ? (definition("resources", def.produces)?.label || def.produces) : "Specific items";
  const effects = profile ? [profile.checkBonus ? `${profile.checkBonus > 0 ? "+" : ""}${profile.checkBonus} check` : "", profile.bonusResources ? `+${profile.bonusResources} bonus resource${profile.bonusResources === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ") : "";
  const work = profile ? `<small><b>Work:</b> ${esc(resource)} · ${esc(profile.die)} · DC ${esc(profile.dc)} · Levels ${esc(profile.levels)} / ${esc(profile.tier)}${effects ? ` · ${esc(effects)}` : ""}</small>` : `<small>Levels ${esc(item.slots?.length || 0)} / ${esc(item.tier)}</small>`;
  return `<article class="shm-discoverable-preview"><h3>${esc(item.name || def.label || item.type || "Discoverable")}</h3><p>${esc(def.category || "Uncategorized")} · Tier ${esc(item.tier)}${item.modifier ? ` · ${esc(item.modifier)}` : ""}</p>${work}${buildings ? `<p>Improvements: ${esc(buildings)}</p>` : ""}${gm() && !item.found ? "<p>Hidden from players</p>" : ""}</article>`;
}

function rightUiBoundary() { const edges = [...document.querySelectorAll("#ui-right,#sidebar")].map(element => element.getBoundingClientRect()).filter(rect => rect.width > 0 && rect.height > 0 && rect.left > 0).map(rect => rect.left); return edges.length ? Math.min(...edges) : window.innerWidth; }
function dockModal() { if (!modal) return; const box = modal.getBoundingClientRect(), pad = 12; modal.style.right = "auto"; modal.style.left = `${Math.max(pad, rightUiBoundary() - box.width - pad)}px`; modal.style.top = `${Math.max(pad, Math.min(118, window.innerHeight - 64))}px`; }
function installDrag(element) {
  let offset = null;
  element.addEventListener("pointerdown", event => { const header = event.target.closest(".shm-modal-header"); if (!header || event.target.closest("button,input,select")) return; const box = element.getBoundingClientRect(); offset = { x: event.clientX - box.left, y: event.clientY - box.top }; header.setPointerCapture?.(event.pointerId); event.preventDefault(); });
  element.addEventListener("pointermove", event => { if (!offset) return; element.style.left = `${Math.max(0, Math.min(innerWidth - 100, event.clientX - offset.x))}px`; element.style.top = `${Math.max(0, Math.min(innerHeight - 50, event.clientY - offset.y))}px`; element.style.right = "auto"; });
  element.addEventListener("pointerup", () => offset = null);
  element.addEventListener("pointercancel", () => offset = null);
}
function modalOpen(mode = "tile") {
  if (!modal) { modal = document.createElement("section"); modal.id = "shm-pane"; document.body.append(modal); modal.addEventListener("click", modalClick); installDrag(modal); }
  modal.dataset.mode = mode; renderModal(); dockModal();
}
function renderModal() {
  if (!modal) return;
  if (!coreStatus.ok) { modal.innerHTML = `<header class="shm-modal-header"><strong>Tile Viewer</strong>${button("close", "×")}</header><div class="shm-modal-body"><p>Settlement Core ${esc(CORE_MIN_VERSION)} or later must be active.</p></div>`; return; }
  const mode = modal.dataset.mode, sid = active?.sceneId, key = active?.key, saved = key ? displayTile(sid, key) : null;
  const tile = mode === "edit" && gm() ? (saved || viewTile({ key, name: "", terrain: definitions("terrains")[0]?.id || "", adjust: 0, dcs: { travel: null, explore: null, forage: null }, tags: {}, revealed: false, explores: 0, discoverables: [], slots: [], notes: "", gmNotes: "", ext: {} }, { isGM: true })) : saved;
  let out = `<header class="shm-modal-header"><strong>${mode === "edit" ? "Tile Manager" : "Tile Viewer"}</strong>${button("close", "×")}</header><div class="shm-modal-body">`;
  if (!key) out += "<p>Select a grid tile while Tile Viewer mode is active.</p>";
  else if (!tile) { out += "<p>No accessible Settlement Core tile data exists here.</p>"; if (gm()) out += button("edit", "Create Tile Data"); }
  else if (mode === "edit" && gm()) {
    const overrides = tile.dcOverrides || {};
    out += `<h3>${esc(key)}</h3><form id="shm-tile-form">${field("Name", "name", tile.name)}${imageField("Tile image", "thumbnail", tile.thumbnail || "")}<span data-image-preview>${image(tile.thumbnail)}</span>${field("Region", "region", tile.region)}${field("Zone", "zone", tile.zone)}<fieldset><legend>Settlement Core terrain</legend><label>Terrain<select name="terrain"><option value="">None</option>${options(definitions("terrains"), tile.terrain)}</select></label>${field("Difficulty adjustment", "adjust", tile.adjust || 0, "number")}<div class="shm-dc-grid">${field("Travel DC override", "travelDC", overrides.travel ?? "", "number")}${field("Explore DC override", "exploreDC", overrides.explore ?? "", "number")}${field("Forage DC override", "forageDC", overrides.forage ?? "", "number")}</div><small>Leave a DC blank to use Settlement Core's calculated value.</small>${tagEditor(tile.tags)}</fieldset><fieldset><legend>Exploration</legend>${check("Revealed", "revealed", tile.revealed)}${field("Successful explores", "explores", tile.explores || 0, "number")}${check("Cleared", "cleared", tile.cleared)}${check("Claimed", "claimed", tile.claimed)}</fieldset>${field("Owner", "owner", tile.owner)}<fieldset><legend>Discoverables (Settlement Core)</legend><div id="shm-discoverable-list">${(tile.discoverables || []).map(discoverableRow).join("")}</div>${button("discoverable-add", "Add Discoverable")}</fieldset><fieldset><legend>Points of Interest (Tile Manager extension)</legend><div id="shm-feature-list">${(tile.features || []).map(featureRow).join("")}</div>${button("feature-add", "Add Point of Interest")}</fieldset><label>Player Notes<textarea name="notes">${esc(tile.notes)}</textarea></label><label>GM Notes<textarea name="gmNotes">${esc(tile.gmNotes)}</textarea></label>${button("tile-save", "Save Tile")} ${saved ? button("tile-delete", "Clear Presentation Data") : ""} ${button("tile", "Cancel")}</form>`;
  } else {
    const terrain = definition("terrains", tile.terrain), dcs = tile.dcs || {}, visibleDiscoverables = tile.discoverables || [];
    const tileTeams = teamsAt(sid, key), teamsAvailable = !!teamsApi();
    const overrides = tile.dcOverrides || {};
    const tagText = Object.entries(tile.tags || {}).map(([id, value]) => `${definition("tags", id)?.label || id}${value === true ? "" : `: ${value}`}`).join(", ") || "None";
    const dcText = id => {
      const value = dcs[id];
      if (id === "travel" && value === null && dcs.impassable) return "Impassable (Core)";
      if (value === null || value === undefined) return "—";
      return `${value} (${overrides[id] === null || overrides[id] === undefined || overrides[id] === "" ? "Core" : "Override"})`;
    };
    out += `<div class="shm-tile-top">${image(tile.thumbnail)}<div><h1>${esc(tile.name || `Tile ${key}`)}</h1><p>${esc(key)} · ${esc(tile.region || "Unknown region")}</p><p>Exploration: ${esc(tile.explorationState)} · ${esc(tile.explores || 0)} / ${esc(dcs.exploresNeeded || 6)}</p></div></div><div class="shm-values">`;
    for (const [label, value] of [["Terrain", terrain?.label || tile.terrain || "None"], ["Tags", tagText], ["Travel DC", dcText("travel")], ["Explore DC", dcText("explore")], ["Forage DC", dcText("forage")], ["Work DC", core().activityDC("work")], ["Improve DC", core().activityDC("improve")], ["Security", tile.security], ["Cleared", tile.cleared ? "Yes" : "No"], ["Claimed", tile.claimed ? "Yes" : "No"]]) out += `<div class="shm-value"><h3>${esc(label)}</h3><p>${esc(value)}</p></div>`;
    out += `</div>${dcs.impassable ? `<p>Travel requires ${esc(dcs.impassable)}.</p>` : ""}${gm() ? `<div class="shm-explore-actions"><p>Successful Explores: ${esc(tile.explores || 0)} / ${esc(dcs.exploresNeeded || 6)}</p>${button("tile-explore", "+1 Explore", 'data-count="1"')}${button("tile-explore", "+2 Critical Explore", 'data-count="2"')}</div>` : ""}${teamsAvailable ? `<section class="shm-teams"><h2>Teams</h2>${tileTeams.map(team => `<article><h3>${esc(team.name || team.id || "Team")}</h3><p>Located on this hex.</p></article>`).join("") || "<p>No teams are located on this hex.</p>"}</section>` : ""}<section class="shm-discoverables"><h2>Discoverables</h2>${visibleDiscoverables.map(item => discoverablePreview(item, sid, key)).join("") || "<p>No visible discoverables.</p>"}</section><section><h2>Points of Interest</h2>${(tile.features || []).map(feature => `<div class="shm-feature-preview">${image(feature.thumbnail)}<div><h3>${esc(feature.name || "Point of Interest")}</h3><p>${esc(feature.description) || "No description."}</p>${gm() && !feature.revealed ? "<p>GM hidden</p>" : ""}</div></div>`).join("") || "<p>No visible Points of Interest.</p>"}</section><details class="shm-notes" open><summary><h2>Player Notes</h2></summary><p>${esc(tile.notes) || "None."}</p></details>`;
    if (gm()) out += `<details><summary><h2>GM Notes</h2></summary><p>${esc(tile.gmNotes) || "None."}</p></details>${button("edit", "Edit Tile Data")} ${button("tile-reveal", tile.revealed ? "Hide Tile" : "Reveal Tile")}`;
  }
  modal.innerHTML = out + "</div>"; mountTagEditor(modal);
}

async function pickImage(targetButton) {
  const Picker = foundry?.applications?.apps?.FilePicker?.implementation || foundry?.applications?.apps?.FilePicker || globalThis.FilePicker;
  if (!Picker?.fromButton) throw Error("Foundry file browser is unavailable");
  const scope = targetButton.closest(".shm-feature") || modal, input = scope.querySelector(`[name="${CSS.escape(targetButton.dataset.target || "thumbnail")}"]`), picker = Picker.fromButton(targetButton), original = picker.callback;
  picker.callback = path => { original?.(path); if (input) input.value = path; const preview = scope.querySelector("[data-image-preview]"); if (preview) preview.innerHTML = image(path); };
  await picker.render({ force: true });
}
async function modalClick(event) {
  const target = event.target.closest("button[data-action]"); if (!target) return;
  const action = target.dataset.action, sid = active?.sceneId, key = active?.key;
  try {
    if (action === "close") { modal.remove(); modal = null; return; }
    if (action === "tile" || action === "edit") { modalOpen(action); return; }
    if (action === "pick-image") { await pickImage(target); return; }
    if (action === "feature-add") { modal.querySelector("#shm-feature-list").insertAdjacentHTML("beforeend", featureRow()); return; }
    if (action === "tag-remove") { target.remove(); return; }
    if (action === "remove-feature") { target.closest(".shm-feature")?.remove(); return; }
    if (action === "discoverable-add") { modal.querySelector("#shm-discoverable-list").insertAdjacentHTML("beforeend", discoverableRow()); return; }
    if (action === "remove-discoverable") { target.closest(".shm-discoverable")?.remove(); return; }
    if (action === "tile-save") {
      const form = modal.querySelector("#shm-tile-form");
      const draft = { name: valueOf("name", form), thumbnail: valueOf("thumbnail", form), region: valueOf("region", form), zone: valueOf("zone", form), terrain: valueOf("terrain", form), adjust: valueOf("adjust", form), dcs: { travel: valueOf("travelDC", form), explore: valueOf("exploreDC", form), forage: valueOf("forageDC", form) }, owner: valueOf("owner", form), explores: valueOf("explores", form), notes: valueOf("notes", form), gmNotes: valueOf("gmNotes", form), revealed: !!form.querySelector('[name="revealed"]')?.checked, cleared: !!form.querySelector('[name="cleared"]')?.checked, claimed: !!form.querySelector('[name="claimed"]')?.checked, tags: readTags(form) };
      draft.discoverables = [...form.querySelectorAll(".shm-discoverable")].map(readDiscoverableRow).filter(item => item.type || item.name);
      draft.features = [...form.querySelectorAll(".shm-feature")].map(element => ({ id: element.dataset.id, name: element.querySelector('[data-field="name"]')?.value || "", thumbnail: element.querySelector('[data-field="thumbnail"]')?.value || "", description: element.querySelector('[data-field="description"]')?.value || "", revealed: !!element.querySelector('[data-field="revealed"]')?.checked })).filter(feature => feature.name || feature.thumbnail || feature.description);
      await core().saveTile(sid, key, toCorePatch(draft, existingTile(sid, key))); modalOpen("tile"); return;
    }
    if (action === "tile-delete") { if (!confirm(`Clear Tile Manager presentation data for ${key}? Settlement Core terrain, exploration, discoverables, notes, and Settlement Manager buildings will be kept.`)) return; await clearPresentation(sid, key); modalOpen("tile"); notify("Tile Manager presentation data cleared."); return; }
    if (action === "tile-reveal") { const tile = existingTile(sid, key); await core().revealTile(sid, key, !tile?.revealed); return; }
    if (action === "tile-explore") { const count = Math.max(1, Math.min(2, Number(target.dataset.count) || 1)); await core().addExplore(sid, key, count); debug("tile explore added", { sceneId: sid, key, count }); return; }
  } catch (error) { console.error(ID, error); notify(error.message, "error"); }
}

function pointFromEvent(event) { if (!canvas?.ready || !canvas.grid) return null; const world = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY }), offset = canvas.grid.getOffset(world); return Number.isInteger(offset?.i) && Number.isInteger(offset?.j) ? { key: keyOf(offset.i, offset.j), world } : null; }
function neighbors(sid, key) {
  if (!canvas?.ready || canvas.scene?.id !== sid || typeof canvas.grid?.getAdjacentOffsets !== "function") return [];
  const [i, j] = String(key || "").split(",").map(Number); if (!Number.isInteger(i) || !Number.isInteger(j)) return [];
  const offsets = [...(canvas.grid.getAdjacentOffsets({ i, j }) || [])];
  return [...new Set(offsets.filter(value => Number.isInteger(value?.i) && Number.isInteger(value?.j)).map(value => keyOf(value.i, value.j)))];
}
function gridShape(key) { const [i, j] = key.split(",").map(Number); if (!Number.isInteger(i) || !Number.isInteger(j) || !canvas?.grid) return []; const vertices = canvas.grid.getVertices({ i, j }); if (Array.isArray(vertices) && vertices.length >= 3) return vertices.map(point => ({ x: Number(point.x), y: Number(point.y) })); const center = canvas.grid.getCenterPoint({ i, j }), shape = canvas.grid.getShape(); return center && Array.isArray(shape) ? shape.map(point => ({ x: center.x + point.x, y: center.y + point.y })) : []; }
function strokeHex(key, color, alpha = 0, width = Math.max(1, canvas.grid.size / 100), inset = 0) { let points = gridShape(key); if (!points.length || !graphics) return; if (inset > 0) { const center = points.reduce((sum, point) => ({ x: sum.x + point.x / points.length, y: sum.y + point.y / points.length }), { x: 0, y: 0 }); points = points.map(point => { const distance = Math.hypot(point.x - center.x, point.y - center.y) || 1, scale = Math.max(0, distance - inset) / distance; return { x: center.x + (point.x - center.x) * scale, y: center.y + (point.y - center.y) * scale }; }); } if (typeof graphics.fill === "function" && typeof graphics.stroke === "function") { graphics.moveTo(points[0].x, points[0].y); for (const point of points.slice(1)) graphics.lineTo(point.x, point.y); graphics.closePath(); if (alpha > 0) graphics.fill({ color, alpha }); graphics.stroke({ color, width, alpha: .95 }); return; } if (typeof graphics.drawPolygon === "function") { graphics.lineStyle?.(width, color, .95); if (alpha > 0) graphics.beginFill?.(color, alpha); graphics.drawPolygon(points.flatMap(point => [point.x, point.y])); if (alpha > 0) graphics.endFill?.(); } }
function renderOverlay() {
  if (!tileViewerMode || !coreStatus.ok || !canvas?.ready || !canvas.grid) { graphics?.clear?.(); return; }
  const parent = canvas.interface || canvas.stage;
  if (!graphics || graphics.destroyed || graphics.parent !== parent) { try { graphics?.destroy?.(); } catch {} graphics = new PIXI.Graphics(); graphics.eventMode = "none"; parent.addChild(graphics); }
  graphics.clear?.();
  for (const tile of core().getTiles(sceneId())) { const meta = displayTile(sceneId(), tile.key); if (meta.secure) { strokeHex(tile.key, 0xd8b45b, 0, Math.max(3, canvas.grid.size / 60)); strokeHex(tile.key, 0xffffff, 0, Math.max(2, canvas.grid.size / 100), Math.max(3, canvas.grid.size / 45)); } else if (meta.fullyExplored) strokeHex(tile.key, 0xd8b45b, 0, Math.max(2, canvas.grid.size / 75)); else if (tile.revealed && Number(tile.explores) <= 0) strokeHex(tile.key, 0x8a8a8a, 0, Math.max(2, canvas.grid.size / 75)); else if (tile.revealed) strokeHex(tile.key, 0x438bd1, 0, Math.max(2, canvas.grid.size / 75)); }
  if (hoverKey) strokeHex(hoverKey, 0x35c759, .035, Math.max(4, canvas.grid.size / 28));
}
function clearHover(reason = "pointer left tile") { const changed = hoverKey !== null; hoverKey = null; if (changed) { renderOverlay(); debug("tile hover cleared", { reason }); } }
function setTileViewerMode(value) { tileViewerMode = !!value; debug("tile viewer mode changed", { active: tileViewerMode }); if (!tileViewerMode) clearHover("tile viewer disabled"); renderOverlay(); }
function hoverMove(event) { if (!tileViewerMode || !coreStatus.ok || !canvas?.grid) { clearHover("tile viewer inactive or core unavailable"); return; } const hit = pointFromEvent(event); if (!hit) { clearHover("no grid coordinate"); return; } if (hoverKey === hit.key) return; hoverKey = hit.key; debug("tile hover changed", { key: hit.key, hasTileData: !!existingTile(sceneId(), hit.key) }); renderOverlay(); }
function tileClick(event) { const accepted = tileViewerMode && event.button === 0 && coreStatus.ok && !!canvas?.grid && !!game.settings.get(ID, "enableSelection"); if (!accepted) return; const hit = pointFromEvent(event); if (!hit) return; const tile = existingTile(sceneId(), hit.key); if (!tile && !gm()) return; active = { sceneId: sceneId(), key: hit.key }; debug("tile selected", { ...active, hasTileData: !!tile, isGM: gm() }); Hooks.callAll("settlementHexManager.tileSelected", { ...active }); modalOpen(tile ? "tile" : "edit"); event.preventDefault(); }
function connectCanvas() { for (const [element, name, handler] of canvasHandlers) element.removeEventListener(name, handler, true); canvasHandlers = []; canvasElement = canvas?.app?.canvas || canvas?.app?.view || document.querySelector("#board canvas"); if (!canvasElement) return; for (const [name, handler] of [["pointermove", hoverMove], ["pointerleave", () => clearHover("pointer left canvas")], ["pointerdown", tileClick]]) { canvasElement.addEventListener(name, handler, true); canvasHandlers.push([canvasElement, name, handler]); } renderOverlay(); }

function isHostGM() { if (!gm()) return false; const first = game.users.filter(user => user.active && user.isGM).sort((a, b) => a.id.localeCompare(b.id))[0]; return first?.id === game.user.id; }
async function migrateLegacyStore() {
  if (!isHostGM() || game.settings.get(ID, "coreMigration") === "done") return;
  const journal = game.journal.find(entry => entry.getFlag(ID, "store"));
  const page = journal?.pages.find(value => value.name === "Private State JSON");
  if (!page?.text?.content) { await game.settings.set(ID, "coreMigration", "done"); return; }
  let saved; try { saved = JSON.parse(page.text.content); } catch (error) { console.warn(ID, "Legacy Tile Manager data was not migrated because it is unreadable", error); return; }
  const terrainIds = definitions("terrains").map(value => value.id), discoverableIds = definitions("discoverables").map(value => value.id);
  let migrated = 0, skipped = 0;
  for (const [sid, map] of Object.entries(saved.maps || {})) for (const [key, hex] of Object.entries(map?.hexes || {})) {
    if (core().getTile(sid, key)) { skipped++; continue; }
    await core().saveTile(sid, key, migrateLegacyHex(hex, { terrainIds, discoverableIds })); migrated++;
  }
  await game.settings.set(ID, "coreMigration", "done");
  if (migrated || skipped) notify(`Settlement Tile Manager moved ${migrated} legacy tile(s) into Settlement Core${skipped ? ` and skipped ${skipped} existing Core tile(s)` : ""}. The old journal was kept as a backup.`);
}
async function migrateLandmarkFeatureItems() {
  if (!isHostGM() || game.settings.get(ID, "landmarkTypeMigration") === "done") return;
  const legacyType = `${ID}.landmarkFeature`;
  const legacyItems = game.items.filter(item => item.type === legacyType);
  let migrated = 0, replaced = 0;
  for (const item of legacyItems) {
    try {
      await item.update({ type: LANDMARK_TYPE });
    } catch (updateError) {
      const source = item.toObject(); delete source._id; source.type = LANDMARK_TYPE;
      const ItemClass = CONFIG.Item.documentClass || globalThis.Item;
      const replacement = await ItemClass?.create(source);
      if (!replacement) throw updateError;
      await item.delete();
      replaced++;
      console.warn(ID, `Recreated legacy Landmark Feature Item ${item.name} because Foundry would not update its type in place. Its UUID changed to ${replacement.uuid}.`, updateError);
    }
    migrated++;
  }
  await game.settings.set(ID, "landmarkTypeMigration", "done");
  if (migrated) notify(`Settlement Tile Manager migrated ${migrated} Landmark Feature Item${migrated === 1 ? "" : "s"} to the landmarkFeature subtype${replaced ? `; ${replaced} had to be recreated` : ""}.`);
}
function registerDocumentModel() { const fields = foundry.data.fields; class LandmarkFeatureDataModel extends foundry.abstract.TypeDataModel { static defineSchema() { return { description: new fields.HTMLField({ required: false, blank: true, initial: "" }) }; } } Object.assign(CONFIG.Item.dataModels, { [LANDMARK_TYPE]: LandmarkFeatureDataModel }); CONFIG.Item.typeLabels ??= {}; CONFIG.Item.typeLabels[LANDMARK_TYPE] = "TYPES.Item.landmarkFeature"; CONFIG.Item.typeIcons ??= {}; CONFIG.Item.typeIcons[LANDMARK_TYPE] = "fa-solid fa-map-location-dot"; }

Hooks.once("settlementCore.register", api => connectCore(api));
Hooks.once("settlementCore.ready", async api => { connectCore(api); if (!coreStatus.ok) { if (gm()) notify(`Settlement Tile Manager needs Settlement Core ${CORE_MIN_VERSION}+; found ${coreStatus.version || "none"}.`, "error"); return; } try { await migrateLegacyStore(); } catch (error) { console.error(ID, "Legacy migration failed", error); notify(`Legacy tile migration failed: ${error.message}`, "error"); } connectCanvas(); dataChanged(); });
Hooks.on("settlementCore.changed", () => dataChanged());
Hooks.on("settlementTeams.changed", () => dataChanged());
Hooks.once("init", () => {
  registerDocumentModel();
  game.settings.register(ID, "enableSelection", { name: "Enable normal click Tile Viewer", hint: "May open beside Settlement Manager's Hex Buildings panel when both tools are active.", scope: "client", config: true, type: Boolean, default: true });
  game.settings.register(ID, "debugLogging", { name: "Enable Settlement Tile Manager debug console logs", scope: "client", config: true, type: Boolean, default: false });
  game.settings.register(ID, "coreMigration", { scope: "world", config: false, type: String, default: "" });
  game.settings.register(ID, "landmarkTypeMigration", { scope: "world", config: false, type: String, default: "" });
  game.settings.register(ID, "deleteAllTileData", { name: "Clear all Tile Manager presentation data", hint: "GM-only. Clears this module's images, region/zone, claimed state, and Points of Interest. Settlement Core tiles and Settlement Manager data are kept.", scope: "world", config: true, type: Boolean, default: false, onChange: async enabled => { if (!enabled || !gm()) return; try { if (!confirm("Clear ALL Settlement Tile Manager presentation data? Core terrain, exploration, discoverables, notes, and buildings will be kept.")) return; const entries = Object.entries(core().getState().tiles || {}).flatMap(([sid, tiles]) => Object.entries(tiles || {}).filter(([, tile]) => tile.ext?.[ID]).map(([key]) => [sid, key])); for (const [sid, key] of entries) await clearPresentation(sid, key); notify(`Cleared Tile Manager presentation data from ${entries.length} Core tile records.`); } catch (error) { console.error(ID, error); notify(error.message, "error"); } finally { if (game.settings.get(ID, "deleteAllTileData")) await game.settings.set(ID, "deleteAllTileData", false); } } });
  game.modules.get(ID).api = { showTileViewer: () => modalOpen("tile"), getTile: (sid, key) => displayTile(sid, key), saveTile: (sid, key, draft) => core().saveTile(sid, key, toCorePatch(draft, existingTile(sid, key))), neighbors, deleteTile: clearPresentation, clearTilePresentation: clearPresentation, get core() { return coreApi; } };
});
Hooks.once("ready", async () => { connectCore(); try { await migrateLandmarkFeatureItems(); } catch (error) { console.error(ID, "Landmark Feature Item migration failed", error); notify(`Landmark Feature Item migration failed: ${error.message}`, "error"); } if (!coreStatus.ok && gm()) notify(`Settlement Tile Manager needs Settlement Core ${CORE_MIN_VERSION}+ to be active.`, "error"); });
Hooks.on("canvasReady", () => { connectCore(); connectCanvas(); dataChanged(); });
Hooks.on("getSceneControlButtons", controls => { const group = Array.isArray(controls) ? controls.find(value => value.name === "token" || value.name === "tokens" || value.name === "measure") : (controls.tokens || controls.token || controls.measure || Object.values(controls).find(value => value?.tools)); if (!group?.tools) return; const tool = { name: "shm-tile", title: "Tile Viewer", icon: "fa-solid fa-map", toggle: true, active: tileViewerMode, visible: coreStatus.ok, onChange: (eventOrActive, activeValue) => setTileViewerMode(typeof activeValue === "boolean" ? activeValue : !!eventOrActive), onClick: activeValue => setTileViewerMode(!!activeValue) }; if (Array.isArray(group.tools)) group.tools.push(tool); else group.tools[tool.name] = { ...tool, order: Object.keys(group.tools).length }; });

