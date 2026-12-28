// The old "Your Library" page: Playlists, Podcasts, Artists and Albums as a cover grid.
// Spicetify calls render() when the page opens. No build step, so no JSX.

const ROUTE = "/old-library";
const FOLDER_ROUTE = `${ROUTE}/folder/`;
const PAGE_SIZE = 50;

// "filter" is Spotify's own number for the kind of item in LibraryAPI.getContents().
const TABS = [
	{ id: "playlists", label: "Playlists", path: ROUTE, filter: "2", empty: "Create your first playlist", hint: "Use Create Playlist in the sidebar." },
	{ id: "podcasts", label: "Podcasts", path: `${ROUTE}/podcasts`, filter: "3", empty: "Follow your first podcast", hint: "Podcasts you follow will appear here." },
	{ id: "artists", label: "Artists", path: `${ROUTE}/artists`, filter: "1", empty: "Follow your first artist", hint: "Artists you follow will appear here." },
	{ id: "albums", label: "Albums", path: `${ROUTE}/albums`, filter: "0", empty: "Save your first album", hint: "Albums you save will appear here." },
];

// The ids are Spotify's own sort orders.
const RECENTS = { id: "6", label: "Recents" };
const ADDED = { id: "1", label: "Date added" };
const NAME = { id: "0", label: "Name" };
const SORTS = {
	playlists: [RECENTS, ADDED, NAME, { id: "2", label: "Creator" }, { id: "4", label: "Custom order" }], // custom: as in the sidebar
	podcasts: [RECENTS, ADDED, NAME, { id: "2", label: "Creator" }],
	artists: [RECENTS, ADDED, NAME],
	albums: [RECENTS, ADDED, NAME, { id: "2", label: "Artist" }],
};

const PAGES = { playlist: "playlist", show: "show", artist: "artist", album: "album" };

const h = (...args) => Spicetify.React.createElement(...args);
const go = (path) => Spicetify.Platform.History.push(path);
const folderPath = (uri) => FOLDER_ROUTE + encodeURIComponent(uri);
const pathOf = (item) => (item.type === "folder" ? folderPath(item.uri) : `/${PAGES[item.type]}/${item.uri.split(":").pop()}`);

// What a path shows: a tab, or a folder inside the Playlists tab.
function viewAt(pathname) {
	if (pathname.startsWith(FOLDER_ROUTE)) return { tab: TABS[0], folder: decodeURIComponent(pathname.slice(FOLDER_ROUTE.length)) };
	return { tab: TABS.find((tab) => tab.path === pathname.replace(/(.)\/$/, "$1")) ?? TABS[0], folder: null };
}

const count = (number, word) => `${number} ${word}${number === 1 ? "" : "s"}`;

// Covers can be web links, or Spotify's own image and mosaic addresses.
function coverUrl(images) {
	const url = images?.[0]?.url;
	if (!url) return null;
	const [scheme, kind, ...ids] = url.split(":");
	if (scheme !== "spotify") return url;
	if (kind === "image") return `https://i.scdn.co/image/${ids[0]}`;
	if (kind === "mosaic") return `https://mosaic.scdn.co/300/${ids.join("")}`;
	return null;
}

function subtitle(item) {
	switch (item.type) {
		case "playlist":
			return item.owner?.name ? `By ${item.owner.name}` : "";
		case "album":
			return (item.artists ?? []).map((artist) => artist.name).join(", ");
		case "show":
			return item.publisher ?? "";
		case "folder":
			return [item.numberOfFolders && count(item.numberOfFolders, "folder"), count(item.numberOfPlaylists ?? 0, "playlist")].filter(Boolean).join(", ");
		default:
			return "Artist";
	}
}

// ---------------------------------------------------------------- data

const SORT_KEY = "oldLibrary:sort";

function readSorts() {
	try {
		return JSON.parse(Spicetify.LocalStorage.get(SORT_KEY)) ?? {};
	} catch {
		return {};
	}
}

function saveSorts(sorts) {
	try {
		Spicetify.LocalStorage.set(SORT_KEY, JSON.stringify(sorts));
	} catch (error) {
		console.error("[old-library] could not save the sort order", error); // storage can be full
	}
}

