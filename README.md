# Who's who's? (של מי של מי?)

A party quiz. Everyone picks a song on Spotify (or several, if the host says so). When the host starts the quiz, each player sees all the songs as a numbered tracklist and matches every song to the person who picked it. Scores and right/wrong answers appear only after the host ends the game.

## Many games at once

The host creates games at `/#admin` and sends each one's link (`/g/<code>`) to its players. Every game has its own players, songs, name, language, settings and archive, and none can see or change another. The same page lists all games, and holds what they share: the Spotify account and its playlists. Deleting a game there also deletes its archive; its Spotify playlist stays.

All games are run with the same host code for now; managers with their own accounts come later (see `docs/v2-plan.md`).

## How it plays

1. **Setup.** Players open the game's link, enter their name and paste a link to their song. Or the host adds everyone in the host view (Players and songs tab).
2. **Live.** The host presses *Start quiz*. It also starts by itself when a player who was already on the list adds the last missing song; people who add themselves never trigger that. Each player enters their name, plays part of each song, and picks who chose it. Their own song is skipped. Each person can be matched to as many songs as they picked.
3. **Finished.** The host presses *End game and show results*. Each player enters their name again and sees only their own score and which answers were right or wrong. The host's Selections tab shows everyone's answers and scores once the game ends, or earlier with *Show answers*.

### Naming the game

The host names a game when creating it, and can change the name at the top of its host page. Players see the name on their pages, and it carries over to the playlist, the archive, the PDF and the email. Resetting the game keeps the name.

### Playing as the host

The host view hides who picked what: the songs are hidden, with a *Show songs* button that works once more than 3 players have added songs and lists them alphabetically, apart from the players, and the Selections tab only shows who has submitted. *Show answers* is separate: it reveals who picked what, after a spoiler warning. Both are switched off again whenever the game moves to its next stage.

### Listening

The round button next to each song on the quiz and results pages plays it from about 40% in, in Spotify's own embedded player below the list. The song's title opens it in the app. Spotify may play only a short preview, for example to people who aren't signed in to it in that browser.

Only songs on Spotify can be added, so that every song can go into the game's playlist. Players search by name or paste a song link; short `spotify.link` links are followed to the song. Songs from older games that were added from YouTube still play, but aren't in the playlist.

A song can be in the game only once: whoever picks it second is asked to choose another one, without being told who has it. Only the link counts, so another version of the same song is fine.

### Songs per player

The host sets how many songs each person picks (1 to 5, normally 1) at the top of the host view, before the quiz starts. The number stays when the game is reset. When matching, each name can be used that many times, and only who picked a song matters: the order in which they added their songs has no effect.

### Languages

The whole site is in Hebrew and English, with a button to switch; each browser remembers its choice. The host sets each game's default language, for people who haven't picked one, at the top of the host view. It stays until changed, also when a game is reset. The PDF and the email use the default language at the time they are made. The playlist's name follows it until the game ends, unless the host renamed the playlist. Translations live in `public/js/translations.js`, including the server's messages, so update it when you change a Hebrew text.

### Fixing a song mid-game

While the quiz is running, the host can still replace a player's song in the Players and songs tab. Submitted answers are kept, and the game's Spotify playlist is updated. If the playlist wasn't created when the quiz started, the host can create it from the top of the host view, which also shows Spotify's error if there is one. Playlists are public, so anyone with the link can open them. To fix a song after the game ended, reopen the quiz first; ending it again adds a corrected record to the archive.

### Starting over

If the quiz started too early, *Reopen sign-up* goes back to collecting songs so that more people can join. Players and songs stay; answers already sent are deleted. Starting again updates the same playlist.

*Reset game* keeps the players but clears their songs and answers, so everyone picks a new song. *Remove all players* clears the players too. A finished game stays in the archive either way; one that hasn't ended is not saved.

### Game archive

Every game that ends is saved to the archive: its songs and who picked each one (no answers or scores). Reopening a game and ending it again adds a new record; delete the outdated one if you don't need it. The Game archive tab lists the game's past rounds. Click one to see its songs with their links, give it a name (also shown in the PDF and email), download it as a PDF, email the PDF to yourself (again), open its Spotify playlist, create or refresh that playlist, or delete it for good.

There are no accounts. Names are unique within a game (case-insensitive). The host view is protected by a single host code.

## Deploy on Netlify

1. Push this folder to a GitHub repo (see below).
2. In Netlify: **Add new site → Import an existing project**, pick the repo. Build settings are read from `netlify.toml`, nothing to fill in.
3. Under **Site configuration → Environment variables**, add `ADMIN_CODE` with the host code you want. Redeploy.
4. Open the site. The host's pages start at `/#admin`.

Game data is stored in Netlify Blobs, which needs no setup on Netlify.

### Emailing the PDF

To also get each finished game's PDF by email:

1. Open a free account at [resend.com](https://resend.com) **with the address that should receive the emails**, and create an API key.
2. In Netlify, add two environment variables and redeploy:
   - `RESEND_API_KEY` – the key.
   - `ARCHIVE_EMAIL` – the address to send to.

Resend's default sender only delivers to the account's own address. To send elsewhere, verify a domain in Resend and set `EMAIL_FROM` (e.g. `Quiz <quiz@example.com>`). Without these variables everything else still works; nothing is emailed.

## Run locally

```bash
npm install
npm test                                   # backend tests
ADMIN_CODE=secret node test/dev-server.mjs # quick local server, in-memory data, http://localhost:8888
# or, with real Netlify Blobs:
ADMIN_CODE=secret npx netlify dev
```

## Push to GitHub

```bash
git init && git add . && git commit -m "Who's who's?"
gh repo create whos-whos --public --source=. --push
```

## Versions

Numbers look like `1.0.0`: the first changes for a new generation, the second for new features, the third for fixes. `CHANGELOG.md` says what is in each, and every release has a git tag such as `v1.0.0`.

- `master` holds the newest version and is what's live: merging into it updates the site.
- `release/1.0` holds version 1.0, in case it's needed again, and gets only fixes. To release one: fix it there, raise the last number in `package.json`, add it to the changelog and tag it. Then merge `release/1.0` into `master` so the fix isn't lost.
- Netlify puts one branch live, its *production branch*. Going live with a new version, or back to an old one, means changing that setting.

## Layout

- `public/index.html`, `public/style.css` – the page itself and its look. There is no build step: the browser loads the files as they are.
- `public/js/` – the page's code. `main.js` starts it, `play.js` has the players' pages `host.js` the host's page of one game and `home.js` the front page and the list of games; the rest are shared parts, described at the top of each file.
- `netlify/functions/api.mjs` – the Netlify function, served at `/api/*`.
- `netlify/functions/lib/game.mjs` – game rules and API handlers.
- `netlify/functions/lib/games.mjs` – the list of games, and keeping each one's data apart.
- `netlify/functions/lib/pdf.mjs`, `email.mjs` – the archive PDF and its email.
- `test/` – backend tests and the local dev server.

## Good to know

- Songs appear as numbered tracks with a Listen button. Titles aren't shown because the app only stores links.
- Answers are validated on the server, and the list of who picked what is never sent to players until the game is finished.
- Anyone who knows a player's name can answer as them. That is the trade-off of having no passwords. The host can reset a submission while the quiz is live.
