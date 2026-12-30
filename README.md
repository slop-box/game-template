# my-game

A [Slop Box](https://github.com/slop-box/slopboxhub) party game.

This repo started from `slop-box/game-template`. The template's demo is a buzzer: phones join with a name and race to buzz, and the TV shows the join QR code, the players, and who buzzed first. Replace the game and keep the plumbing.

## Start a new game from this template

1. **Create your repo:** on GitHub, open `slop-box/game-template`, click **Use this template → Create a new repository**, set the owner to `slop-box`, and clone it. Name the repo after your game's id (step 2), all lowercase, e.g. `space-lawyers`, so the repo, image and address all match.
2. **Choose your game's id:** lowercase letters, digits and hyphens, e.g. `space-lawyers`. It becomes your game's address (`https://<id>.<domain>`) and image name. Check that [games.json](https://github.com/slop-box/slopboxhub/blob/main/games.json) doesn't already use it.
3. **Set the id** everywhere in one go:
   ```
   npm run set-id -- space-lawyers
   ```
4. **Run it:**
   ```
   npm start
   ```
   - On your computer, open `http://localhost:3000/tv`.
   - On your phone (same Wi-Fi), open `http://<your-computer's-ip>:3000/` or scan the QR code on the TV page.

   There's nothing to install, because the template has no dependencies.
5. **Make your game.** Edit:
   - the game rules and state in `server.js`, in the section marked "game state"
   - the phone screen in `public/index.html` and `public/phone.js`
   - the TV screen in `public/tv.html` and `public/tv.js`. Keep `public/tv-remote.js` as it is: it handles full screen, the remote's Back button and keeping the TV awake (see below).
   - the test in `test.js`

   Run `npm test` before pushing. The publish workflow runs it too, and won't publish if it fails.
6. **Push to `main`.** This publishes `ghcr.io/slop-box/my-game`. After the first publish, open the package in the org's **Packages** tab, then go to **Package settings → Change visibility → Public**.
7. **Add the game to Slop Box** with a pull request on `slop-box/slopboxhub`, using the snippets below.

### Phone-only game?

A TV is optional:
- Delete `public/tv.html`, `public/tv.js` and `public/tv-remote.js`, and the `'/tv'` route in `server.js`.
- Tag it `no-tv` instead of `tv-required` in the `games.json` entry.
- Set `PHONE_CAN_START = true` in `public/phone.js`, so a phone can start a room. Slop Box's **Start New Room** then opens `/?new=1`, which asks only for a name.

Players then open the game from the Slop Box page instead of scanning a QR code.

To keep the TV page but let groups play without it, keep the TV files, set `PHONE_CAN_START = true`, and tag the game `tv-optional`.

## Add it to Slop Box (hub pull request)

Add these three pieces to `slop-box/slopboxhub`. The server owner merges the pull request and turns the game on.

**`games.json`:** add an entry. Write `players` in lowercase, because it shows as a chip. Pick `tags` from Tags in [CONTRIBUTING.md](https://github.com/slop-box/slopboxhub/blob/main/CONTRIBUTING.md#tags):
- **Exactly one TV tag:** `tv-required`, `tv-optional` or `no-tv`.
- **Exactly one phone tag:** `phone-each` if every player needs a phone, or a set number of phones for the whole group: `phones-1`, `phones-2` and so on, or a range like `phones-1-2`. The TV and a tablet don't count as phones.
- **Any extras that apply:** `tablet`, `beta`.
```json
{
  "id": "my-game",
  "name": "My Game",
  "players": "3–8",
  "tags": ["tv-required", "phone-each"],
  "blurb": "One sentence that makes people want to play.",
  "repo": "https://github.com/slop-box/my-game"
}
```

**`docker-compose.yml`:** add a service. It must have no `ports:`, because Caddy is the only way in. `SLOPBOX_ROOMS_TOKEN` lets the host close the game's rooms from the admin page. The last label is the update lock: before updating the game, Watchtower runs it inside the container, and it skips the update while games are open at a party.
```yaml
  my-game:
    image: ghcr.io/slop-box/my-game:latest
    restart: unless-stopped
    networks: [slopbox]
    environment:
      SLOPBOX_ROOMS_TOKEN: ${SLOPBOX_ROOMS_TOKEN:-}
    labels:
      net.unraid.docker.icon: https://${SLOPBOX_DOMAIN}/icon-512.png
      com.centurylinklabs.watchtower.enable: "true"
      com.centurylinklabs.watchtower.lifecycle.pre-update: >-
        node -e "fetch('http://hub:8080/update-allowed?id=my-game').then(r=>process.exit(r.ok?0:75),()=>process.exit(75))"
    mem_limit: 512m
    cpus: 1.0
```
If the game saves anything, save it under `process.env.DATA_DIR` (`/app/data`) and give the game a Docker volume, `my-game-data`. Add it to the service:
```yaml
    volumes:
      - my-game-data:/app/data
```
Then add one line to the top-level `volumes:` block near the top of the file, next to `hub-data`. Leave the line bare:
```yaml
volumes:
  hub-data:
  my-game-data:
```
Docker fills the new volume from the image's `/app/data`. The Dockerfile already creates that folder owned by `node`, so the game can save with no setup on the server.

**`proxy/Caddyfile`:** add a route. `import gate` keeps the game closed until the host opens Slop Box for a party.
```
http://my-game.{$SLOPBOX_DOMAIN} {
	import gate
	reverse_proxy my-game:3000
}
```

## How it fits the Slop Box contract

The full rules are in [GAME_CONTRACT.md](https://github.com/slop-box/slopboxhub/blob/main/GAME_CONTRACT.md). This template already follows them:

- **Server:** listens on `$PORT` (default 3000), serves phones at `/` and the TV at `/tv`, and answers `GET /healthz` with the commit it was built from (`{"ok":true,"version":"<commit>"}`). Slop Box lets `/healthz` through even while games are closed, so you can check when your latest push is live.
- **Rooms:** the TV opens a room with a 4-letter code, and phones join it with the code. Scanning the QR code (`/?room=<code>`) skips the code box: a phone that was already in that room rejoins straight away under its name, otherwise it asks only for a name (the box starts empty, so an old name never carries over to a new room). Slop Box's join form adds the name (`/?room=<code>&player=<name>`), which joins at once; if that fails, the form shows the reason with the name filled in. One server runs several rooms. `GET /rooms` lists the open codes, which the Slop Box page counts for its **Join Room** button. `/tv?new=1` (Slop Box's **Start New Room**) skips the title screen. `POST /rooms/<code>/close` lets the Slop Box host close a room from the admin page; it needs `Authorization: Bearer <SLOPBOX_ROOMS_TOKEN>` and refuses everything when that variable isn't set. Keep this plumbing when you replace the game.
- **Names:** 10 characters at most, cut on the phone and the server. Check that `WWWWWWWWWW` fits everywhere your game shows a name.
- **Timed text boxes:** the demo has none. If your game adds one, submit what's typed when time runs out ([rule 21](https://github.com/slop-box/slopboxhub/blob/main/GAME_CONTRACT.md#players)).
- **Leave room:** the phone and TV screens have a **Leave room** button that goes back to the Slop Box page (`Game.hubUrl()` in `public/common.js`). On the TV it closes the room for everyone, using the `host` secret only that TV got from `create`. On a phone it sends `leave`, which takes the player out of the room. Keep a Leave room button on every screen of your game.
- **URLs:** the join QR code uses the address the TV opened (`location.origin`), so it shows `https://my-game.<domain>` behind Slop Box. Set `PUBLIC_URL` to override it.
- **Live updates:** server-sent events (`/events`), with actions sent as `POST /action`. Phones reconnect on their own after locking.
- **Docker:** non-root, saved data only in `/app/data`, the Watchtower label, and a healthcheck.
- **TV browsers:** the browser code avoids newer JavaScript and CSS, so older TV browsers (e.g. LG webOS 6) work.
- **TV remote:** `public/tv-remote.js` makes the first OK press go full screen, makes Back ask "Press Back again to leave" so a stray press doesn't end the game, and keeps the TV from dimming, sleeping or starting its screen saver while the page is open. To do that it loops a blank, silent video full screen behind the page, under a cover painted with the page's background (LG TVs only hold off the screen saver while a video plays full screen). If your TV page has menus or zoomed views, close them on Back first with `TvRemote.init({ onBack: function () { /* close it; return true if you did */ } })`. Pass `toast: function (msg) { … }` to show the message in your game's style.

## Updating the game on the server

- **Push to `main`:** the server picks it up on Watchtower's next scheduled run, but not while games are open at a party.
- **To test on the server:** just push. Watchtower checks every couple of minutes, so the game is usually live a few minutes after the publish finishes. The workflow's **Deploy now** box isn't turned on, so it only publishes the image and prints a warning.