const sortOf = (tab, sorts) => SORTS[tab.id].find((sort) => sort.id === sorts[tab.id]) ?? SORTS[tab.id][0];

// Last loaded items per tab, folder and sort order, so going back to the page shows them at once.
const cache = new Map();

async function fetchItems(tab, folder, sort, offset, limit) {
	const page = await Spicetify.Platform.LibraryAPI.getContents({
		filters: [tab.filter],
		sortOrder: sort.id,
		folderUri: folder ?? undefined,
		offset,
		limit,
	});
	if (!Array.isArray(page?.items)) throw new Error("Unexpected library data");
	return { items: page.items, total: page.totalLength ?? 0, name: page.openedFolderName, parent: page.parentFolderUri };
}

function useLibrary(tab, folder, sort) {
	const key = `${folder ?? tab.id}:${sort.id}`;
	const { useState, useEffect, useRef, useCallback } = Spicetify.React;
	const [state, setState] = useState(() => cache.get(key) ?? null); // what fetchItems() returned, with all pages so far
	const [error, setError] = useState(null);
	const job = useRef(0); // only the newest request may change the page
	const busy = useRef(false);

	const run = useCallback(
		async (offset, limit) => {
			const id = ++job.current;
			busy.current = true;
			try {
				const page = await fetchItems(tab, folder, sort, offset, limit);
				if (id !== job.current) return;
				const next = { ...page, items: offset ? [...cache.get(key).items, ...page.items] : page.items };
				// An empty page before the end would otherwise be requested forever.
				if (!page.items.length) next.total = next.items.length;
				cache.set(key, next);
				setState(next);
				setError(null);
			} catch (reason) {
				if (id !== job.current) return;
				console.error("[old-library]", reason);
				setError(reason);
			} finally {
				if (id === job.current) busy.current = false;
			}
		},
		[tab, folder, sort, key]
	);

	const reload = useCallback(() => run(0, Math.max(PAGE_SIZE, cache.get(key)?.items.length ?? 0)), [run, key]);
	const more = useCallback(() => {
		const loaded = cache.get(key);
		if (!busy.current && loaded && loaded.items.length < loaded.total) run(loaded.items.length, PAGE_SIZE);
	}, [run, key]);

	useEffect(() => {
		reload();
		let timer;
		const onUpdate = () => {
			clearTimeout(timer);
			timer = setTimeout(reload, 300);
		};
		const sources = [Spicetify.Platform.LibraryAPI.getEvents(), Spicetify.Platform.RootlistAPI.getEvents()];
		for (const events of sources) events.addListener("update", onUpdate);
		return () => {
			job.current++;
			clearTimeout(timer);
			for (const events of sources) events.removeListener("update", onUpdate);
		};
	}, [reload]);

	return { state, error, reload, more };
}

function usePlayer() {
	const { useState, useEffect } = Spicetify.React;
	const read = (data) => (data && !data.isPaused ? (data.context?.uri ?? null) : null);
	const [playing, setPlaying] = useState(() => read(Spicetify.Player.data));
	useEffect(() => {
		const events = Spicetify.Platform.PlayerAPI.getEvents();
		const onUpdate = ({ data }) => setPlaying(read(data));
		events.addListener("update", onUpdate);
		return () => events.removeListener("update", onUpdate);
	}, []);
	return playing;
}

// ---------------------------------------------------------------- components

const Icon = ({ path, size = 20, box = 16 }) =>
	h("svg", { viewBox: `0 0 ${box} ${box}`, width: size, height: size, fill: "currentColor", "aria-hidden": true }, h("path", { d: path }));

