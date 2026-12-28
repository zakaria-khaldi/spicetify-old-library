# Old Library for Spicetify

Brings back Spotify's old left sidebar and "Your Library" page, as they were in Spotify 1.2.13 and earlier.

It has two parts:

- **`oldLibrary.js`**, an extension that replaces the sidebar.
- **`old-library`**, a custom app with the old "Your Library" page. It is optional: without it, the "Your Library" button shows Spotify's own library, with a button to go back.

Both are plain JavaScript with no build step.

## Features

**Sidebar**

- Home, Search, Your Library, Create Playlist and Liked Songs
- A Marketplace link under Your Library, if Spicetify Marketplace is installed (it replaces the cart button in the top bar)
- A compact, text-only playlist list, with nested folders that stay open or closed after a restart
- The open playlist is highlighted, and the one playing has a speaker icon
- Click to open, double-click to play
- Right-click to play, copy the link, rename, delete, or create a folder
- Drop songs onto a playlist to add them, and drag playlists and folders to reorder them
- Resizable width: drag the right edge, or double-click it to reset
- Colors follow your theme

**Your Library page**

- Playlists, Podcasts, Artists and Albums tabs with a cover grid
- Playlist folders open on their own page, including folders inside folders
- A sort button: recents, date added, name, or artist (creator for playlists and podcasts), remembered for each tab. Playlists can also follow the sidebar's order
- A play button on each cover, folders included

If your playlists can't be loaded, Spotify's own library comes back.

## Install

You need [Spicetify](https://spicetify.app). Download this repository, open a terminal in its folder, then run the commands for your system.

Linux and macOS:

```sh
CONFIG="$(dirname "$(spicetify -c)")"
mkdir -p "$CONFIG/Extensions" "$CONFIG/CustomApps"
cp oldLibrary.js "$CONFIG/Extensions/"
cp -r old-library "$CONFIG/CustomApps/"
spicetify config extensions oldLibrary.js
spicetify config custom_apps old-library
spicetify apply
```

Windows (PowerShell):

```powershell
$config = Split-Path (spicetify -c)
New-Item -ItemType Directory -Force "$config\Extensions", "$config\CustomApps" | Out-Null
Copy-Item oldLibrary.js "$config\Extensions\"
Copy-Item old-library "$config\CustomApps\" -Recurse -Force
spicetify config extensions oldLibrary.js
spicetify config custom_apps old-library
spicetify apply
```

To update, download the new version and run the same commands again.

## Settings

Click your profile picture, then **Old library**:

- **Use old library** turns the sidebar on or off.
- **Hide Home in top bar** hides the duplicate Home button.
- **Drag to reorder** turns playlist reordering on or off.

## Uninstall

```sh
spicetify config extensions oldLibrary.js-
spicetify config custom_apps old-library-
spicetify apply
```

## Compatibility

Tested with Spotify 1.2.95 and Spicetify 2.46.7 on Linux. Windows and macOS are untested. It relies on Spotify's internal code, so a Spotify update can break it.

## Known limits

- Only songs and episodes can be dropped onto a playlist, not whole albums.
- There is no warning when a song is already in the playlist.
- The interface is in English only.

## License

[MIT](LICENSE). Not affiliated with Spotify.
