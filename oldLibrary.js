// NAME: Old Library
// DESCRIPTION: Brings back Spotify's old left sidebar (as in 1.2.13 and earlier).
// Plain DOM, no build step. Settings are under the profile picture > "Old library".

(function oldLibrary() {
	"use strict";

	const PANEL_ID = "oldlib-panel";
	const BACK_ID = "oldlib-back";
	const KEY = "oldLibrary:";
	const WIDTH = { min: 160, max: 480, initial: 240 };
	const LOAD_TIMEOUT = 15000;
	const RETRY_DELAYS = [1000, 3000, 8000];
	const RETRY_LATER = 30000;
	const HOVER_OPEN_DELAY = 700;
	const LIBRARY_APP = "old-library"; // the custom app with the old "Your Library" page
	const LIBRARY_PATH = `/${LIBRARY_APP}`;
	const MARKETPLACE_APP = "marketplace";
	const MARKETPLACE_PATH = `/${MARKETPLACE_APP}`;

	// ---------------------------------------------------------------- startup

	const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

	function ready() {
		const S = window.Spicetify;
		const P = S?.Platform;
		return !!(
			document.body &&
			S?.LocalStorage &&
			S?.Menu &&
			S?.SVGIcons &&
			S?.showNotification &&
			P?.RootlistAPI?.getContents &&
			P?.PlaylistAPI &&
			P?.PlayerAPI?.getEvents &&
			P?.History?.listen
		);
	}

	(async () => {
		if (window.__oldLibraryLoaded) return;
		window.__oldLibraryLoaded = true;
		while (!ready()) await sleep(100);
		start();
	})();

	function start() {
		const { RootlistAPI, PlaylistAPI, PlayerAPI, History, ClipboardAPI } = Spicetify.Platform;

		// ------------------------------------------------------------ settings

		const store = {
			get(key, fallback) {
				try {
					const raw = Spicetify.LocalStorage.get(KEY + key);
					return raw === null || raw === undefined ? fallback : JSON.parse(raw);
				} catch {
					return fallback;
				}
			},
			set(key, value) {
				try {
					Spicetify.LocalStorage.set(KEY + key, JSON.stringify(value));
				} catch (error) {
					console.error("[oldLibrary] could not save", key, error); // storage can be full
				}
			},
		};

		const clampWidth = (w) => Math.min(WIDTH.max, Math.max(WIDTH.min, Math.round(Number(w)) || WIDTH.initial));

		const settings = {
			enabled: store.get("enabled", true) !== false,
			hideHome: store.get("hideHome", true) !== false,
			reorder: store.get("reorder", true) !== false,
		};
		let width = clampWidth(store.get("width", WIDTH.initial));
		const storedOpen = store.get("openFolders", []);
		const openFolders = new Set(Array.isArray(storedOpen) ? storedOpen : []);

		// ------------------------------------------------------------ state

		let tree = null; // null until playlists have loaded, and again if loading fails
		let loadSeq = 0;
		const hasLibraryPage = !!Spicetify.Config?.custom_apps?.includes(LIBRARY_APP);
		const hasMarketplace = !!Spicetify.Config?.custom_apps?.includes(MARKETPLACE_APP);
		let showNewLibrary = false; // "Your Library" was clicked, and the custom app is not installed
		let playingUri = null;
		let drag = null; // the playlist or folder being dragged, if any
		let dropMark = null; // { el, zone }

		const notify = (text, isError = false) => Spicetify.showNotification(text, isError);

		// ------------------------------------------------------------ DOM helpers

		const SVG_NS = "http://www.w3.org/2000/svg";

		function h(tag, props = {}, ...children) {
			const el = document.createElement(tag);
			for (const [key, value] of Object.entries(props)) {
				if (value === undefined || value === null) continue;
				if (key === "class") el.className = value;
				else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
				else el.setAttribute(key, value);
			}
			el.append(...children); // strings become text nodes, never HTML
			return el;
		}

		function icon(paths, size = 24, box = 24) {
			const svg = document.createElementNS(SVG_NS, "svg");
			svg.setAttribute("viewBox", `0 0 ${box} ${box}`);
			svg.setAttribute("width", size);
			svg.setAttribute("height", size);
			svg.setAttribute("fill", "currentColor");
			svg.setAttribute("aria-hidden", "true");
			for (const d of [].concat(paths)) {
				const path = document.createElementNS(SVG_NS, "path");
				path.setAttribute("d", d);
				svg.append(path);
			}
			return svg;
		}

		// Spicetify's own icons are 16px path markup; only the path data is used.
		const spiceIcon = (name, size) =>
			icon([...String(Spicetify.SVGIcons[name] ?? "").matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]), size, 16);

		const PATHS = {
			home: "M12.5 3.247a1 1 0 0 0-1 0L4 7.577V20h4.5v-6a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v6H20V7.577l-7.5-4.33zm-2-1.732a3 3 0 0 1 3 0l7.5 4.33a2 2 0 0 1 1 1.732V21a1 1 0 0 1-1 1h-6.5a1 1 0 0 1-1-1v-6h-3v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7.577a2 2 0 0 1 1-1.732l7.5-4.33z",
			search: "M10.533 1.279c-5.18 0-9.407 4.14-9.407 9.279s4.226 9.279 9.407 9.279c2.234 0 4.29-.77 5.907-2.058l4.353 4.353a1 1 0 1 0 1.414-1.414l-4.344-4.344a9.157 9.157 0 0 0 2.077-5.816c0-5.14-4.226-9.28-9.407-9.28zm-7.407 9.279c0-4.006 3.302-7.28 7.407-7.28s7.407 3.274 7.407 7.28-3.302 7.279-7.407 7.279-7.407-3.273-7.407-7.28z",
			library: "M14.5 2.134a1 1 0 0 1 1 0l6 3.464a1 1 0 0 1 .5.866V21a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1V3a1 1 0 0 1 .5-.866zM16 4.732V20h4V7.041l-4-2.309zM3 22a1 1 0 0 1-1-1V3a1 1 0 0 1 2 0v18a1 1 0 0 1-1 1zm6 0a1 1 0 0 1-1-1V3a1 1 0 0 1 2 0v18a1 1 0 0 1-1 1z",
			plus: "M7 2h2v5h5v2H9v5H7V9H2V7h5z",
			heart: "M8 14.2 6.9 13.2C3.4 10 1.2 8 1.2 5.5A3.5 3.5 0 0 1 4.8 2C6 2 7.2 2.6 8 3.5 8.8 2.6 10 2 11.2 2a3.5 3.5 0 0 1 3.6 3.5c0 2.5-2.2 4.5-5.7 7.7z",
			chevron: "M5.3 2.3 11 8l-5.7 5.7-1.1-1.1L8.8 8 4.2 3.4z",
			marketplace: "M151.909 72.923v6.5h10.097l8.663 44.567h48.968v-6.5h-43.61l-1.2-6.172h42.974l10.35-33.91h-59.915l-.872-4.485H151.91zm17.59 10.984h49.867l-6.393 20.91h-39.409l-4.064-20.91zm5.626 44.11a6.5 6.5 0 0 0-6.5 6.5 6.5 6.5 0 0 0 6.5 6.501 6.5 6.5 0 0 0 6.5-6.5 6.5 6.5 0 0 0-6.5-6.5zm38.274 0a6.5 6.5 0 0 0-6.5 6.5 6.5 6.5 0 0 0 6.5 6.501 6.5 6.5 0 0 0 6.5-6.5 6.5 6.5 0 0 0-6.5-6.5z",
			back: "M10.7 2.3 5 8l5.7 5.7 1.1-1.1L7.2 8l4.6-4.6z",
		};

		// ------------------------------------------------------------ styles

		const css = `
html.oldlib-on .Root__nav-bar { --left-sidebar-width: var(--oldlib-width) !important; }
html.oldlib-on .Root__nav-bar > :not(#${PANEL_ID}) { display: none !important; }
html:not(.oldlib-on) #${PANEL_ID} { display: none !important; }
html:not(.oldlib-peek) #${BACK_ID} { display: none !important; }
html.oldlib-on .custom-navlinks-scrollable_container [role="presentation"] > :has(> .custom-navlink:is([aria-label="Old Library"], [aria-label="Marketplace"], [aria-label="Маркетплейс"])),
html.oldlib-on .custom-navlink:is([aria-label="Old Library"], [aria-label="Marketplace"], [aria-label="Маркетплейс"]) { display: none !important; }
html.oldlib-hide-home .main-globalNav-link-icon:not(.custom-navlink) { display: none !important; }

#${PANEL_ID} {
	position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; width: 100%;
	box-sizing: border-box; padding-top: 8px; border-radius: 8px;
	background-color: var(--spice-sidebar); color: var(--spice-text); font-size: 14px; user-select: none;
}
#${PANEL_ID} .oldlib-link {
	display: flex; align-items: center; gap: 16px; flex: none; box-sizing: border-box; width: calc(100% - 16px);
	height: 40px; margin: 0 8px; padding: 0 16px; border: 0; border-radius: 4px; background: none;
	color: var(--spice-text); font: inherit; font-weight: 700; text-align: start; opacity: .7; cursor: pointer;
}
#${PANEL_ID} .oldlib-link > span:last-of-type { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#${PANEL_ID} .oldlib-link:hover, #${PANEL_ID} .oldlib-link.oldlib-active { opacity: 1; }
#${PANEL_ID} .oldlib-link.oldlib-active { background-color: rgba(var(--spice-rgb-selected-row), .1); }
#${PANEL_ID} .oldlib-link svg { flex: none; }
#${PANEL_ID} .oldlib-link .oldlib-speaker { margin-inline-start: auto; }
#${PANEL_ID} .oldlib-tile {
	display: flex; align-items: center; justify-content: center; flex: none; width: 24px; height: 24px;
	border-radius: 2px; background-color: var(--spice-text); color: var(--spice-sidebar);
}
#${PANEL_ID} .oldlib-gap { flex: none; height: 16px; }
#${PANEL_ID} .oldlib-divider { flex: none; height: 1px; margin: 8px 24px 0; border: 0; background-color: rgba(var(--spice-rgb-selected-row), .15); }

#${PANEL_ID} .oldlib-list { flex: 1; min-height: 0; padding: 8px 0; overflow: hidden auto; scrollbar-width: none; }
#${PANEL_ID} .oldlib-list::-webkit-scrollbar { display: none; }
#${PANEL_ID} .oldlib-row {
	position: relative; display: flex; align-items: center; gap: 8px; box-sizing: border-box; height: 32px;
	padding-inline: calc(24px + var(--oldlib-depth, 0) * 16px) 16px;
	color: var(--spice-text); opacity: .7; cursor: pointer;
}
#${PANEL_ID} .oldlib-row > * { pointer-events: none; }
#${PANEL_ID} .oldlib-row:hover { opacity: 1; }
#${PANEL_ID} .oldlib-row.oldlib-active { opacity: 1; font-weight: 700; }
#${PANEL_ID} .oldlib-row.oldlib-missing { font-style: italic; opacity: .4; }
#${PANEL_ID} .oldlib-row.oldlib-dragged { opacity: .35; }
#${PANEL_ID} .oldlib-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#${PANEL_ID} .oldlib-speaker { display: none; flex: none; color: var(--spice-button); }
#${PANEL_ID} .oldlib-playing .oldlib-speaker { display: flex; }
#${PANEL_ID} .oldlib-chevron { display: flex; flex: none; transition: transform .1s; }
#${PANEL_ID} .oldlib-row[aria-expanded="true"] .oldlib-chevron { transform: rotate(90deg); }
#${PANEL_ID} :is(.oldlib-row, .oldlib-link):focus-visible { outline: 2px solid var(--spice-text); outline-offset: -2px; }

#${PANEL_ID} .oldlib-drop-into { opacity: 1; background-color: rgba(var(--spice-rgb-button), .35); }
#${PANEL_ID} .oldlib-drop-before::before, #${PANEL_ID} .oldlib-drop-after::before {
	content: ""; position: absolute; inset-inline: calc(24px + var(--oldlib-depth, 0) * 16px) 16px;
	height: 2px; background-color: var(--spice-button); pointer-events: none;
}
#${PANEL_ID} .oldlib-drop-before::before { top: 0; }
#${PANEL_ID} .oldlib-drop-after::before { bottom: 0; }
#${PANEL_ID} .oldlib-list.oldlib-drop-end { box-shadow: inset 0 -2px 0 var(--spice-button); }

#${PANEL_ID} .oldlib-resizer { position: absolute; z-index: 1; inset-block: 0; inset-inline-end: 0; width: 6px; cursor: col-resize; touch-action: none; }
#${PANEL_ID} .oldlib-resizer::after { content: ""; position: absolute; inset-block: 8px; inset-inline-end: 0; width: 1px; background-color: var(--spice-text); opacity: 0; }
#${PANEL_ID} .oldlib-resizer:is(:hover, .oldlib-resizing)::after { opacity: .5; }

#${BACK_ID} {
	order: -1; display: flex; align-items: center; gap: 8px; flex: none; height: 40px; padding: 0 16px; border: 0;
	border-radius: 8px; overflow: hidden; background-color: var(--spice-sidebar); color: var(--spice-text);
	font: inherit; font-size: 14px; font-weight: 700; white-space: nowrap; cursor: pointer;
}
#${BACK_ID}:hover { text-decoration: underline; }
#${BACK_ID} svg { flex: none; }

.oldlib-menu {
	position: fixed; z-index: 9999; min-width: 180px; padding: 4px; border-radius: 4px; box-sizing: border-box;
	background-color: var(--spice-card); color: var(--spice-text); box-shadow: 0 16px 24px rgba(0, 0, 0, .3), 0 6px 8px rgba(0, 0, 0, .2);
}
.oldlib-menu button {
	display: block; width: 100%; height: 40px; padding: 0 12px; border: 0; border-radius: 2px; background: none;
	color: inherit; font: inherit; font-size: 14px; text-align: start; cursor: pointer;
}
.oldlib-menu button:is(:hover, :focus-visible) { outline: 0; background-color: rgba(var(--spice-rgb-selected-row), .1); }

.oldlib-dialog {
	width: 360px; max-width: 90vw; box-sizing: border-box; padding: 24px; border: 0; border-radius: 8px;
	background-color: var(--spice-card); color: var(--spice-text); font-size: 14px;
}
.oldlib-dialog::backdrop { background-color: rgba(0, 0, 0, .7); }
.oldlib-dialog h2 { margin: 0 0 16px; font-size: 20px; font-weight: 700; overflow-wrap: anywhere; }
.oldlib-dialog p { margin: 0 0 16px; opacity: .8; }
.oldlib-dialog input {
	width: 100%; height: 40px; box-sizing: border-box; margin-bottom: 16px; padding: 0 12px; border-radius: 4px;
	border: 1px solid rgba(var(--spice-rgb-selected-row), .3); background-color: var(--spice-main); color: var(--spice-text); font: inherit;
}
.oldlib-dialog footer { display: flex; justify-content: flex-end; gap: 8px; }
.oldlib-dialog footer button {
	height: 40px; padding: 0 24px; border: 0; border-radius: 20px; background: none; color: var(--spice-text);
	font: inherit; font-weight: 700; cursor: pointer;
}
.oldlib-dialog footer button[value="ok"] { background-color: var(--spice-text); color: var(--spice-card); }
`;
		document.head.append(h("style", { id: "oldlib-style" }, css));

		// ------------------------------------------------------------ playlist tree

		function* walk(items, depth = 0, parent = null) {
			for (let index = 0; index < items.length; index++) {
				const item = items[index];
				yield { item, depth, parent, siblings: items, index };
				if (item.type === "folder") yield* walk(item.items ?? [], depth + 1, item);
			}
		}

		function locate(items, uri) {
			for (const place of walk(items)) if (place.item.uri === uri) return place;
			return null;
		}

		const contains = (folder, uri) => !!locate(folder.items ?? [], uri);

		function withTimeout(promise, ms) {
			let timer;
			const timeout = new Promise((_, reject) => {
				timer = setTimeout(() => reject(new Error("Timed out")), ms);
			});
			return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
		}

		// Loads the list and shows it, unless a newer load has started meanwhile.
		async function load() {
			const seq = ++loadSeq;
			const contents = await withTimeout(RootlistAPI.getContents(), LOAD_TIMEOUT);
			if (!Array.isArray(contents?.items)) throw new Error("Unexpected playlist data");
			if (seq === loadSeq) {
				tree = contents.items;
				applyMode();
				render();
			}
			return contents.items;
		}

		// Load with retries. If it keeps failing, Spotify's own library comes back.
		let refreshing = false;
		let refreshAgain = false;
		async function refresh() {
			if (refreshing) {
				refreshAgain = true;
				return;
			}
			refreshing = true;
			try {
				for (let attempt = 0; ; attempt++) {
					try {
						refreshAgain = false;
						await load();
						if (!refreshAgain) return;
						attempt = -1;
					} catch (error) {
						console.error("[oldLibrary] could not load playlists", error);
						if (attempt >= RETRY_DELAYS.length) {
							const wasShown = tree !== null;
							tree = null;
							applyMode();
							if (wasShown) notify("Old library: could not load your playlists. Showing Spotify's library instead.", true);
							setTimeout(refresh, RETRY_LATER);
							return;
						}
						await sleep(RETRY_DELAYS[attempt]);
					}
				}
			} finally {
				refreshing = false;
			}
		}

		// Spotify's calls can fail silently, so reload until the change is really there.
		async function confirmed(test, ms = 6000) {
			const deadline = Date.now() + ms;
			for (;;) {
				if (test(await load())) return true;
				if (Date.now() > deadline) return false;
				await sleep(300);
			}
		}

		// Runs a change, checks it, and shows an error if it did not happen.
		async function change(failure, action) {
			try {
				if (await action()) return true;
				notify(`${failure}: Spotify did not apply the change.`, true);
			} catch (error) {
				console.error("[oldLibrary]", failure, error);
				notify(`${failure}: ${error?.message ?? "unknown error"}`, true);
			}
			refresh();
			return false;
		}

		// ------------------------------------------------------------ navigation

		const pathOf = (uri) => `/playlist/${uri.split(":").pop()}`;
		const go = (path) => {
			if (History.location.pathname !== path) History.push(path);
		};

		const play = async (uri) => {
			try {
				await Spicetify.Player.playUri(uri);
			} catch (error) {
				notify(`Could not play: ${error?.message ?? "unknown error"}`, true);
			}
		};

		// ------------------------------------------------------------ panel

		const speaker = () => h("span", { class: "oldlib-speaker" }, spiceIcon("volume", 16));

		function link(label, image, path, onclick) {
			return h("button", { type: "button", class: "oldlib-link", "data-path": path, onclick }, image, h("span", {}, label));
		}

		const tile = (path) => h("span", { class: "oldlib-tile" }, icon(path, 14, 16));

		const likedLink = link("Liked Songs", tile(PATHS.heart), "/collection/tracks", () => go("/collection/tracks"));
		likedLink.append(speaker());

		const list = h("div", { class: "oldlib-list", role: "tree", "aria-label": "Playlists" });
		const resizer = h("div", { class: "oldlib-resizer", title: "Drag to resize, double-click to reset" });

		// Marketplace's own icon, which is drawn away from the origin.
		const marketplaceIcon = icon(PATHS.marketplace);
		marketplaceIcon.setAttribute("viewBox", "151.909 72.923 76.465 68.262");

		const panel = h(
			"nav",
			{ id: PANEL_ID, "aria-label": "Old library" },
			link("Home", icon(PATHS.home), "/", () => go("/")),
			link("Search", icon(PATHS.search), "/search", () => go("/search")),
			link("Your Library", icon(PATHS.library), LIBRARY_PATH, () => {
				if (hasLibraryPage) return go(LIBRARY_PATH);
				showNewLibrary = true;
				applyMode();
			}),
			...(hasMarketplace ? [link("Marketplace", marketplaceIcon, MARKETPLACE_PATH, () => go(MARKETPLACE_PATH))] : []),
			h("div", { class: "oldlib-gap" }),
			link("Create Playlist", tile(PATHS.plus), undefined, () => createPlaylist()),
			likedLink,
			h("hr", { class: "oldlib-divider" }),
			list,
			resizer
		);

		const back = h(
			"button",
			{
				id: BACK_ID,
				type: "button",
				onclick: () => {
					showNewLibrary = false;
					applyMode();
				},
			},
			icon(PATHS.back, 16, 16),
			h("span", {}, "Back to old library")
		);

		// Spotify's library can be expanded over the whole window; the old panel must not inherit that.
		function minimizeNewLibrary() {
			const label = Spicetify.Locale?.get?.("web-player.your-library-x.minimize-your-library-fullscreen");
			const button = [...document.querySelectorAll(".Root__nav-bar button[aria-label]")].find((el) => el.getAttribute("aria-label") === label);
			button?.click();
		}

		// Decides which sidebar is visible. Everything is driven by classes on <html>.
		function applyMode() {
			const on = settings.enabled && tree !== null && !showNewLibrary;
			const root = document.documentElement;
			if (on && !root.classList.contains("oldlib-on")) minimizeNewLibrary();
			root.style.setProperty("--oldlib-width", width);
			root.classList.toggle("oldlib-on", on);
			root.classList.toggle("oldlib-peek", settings.enabled && tree !== null && showNewLibrary);
			// Without the panel there would be no Home button at all, so hide it only then.
			root.classList.toggle("oldlib-hide-home", on && settings.hideHome);
			if (!on) closeMenu();
			mount();
		}

		// React can rebuild the sidebar, so put the panel back whenever it is missing.
		function mount() {
			const bar = document.querySelector(".Root__nav-bar");
			if (!bar) return;
			if (panel.parentElement !== bar) bar.append(panel);
			if (back.parentElement !== bar) bar.append(back);
		}

		let mountQueued = false;
		new MutationObserver(() => {
			if (mountQueued || (panel.isConnected && back.isConnected)) return;
			mountQueued = true;
			requestAnimationFrame(() => {
				mountQueued = false;
				mount();
			});
		}).observe(document.body, { childList: true, subtree: true });

		// ------------------------------------------------------------ rows

		const rows = new Map(); // key -> element, reused so a drag or focus survives updates

		function makeRow() {
			const el = h("div", { class: "oldlib-row", role: "treeitem", tabindex: "0" });
			el.append(h("span", { class: "oldlib-name" }), speaker(), h("span", { class: "oldlib-chevron" }, icon(PATHS.chevron, 12, 16)));
			return el;
		}

		const nameOf = (item) => item.name || (item.type === "placeholder" ? "Unavailable playlist" : "Untitled");

		function fillRow(el, { item, depth, parent }) {
			const isFolder = item.type === "folder";
			const open = isFolder && openFolders.has(item.uri);
			el.oldlib = { item, parent };
			el.style.setProperty("--oldlib-depth", depth);
			el.draggable = settings.reorder;
			el.setAttribute("aria-level", depth + 1);
			if (isFolder) el.setAttribute("aria-expanded", String(open));
			el.classList.toggle("oldlib-missing", item.type === "placeholder");
			const [name, , chevron] = el.children;
			const text = nameOf(item);
			if (name.textContent !== text) name.textContent = text;
			el.title = text;
			chevron.style.display = isFolder ? "" : "none";
		}

		function render() {
			if (!tree) return;
			const seen = new Set();
			let next = list.firstChild;
			let closedDepth = Infinity; // skip everything below a closed folder
			for (const place of walk(tree)) {
				if (place.depth > closedDepth) continue;
				const { item, depth } = place;
				closedDepth = item.type === "folder" && !openFolders.has(item.uri) ? depth : Infinity;

				let key = item.uri;
				while (seen.has(key)) key += "#";
				seen.add(key);
				let el = rows.get(key);
				if (!el) rows.set(key, (el = makeRow()));
				fillRow(el, place);
				if (el === next) next = next.nextSibling;
				else list.insertBefore(el, next);
			}
			for (const [key, el] of rows) {
				if (seen.has(key)) continue;
				el.remove();
				rows.delete(key);
			}
			mark();
		}

		// Highlights the open page and the playing playlist, without rebuilding rows.
		function mark() {
			const path = History.location.pathname.replace(/(.)\/$/, "$1");
			for (const el of panel.querySelectorAll(".oldlib-link[data-path]")) {
				const target = el.dataset.path;
				const active = path === target || (target !== "/" && path.startsWith(`${target}/`));
				el.classList.toggle("oldlib-active", active);
				if (active) el.setAttribute("aria-current", "page");
				else el.removeAttribute("aria-current");
			}
			likedLink.classList.toggle("oldlib-playing", /^spotify:(user:[^:]+:)?collection(:tracks)?$/.test(playingUri ?? ""));
			for (const el of rows.values()) {
				const { item } = el.oldlib;
				const isFolder = item.type === "folder";
				el.classList.toggle("oldlib-active", !isFolder && path === pathOf(item.uri));
				// A closed folder shows the speaker for a playlist hidden inside it.
				const playing = !!playingUri && (item.uri === playingUri || (isFolder && !openFolders.has(item.uri) && contains(item, playingUri)));
				el.classList.toggle("oldlib-playing", playing);
			}
		}

		function toggleFolder(uri, open = !openFolders.has(uri)) {
			if (open) openFolders.add(uri);
			else openFolders.delete(uri);
			store.set("openFolders", [...openFolders]);
			render();
		}

		const rowOf = (event) => (event.target instanceof Element ? event.target.closest(".oldlib-row") : null);

		function openRow(el) {
			const { item } = el.oldlib;
			if (item.type === "folder") toggleFolder(item.uri);
			else go(pathOf(item.uri));
		}

		list.addEventListener("click", (event) => {
			const el = rowOf(event);
			// The second click of a double-click must not toggle or navigate again.
			if (el && event.detail < 2) openRow(el);
		});
		list.addEventListener("dblclick", (event) => {
			const item = rowOf(event)?.oldlib.item;
			if (item?.type === "playlist") play(item.uri);
		});
		list.addEventListener("keydown", (event) => {
			const el = rowOf(event);
			if (!el) return;
			const step = { ArrowDown: "nextElementSibling", ArrowUp: "previousElementSibling" }[event.key];
			if (step) el[step]?.focus();
			else if (event.key === "Enter" || event.key === " ") openRow(el);
			else return;
			event.preventDefault();
			event.stopPropagation(); // Space would also pause the music
		});

		// ------------------------------------------------------------ dialog

		// Resolves to the typed text (or true without an input), or null when cancelled.
		function ask({ title, text, value, ok }) {
			return new Promise((resolve) => {
				const input = value === undefined ? null : h("input", { type: "text", maxlength: "100", "aria-label": "Name", autocomplete: "off" });
				if (input) input.value = value;
				const form = h("form", { method: "dialog" }, h("h2", {}, title));
				if (text) form.append(h("p", {}, text));
				if (input) form.append(input);
				form.append(
					h("footer", {}, h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"), h("button", { type: "submit", value: "ok" }, ok))
				);
				const dialog = h("dialog", { class: "oldlib-dialog" }, form);
				form.addEventListener("submit", (event) => {
					if (input && !input.value.trim()) event.preventDefault();
				});
				dialog.addEventListener("keydown", (event) => event.stopPropagation()); // keep Spotify's shortcuts out
				dialog.addEventListener("close", () => {
					dialog.remove();
					resolve(dialog.returnValue === "ok" ? (input ? input.value.trim() : true) : null);
				});
				document.body.append(dialog);
				dialog.showModal();
				input?.select();
			});
		}

		// ------------------------------------------------------------ actions

		async function createPlaylist() {
			const count = tree ? [...walk(tree)].filter(({ item }) => item.type === "playlist").length : 0;
			const name = await ask({ title: "Create playlist", value: `My Playlist #${count + 1}`, ok: "Create" });
			if (!name) return;
			let uri = null;
			const done = await change("Could not create the playlist", async () => {
				uri = await RootlistAPI.createPlaylist(name, { before: "start" });
				return !!uri && (await confirmed((items) => locate(items, uri)));
			});
			if (done) go(pathOf(uri));
		}

		// Next to a playlist, or inside a folder.
		async function createFolder(item) {
			const name = await ask({ title: "Create playlist folder", value: "New Folder", ok: "Create" });
			if (!name) return;
			const inside = item.type === "folder";
			const done = await change("Could not create the folder", async () => {
				const known = new Set([...walk(await load())].map(({ item }) => item.uri));
				await RootlistAPI.createFolder(name, inside ? { after: { uri: item.uri } } : { before: { uri: item.uri } });
				return confirmed((items) => [...walk(items)].some(({ item }) => item.type === "folder" && item.name === name && !known.has(item.uri)));
			});
			if (done && inside) toggleFolder(item.uri, true);
		}

		async function rename(item) {
			const isFolder = item.type === "folder";
			const name = await ask({ title: isFolder ? "Rename folder" : "Rename playlist", value: item.name, ok: "Save" });
			if (!name || name === item.name) return;
			await change("Could not rename", async () => {
				if (isFolder) await RootlistAPI.renameFolder(item, name);
				else await PlaylistAPI.setAttributes(item.uri, { name });
				return confirmed((items) => locate(items, item.uri)?.item.name === name);
			});
		}

		async function remove(item) {
			const own = item.isOwnedBySelf;
			const yes = await ask({
				title: own ? `Delete "${nameOf(item)}"?` : `Remove "${nameOf(item)}" from your library?`,
				text: own ? "This deletes the playlist from your library." : "The playlist itself is not deleted.",
				ok: own ? "Delete" : "Remove",
			});
			if (!yes) return;
			const done = await change(own ? "Could not delete the playlist" : "Could not remove the playlist", async () => {
				await RootlistAPI.remove([{ uri: item.uri }]);
				return confirmed((items) => !locate(items, item.uri));
			});
			if (done && own && History.location.pathname === pathOf(item.uri)) go("/");
		}

		async function copyLink(item) {
			const url = `https://open.spotify.com${pathOf(item.uri)}`;
			try {
				if (ClipboardAPI?.copy) await ClipboardAPI.copy(url);
				else await navigator.clipboard.writeText(url);
				notify("Link copied to clipboard");
			} catch {
				notify("Could not copy the link", true);
			}
		}

		// ------------------------------------------------------------ right-click menu

		let menu = null;

		function closeMenu() {
			menu?.remove();
			menu = null;
		}

		function openMenu(item, x, y) {
			closeMenu();
			const entries = [];
			if (item.type === "playlist") {
				entries.push(["Play", () => play(item.uri)], ["Copy link", () => copyLink(item)]);
			}
			if (item.type === "folder" || item.isOwnedBySelf) entries.push(["Rename", () => rename(item)]);
			if (item.type !== "folder") entries.push([item.isOwnedBySelf ? "Delete" : "Remove from library", () => remove(item)]);
			entries.push(["Create playlist folder", () => createFolder(item)]);

			menu = h(
				"div",
				{ class: "oldlib-menu", role: "menu" },
				...entries.map(([label, run]) =>
					h(
						"button",
						{
							type: "button",
							role: "menuitem",
							onclick: () => {
								closeMenu();
								run();
							},
						},
						label
					)
				)
			);
			menu.addEventListener("contextmenu", (event) => event.preventDefault());
			document.body.append(menu);
			const box = menu.getBoundingClientRect();
			menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - box.width - 8))}px`;
			menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - box.height - 8))}px`;
		}

		list.addEventListener("contextmenu", (event) => {
			const el = rowOf(event);
			if (!el) return;
			event.preventDefault();
			event.stopPropagation();
			const box = el.getBoundingClientRect();
			// Opened from the keyboard, the event has no useful mouse position.
			const inside = event.clientY >= box.top && event.clientY <= box.bottom;
			openMenu(el.oldlib.item, inside ? event.clientX : box.left + 24, inside ? event.clientY : box.bottom);
			if (!inside) menu.querySelector("button").focus();
		});
		const outsideMenu = (event) => menu && !menu.contains(event.target) && closeMenu();
		document.addEventListener("pointerdown", outsideMenu, true);
		document.addEventListener("wheel", outsideMenu, { capture: true, passive: true });
		window.addEventListener("blur", closeMenu);
		window.addEventListener("resize", closeMenu);
		document.addEventListener(
			"keydown",
			(event) => {
				if (!menu) return;
				if (event.key === "Escape" || event.key === "Tab") closeMenu();
				else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
					const items = [...menu.children];
					const step = event.key === "ArrowDown" ? 1 : -1;
					const at = items.indexOf(document.activeElement);
					items[(at + step + items.length) % items.length].focus();
				} else return;
				event.preventDefault();
				event.stopPropagation();
			},
			true
		);

		// ------------------------------------------------------------ dropping songs

		const SONG_TYPES = ["text/x-spotify-tracks", "text/x-spotify-local-tracks", "text/x-spotify-episodes"];

		function carriesSongs(types) {
			const known = types.filter((type) => type.startsWith("text/x-spotify-") && !/-(context|section|uids)$/.test(type));
			// Spotify says what is dragged; links from elsewhere are checked when dropped.
			if (known.length) return known.some((type) => SONG_TYPES.includes(type));
			return types.includes("text/uri-list") || types.includes("text/plain");
		}

		function droppedSongs(data) {
			const uris = SONG_TYPES.flatMap((type) => data.getData(type).split("\n"))
				.map((line) => line.trim())
				.filter((line) => /^spotify:(track|episode|local):/.test(line));
			if (uris.length) return uris;
			const links = data.getData("text/uri-list") || data.getData("text/plain");
			return [...links.matchAll(/(?:open\.spotify\.com\/(?:intl-[a-z]+\/)?|spotify:)(track|episode)[/:]([A-Za-z0-9]{22})/g)].map(
				(m) => `spotify:${m[1]}:${m[2]}`
			);
		}

		const songCount = async (uri) => (await PlaylistAPI.getMetadata(uri)).totalLength;

		async function addSongs(item, uris) {
			// Spotify shows its own message when this works.
			await change(`Could not add to ${nameOf(item)}`, async () => {
				const before = await songCount(item.uri);
				await PlaylistAPI.add(item.uri, uris, { after: "end" });
				const deadline = Date.now() + 6000;
				while ((await songCount(item.uri)) < before + uris.length) {
					if (Date.now() > deadline) return false;
					await sleep(300);
				}
				return true;
			});
		}

		// ------------------------------------------------------------ reordering

		// Where a dragged playlist or folder would land, as { steps, test }, or null if not allowed.
		// Spotify reads {after: folder} as "first inside that folder".
		function planMove(uri, targetUri, zone) {
			const source = locate(tree, uri);
			if (!source) return null;
			const move = (what, location) => ({ what, location });

			if (zone === "end") {
				return { steps: [move(uri, { after: "end" })], test: (items) => items.at(-1)?.uri === uri };
			}
			const target = locate(tree, targetUri);
			if (!target || uri === targetUri) return null;
			if (source.item.type === "folder" && contains(source.item, targetUri)) return null;
			const isFolder = target.item.type === "folder";

			if (zone === "into") {
				if (!isFolder) return null;
				return {
					steps: [move(uri, { after: { uri: targetUri } })],
					test: (items) => locate(items, targetUri)?.item.items?.[0]?.uri === uri,
				};
			}

			const offset = zone === "before" ? 1 : -1;
			const test = (items) => {
				const place = locate(items, uri);
				return !!place && place.siblings[place.index + offset]?.uri === targetUri;
			};
			if (zone === "before") return { steps: [move(uri, { before: { uri: targetUri } })], test };
			if (!isFolder) return { steps: [move(uri, { after: { uri: targetUri } })], test };

			const following = target.siblings[target.index + 1];
			if (following) return { steps: following.uri === uri ? [] : [move(uri, { before: { uri: following.uri } })], test };
			if (!target.parent) return { steps: [move(uri, { after: "end" })], test };
			// Last in a nested folder: no location says "after this folder", so swap the two.
			return { steps: [move(uri, { before: { uri: targetUri } }), move(targetUri, { before: { uri } })], test };
		}

		async function moveItem(uri, targetUri, zone) {
			const plan = planMove(uri, targetUri, zone);
			if (!plan || plan.test(tree)) return;
			const done = await change("Could not move it", async () => {
				for (const { what, location } of plan.steps) await RootlistAPI.move([{ uri: what }], location);
				return confirmed(plan.test);
			});
			if (done && zone === "into") toggleFolder(targetUri, true);
		}

		// ------------------------------------------------------------ drag and drop events

		let hoverTimer = null;
		let hoverUri = null;

		function hoverFolder(uri) {
			if (uri === hoverUri) return;
			clearTimeout(hoverTimer);
			hoverUri = uri;
			if (uri) hoverTimer = setTimeout(() => toggleFolder(uri, true), HOVER_OPEN_DELAY);
		}

		function setDropMark(el, zone) {
			if (dropMark?.el === el && dropMark?.zone === zone) return;
			if (dropMark) dropMark.el.classList.remove(`oldlib-drop-${dropMark.zone}`);
			dropMark = el ? { el, zone } : null;
			if (dropMark) el.classList.add(`oldlib-drop-${zone}`);
		}

		function endDrag() {
			setDropMark(null);
			hoverFolder(null);
			if (drag) rows.get(drag.uri)?.classList.remove("oldlib-dragged");
			drag = null;
		}

		// Returns { el, zone, effect } for the current pointer position, or null to refuse.
		function dropTarget(event) {
			const el = rowOf(event);
			if (!drag) {
				if (!el || !carriesSongs([...event.dataTransfer.types])) return null;
				const { item } = el.oldlib;
				return item.type === "playlist" && item.canAdd ? { el, zone: "into", effect: "copy" } : null;
			}
			if (!settings.reorder) return null;
			if (!el) return { el: list, zone: "end", effect: "move" };
			const { item } = el.oldlib;
			const box = el.getBoundingClientRect();
			const y = (event.clientY - box.top) / box.height;
			let zone = y < 0.5 ? "before" : "after";
			if (item.type === "folder") {
				const openWithItems = openFolders.has(item.uri) && item.items?.length > 0;
				if (y >= 0.25 && (y <= 0.75 || openWithItems)) zone = "into";
			}
			return planMove(drag.uri, item.uri, zone) ? { el, zone, effect: "move" } : null;
		}

		function onDragOver(event) {
			const overItem = rowOf(event)?.oldlib.item;
			hoverFolder(overItem?.type === "folder" && overItem.uri !== drag?.uri && !openFolders.has(overItem.uri) ? overItem.uri : null);
			const target = dropTarget(event);
			setDropMark(target?.el ?? null, target?.zone);
			if (!target) return;
			event.preventDefault();
			event.stopPropagation();
			event.dataTransfer.dropEffect = target.effect;
		}

		list.addEventListener("dragstart", (event) => {
			const el = rowOf(event);
			if (!el || !settings.reorder) return;
			closeMenu();
			const { item } = el.oldlib;
			drag = { uri: item.uri };
			event.stopPropagation();
			event.dataTransfer.effectAllowed = "copyMove";
			event.dataTransfer.setData("text/plain", item.type === "folder" ? item.name : `https://open.spotify.com${pathOf(item.uri)}`);
			requestAnimationFrame(() => drag && el.classList.add("oldlib-dragged"));
		});
		list.addEventListener("dragenter", onDragOver);
		list.addEventListener("dragover", onDragOver);
		list.addEventListener("dragleave", (event) => {
			if (list.contains(event.relatedTarget)) return;
			setDropMark(null);
			hoverFolder(null);
		});
		list.addEventListener("drop", (event) => {
			const target = dropTarget(event);
			const moved = drag?.uri;
			const item = target?.el.oldlib?.item;
			const songs = target && !moved ? droppedSongs(event.dataTransfer) : [];
			endDrag();
			if (!target) return;
			event.preventDefault();
			event.stopPropagation();
			document.body.removeAttribute("data-dragging-type"); // Spotify's own drop handler does this
			if (moved) moveItem(moved, item?.uri, target.zone);
			else if (songs.length) addSongs(item, songs);
			else notify("Only songs and episodes can be added to a playlist", true);
		});
		document.addEventListener("dragend", endDrag, true);

		// ------------------------------------------------------------ width

		function setWidth(value) {
			width = clampWidth(value);
			document.documentElement.style.setProperty("--oldlib-width", width);
		}

		resizer.addEventListener("pointerdown", (event) => {
			if (event.button !== 0) return;
			event.preventDefault();
			const left = panel.getBoundingClientRect().left;
			resizer.setPointerCapture(event.pointerId);
			resizer.classList.add("oldlib-resizing");
			const onMove = (e) => setWidth(e.clientX - left);
			const onEnd = () => {
				resizer.removeEventListener("pointermove", onMove);
				resizer.classList.remove("oldlib-resizing");
				store.set("width", width);
			};
			resizer.addEventListener("pointermove", onMove);
			resizer.addEventListener("lostpointercapture", onEnd, { once: true });
		});
		resizer.addEventListener("dblclick", () => {
			setWidth(WIDTH.initial);
			store.set("width", width);
		});

		// ------------------------------------------------------------ settings menu

		function toggle(label, key) {
			return new Spicetify.Menu.Item(label, settings[key], (self) => {
				settings[key] = !settings[key];
				store.set(key, settings[key]);
				self.setState(settings[key]);
				if (key === "enabled") showNewLibrary = false;
				applyMode();
				render();
			});
		}

		new Spicetify.Menu.SubMenu("Old library", [
			toggle("Use old library", "enabled"),
			toggle("Hide Home in top bar", "hideHome"),
			toggle("Drag to reorder", "reorder"),
		]).register();

		// ------------------------------------------------------------ live updates

		let updateTimer = null;
		RootlistAPI.getEvents().addListener("update", () => {
			clearTimeout(updateTimer);
			updateTimer = setTimeout(refresh, 150);
		});

		// "songchange" is not fired when only the playlist changes, so use the player's own event.
		function onPlayer(state) {
			const uri = state && !state.isPaused ? (state.context?.uri ?? null) : null;
			if (uri === playingUri) return;
			playingUri = uri;
			mark();
		}
		PlayerAPI.getEvents().addListener("update", ({ data }) => onPlayer(data));
		onPlayer(PlayerAPI.getState?.() ?? Spicetify.Player.data);

		History.listen(() => mark());

		applyMode();
		refresh();
	}
})();