const PLAY = "M3 1.713a.7.7 0 0 1 1.05-.607l10.89 6.288a.7.7 0 0 1 0 1.212L4.05 14.894A.7.7 0 0 1 3 14.288V1.713z";
const PAUSE = "M2.7 1a.7.7 0 0 0-.7.7v12.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7H2.7zm8 0a.7.7 0 0 0-.7.7v12.6a.7.7 0 0 0 .7.7h2.6a.7.7 0 0 0 .7-.7V1.7a.7.7 0 0 0-.7-.7h-2.6z";
const BACK = "M10.7 2.3 5 8l5.7 5.7 1.1-1.1L7.2 8l4.6-4.6z";
const FOLDER = "M1 4a2 2 0 0 1 2-2h5.155a3 3 0 0 1 2.598 1.5l.866 1.5H21a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V4zm7.155 0H3v16h18V7H10.464L9.021 4.5a1 1 0 0 0-.866-.5z";
const ARROW = "M2.5 5h11L8 11.5z";
const HEART = "M8 14.2 6.9 13.2C3.4 10 1.2 8 1.2 5.5A3.5 3.5 0 0 1 4.8 2C6 2 7.2 2.6 8 3.5 8.8 2.6 10 2 11.2 2a3.5 3.5 0 0 1 3.6 3.5c0 2.5-2.2 4.5-5.7 7.7z";

function Cover({ item }) {
	const { useState } = Spicetify.React;
	const url = coverUrl(item.images);
	const [broken, setBroken] = useState(null);
	const shown = url && broken !== url;
	return h(
		"div",
		{ className: "oldlib-cover" },
		shown
			? h("img", { src: url, alt: "", loading: "lazy", draggable: false, onError: () => setBroken(url) })
			: h("span", { className: "oldlib-initial" }, (item.name || "?").trim().charAt(0).toUpperCase())
	);
}

function Card({ item, playing }) {
	const path = pathOf(item);
	const name = item.name || "Untitled";
	const onPlay = async (event) => {
		event.stopPropagation();
		try {
			if (playing) await Spicetify.Player.pause();
			else await Spicetify.Player.playUri(item.uri);
		} catch (error) {
			Spicetify.showNotification(`Could not play: ${error?.message ?? "unknown error"}`, true);
		}
	};
	return h(
		"div",
		{ className: `oldlib-card oldlib-card-${item.type}${playing ? " oldlib-card-playing" : ""}`, onClick: () => go(path) },
		h(
			"div",
			{ className: "oldlib-cover-box" },
			item.type === "folder" ? h("div", { className: "oldlib-cover oldlib-folder" }, h(Icon, { path: FOLDER, size: 64, box: 24 })) : h(Cover, { item }),
			h(
				"button",
				{ type: "button", className: "oldlib-play", "aria-label": `${playing ? "Pause" : "Play"} ${name}`, onClick: onPlay },
				h(Icon, { path: playing ? PAUSE : PLAY })
			)
		),
		h(
			"a",
			{
				className: "oldlib-card-title",
				href: path,
				title: name,
				draggable: false,
				onClick: (event) => {
					event.preventDefault();
					event.stopPropagation();
					go(path);
				},
			},
			name
		),
		h("div", { className: "oldlib-card-subtitle" }, subtitle(item))
	);
}

const LikedSongs = () =>
	h("button", { type: "button", className: "oldlib-liked", onClick: () => go("/collection/tracks") }, h(Icon, { path: HEART }), h("span", null, "Liked Songs"));

// Loads the next page when the end of the grid comes near.
function More({ count, more }) {
	const { useRef, useEffect } = Spicetify.React;
	const ref = useRef(null);
	useEffect(() => {
		const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && more(), { rootMargin: "800px" });
		observer.observe(ref.current);
		return () => observer.disconnect();
	}, [count, more]); // a new observer reports again if the end is still in view
	return h("div", { ref, className: "oldlib-more" });
}

const Message = ({ title, text, children }) => h("div", { className: "oldlib-message" }, h("h2", null, title), text && h("p", null, text), children);

function SortButton({ sorts, current, onPick }) {
	const { useState, useEffect, useRef } = Spicetify.React;
	const [open, setOpen] = useState(false);
	const box = useRef(null);
	useEffect(() => {
		if (!open) return;
		const onPointer = (event) => !box.current?.contains(event.target) && setOpen(false);
		const onKey = (event) => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			setOpen(false);
		};
		document.addEventListener("pointerdown", onPointer, true);
		document.addEventListener("keydown", onKey, true);
		return () => {
			document.removeEventListener("pointerdown", onPointer, true);
			document.removeEventListener("keydown", onKey, true);
		};
	}, [open]);
	return h(
		"div",
		{ ref: box, className: "oldlib-sort" },
		h(
			"button",
			{ type: "button", className: "oldlib-sort-button", "aria-haspopup": "menu", "aria-expanded": open, onClick: () => setOpen(!open) },
			`Sort by: ${current.label}`,
			h(Icon, { path: ARROW, size: 12 })
		),
		open &&
			h(
				"div",
				{ className: "oldlib-sort-menu", role: "menu" },
				sorts.map((sort) =>
					h(
						"button",
						{
							key: sort.id,
							type: "button",
							role: "menuitemradio",
							"aria-checked": sort === current,
							onClick: () => {
								setOpen(false);
								onPick(sort);
							},
						},
						sort.label
					)
				)
			)
	);
}

function Header({ title, folder, parent, children }) {
	return h(
		"header",
		{ className: "oldlib-header" },
		folder &&
			h(
				"button",
				{ type: "button", className: "oldlib-back", "aria-label": "Back to the parent folder", onClick: () => go(parent ? folderPath(parent) : ROUTE) },
				h(Icon, { path: BACK })
			),
		h("h1", { title }, title),
		children
	);
}

const Retry = ({ onClick }) => h("button", { type: "button", className: "oldlib-retry", onClick }, "Try again");

// One tab or folder: its title, sort button and grid.
function View({ tab, folder, sort, onSort }) {
	const { state, error, reload, more } = useLibrary(tab, folder, sort);
	const playing = usePlayer();
	const items = state?.items.filter((item) => item.type === "folder" || PAGES[item.type]) ?? [];
	const liked = tab.id === "playlists" && !folder;
	const complete = state && state.items.length >= state.total;
	const empty = folder ? { title: "This folder is empty" } : { title: tab.empty, text: tab.hint };
	const failure = !state ? (folder ? "Could not open this folder" : "Could not load your library") : "Could not load everything";
	return h(
		Spicetify.React.Fragment,
		null,
		h(
			Header,
			{ title: folder ? (state?.name ?? "") : tab.label, folder, parent: state?.parent },
			h(SortButton, { sorts: SORTS[tab.id], current: sort, onPick: onSort })
		),
		state &&
			(liked || items.length > 0) &&
			h(
				"div",
				{ className: "oldlib-grid" },
				liked && h(LikedSongs),
				items.map((item) => h(Card, { key: item.uri, item, playing: playing === item.uri }))
			),
		complete && !items.length && !error && h(Message, empty),
		state && !complete && !error && h(More, { count: state.items.length, more }),
		error && h(Message, { title: failure }, h(Retry, { onClick: reload }))
	);
}

function Page() {
	const { useState, useEffect } = Spicetify.React;
	const { History } = Spicetify.Platform;
	const [{ tab, folder }, setView] = useState(() => viewAt(History.location.pathname));
	const [sorts, setSorts] = useState(readSorts);
	const sort = sortOf(tab, sorts);
	const pickSort = (picked) => {
		const next = { ...sorts, [tab.id]: picked.id };
		saveSorts(next);
		setSorts(next);
	};
	useEffect(
		() =>
			History.listen((update) => {
				const pathname = (update.location ?? update).pathname;
				if (pathname.startsWith(ROUTE)) setView(viewAt(pathname));
			}),
		[]
	);
	return h(
		"section",
		{ className: "oldlib-page contentSpacing" },
		h(
			"nav",
			{ className: "oldlib-tabs", "aria-label": "Your Library" },
			TABS.map((entry) =>
				h(
					"button",
					{
						key: entry.id,
						type: "button",
						className: entry === tab ? "oldlib-tab oldlib-tab-active" : "oldlib-tab",
						"aria-current": entry === tab ? "page" : undefined,
						onClick: () => (entry !== tab || folder) && go(entry.path),
					},
					entry.label
				)
			)
		),
		h(View, { key: `${folder ?? tab.id}:${sort.id}`, tab, folder, sort, onSort: pickSort })
	);
}

function render() {
	return h(Page);
}
