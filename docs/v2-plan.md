# Version 2.0 plan

Status: agreed in outline, steps 1 and 2 are built. Decided: only approved people can create games. Still open: the questions at the end.

## The idea

Anyone can sign in and ask to create games. Once the site owner approves them, they can create as many as they need, and become the **manager** of each: they choose its settings, get a link, and send it to the players, who land directly in that game. Many games can run at the same time without seeing each other.

## Who can do what

| | Signs in | Can do |
|---|---|---|
| **Player** | Only if the game requires it | Pick songs, guess and see results in games they have the link to |
| **Manager** | Always, and approved by the site owner | Everything the host does today, in their own games only |
| **Site owner** (you) | Always | Approve managers, connect Spotify, see and remove any game, block an account |

The host code goes away. The site owner is recognised by their account, set in Netlify.

## How it works for people

**Manager**

1. Opens the site, chooses "Create a game" and signs in with Google or with email and password.
2. The first time, asks for approval with one button and a short note about who they are. The page says it is waiting, and opens up by itself once approved.
3. Names the game and chooses its settings. Everything has a default, so a name is enough.
4. Gets a link such as `/g/k7m2xq9p`, with buttons to copy it or share it on WhatsApp.
5. Runs the game from a page like today's host page.
6. Finds all their games, running and finished, under "My games".

**Site owner**

1. Gets an email when someone asks to create games. This works without a domain, because it goes to your own inbox.
2. Approves or declines on the site owner page. Approval can be taken back; that person's running games continue, but they can't create new ones.
3. Can also send an invitation link that approves whoever signs in with it first, for friends you already know.

**Player**

1. Opens the link and sees that game's name and who has joined.
2. Types a name, or signs in if the game requires it.
3. Continues exactly as today.

Someone who opens the site without a link sees "Create a game", "My games" and a box for a game code.

## Game settings

| Setting | Default | Can change |
|---|---|---|
| Game name | the date | any time |
| Language | the manager's | any time |
| Songs per player | 1 | before the quiz starts |
| How players join | by name | until the first player joins |
| Spotify playlist | on | before the quiz starts |

### Joining by name or with an account

- **By name** works like today, and the manager can add people in advance.
- **With an account**, a player's place belongs to their account, so nobody else can open it, and they can continue on another device. They still choose the name others see. The manager can remove players but not add them in advance, because there is no account to attach them to.

Joining by name has a weakness that exists today too: anyone with the link can type someone else's name, and see or change that person's songs. With games open to the public this matters more, so 2.0 should remember the browser that first used a name. Another browser that types the same name is asked to get the manager's approval. Names the manager added in advance are free until someone uses them.

## Main decisions

### Sign-in: Firebase Authentication

It covers Google and email/password, it sends the confirmation and password reset emails itself, and you already know it. The free plan covers up to 50,000 active users a month.

- The page loads Firebase only when someone signs in, so players who join by name never download it.
- The server checks each sign-in with Google's public keys and the project's id. No Firebase secret is stored in Netlify.
- Email accounts must confirm their address before creating a game. Google accounts are already confirmed.
- I suggest a **new Firebase project** for this game, so its users don't mix with your other projects' and the emails show the right name.

Netlify Identity was the alternative. It works, but changing the sender or the text of its emails needs a paid plan, and it can't be tried on a local machine.

### Storage: stay with Netlify Blobs

Each game gets its own separate space, so most of today's tested game rules can be reused. A database would help with searching across games, which 2.0 doesn't need. Moving later stays possible because all storage goes through one place in the code.

```
games/<game>/info               when it was created; later its manager and co-managers
games/<game>/meta, settings     stage, name, language, songs per player
games/<game>/entries/<player>   name, songs; later account or browser
games/<game>/guesses/<player>   answers, by player id
games/<game>/games/<result>     one per ending, for the PDF
users/<account>/profile         approved, waiting or blocked
users/<account>/games/<game>    what "My games" lists
playlists/<playlist>
spotify-auth
```

Answers will point to a player's id and not their name, so players can be renamed during a game.

**Test and live data must be separate.** Blobs are shared by the live site and every preview of it. 2.0 will use its own storage, and a separate one again for previews, so testing can never touch a real game.

### Spotify: everything stays in your account

Spotify limits an app like this to 5 connected Spotify users, and its owner needs Premium. Managers therefore can't connect their own accounts. All playlists are created in yours, as today. This has these consequences:

- The names managers give their games appear on your public Spotify profile, as today. That is one more reason to approve managers.
- All games share one limit on searches. The server will remember recent searches and limit each visitor.
- **The biggest risk of 2.0:** Spotify's developer rules say not to build games or quizzes. Approving managers keeps the site small and among people you know, which lowers the risk but doesn't remove it. Spotify could switch off the app's access, and with it song search, song links and playlists. All Spotify code will stay in one place so another source could replace it, but there is no equal replacement for the playlists.

### Email

The site can currently email only your own inbox, because Resend sends to other people only from a domain you own, and `netlify.app` doesn't count. Without a domain, managers download the PDF. With one, the results can be emailed to them, and the links get a nicer address too.

### Protection

- Creating a game checks on the server that the account is approved, and every manager action that it manages that game.
- Game codes are random and can't be guessed in practice.
- Each manager can have up to 5 unfinished games, and repeated requests from one visitor are slowed down.
- Email addresses stay in Firebase. The game stores only an account id and the name shown to others.
- Anyone can delete their account, and their games with it. Games nobody has touched for 30 days and that never finished are deleted.
- A short privacy page, which Google expects for a public sign-in screen.

## More improvements I suggest

**Worth including in 2.0**

- **Co-managers:** a second person can run the game, for example so the manager can play too.
- **Play again:** a new game with the same players and settings in one click.
- **QR code** for the link, for people in the same room.
- **Hand over a name:** the manager can free a name for someone who changed phones.

**Good for later (2.1 and on)**

- Reminders for who hasn't picked or guessed yet, as a ready WhatsApp message.
- A live reveal: songs one by one on a shared screen, with the scores building up.
- Statistics across a group's games, such as who is hardest to guess.
- Themes for a game, such as "songs from school".

**Not planned:** chat, public game listings and payments.

## Steps

2.0 went live with step 1, in January 2027, because no 1.0 game was running. Each step is a separate pull request into `master`, and **merging it puts it live**. So every step has to leave a site that works, and is merged when no game is running.

1. **Groundwork (live).** Split the page's single file into parts, and give 2.0 its own storage with test data kept apart. Nothing visible changes.
2. **Many games (built).** Game codes and links, settings per game, and the current rules working inside each game.
3. **Accounts.** Firebase sign-in, asking for and giving approval, creating games, "My games" and manager permissions. The host code is removed.
4. **Joining.** Name or account, remembering the browser for names, and freeing a name.
5. **Site owner page.** Invitation links, Spotify connection, list of games, blocking, limits and automatic clean-up.
6. **Extras.** Co-managers, play again, QR code, privacy page.
7. **Release.** Try it with a few friends, bring the 1.0 archive into your account, and tag 2.0.0.

**Tests to add:** one game can never read or change another, a manager can't manage someone else's game, someone who isn't approved can't create one, a forged or expired sign-in is refused, and a full game in both joining modes and both languages.

## Moving from 1.0

- 1.0's archive is copied into the site owner's "My games". The original data is not changed.
- Until then the archive isn't visible on the site, but nothing in it was deleted.
- Spotify has to be connected again in 2.0.
- If something goes wrong, making `release/1.0` Netlify's production branch restores the old site with its data.
- Old links keep opening the site, which now shows the new home page.

## Questions for you

1. **Firebase:** is a new project all right, or do you want to use an existing one? *Suggested: new.*
2. **A domain:** do you want to buy one? *Needed only for emailing results to managers.*

## Sources

Checked in January 2027. Confirm limits before relying on them.

- Firebase: [limits](https://firebase.google.com/docs/auth/limits), [pricing](https://firebase.google.com/pricing), [checking sign-ins on a server](https://firebase.google.com/docs/auth/admin/verify-id-tokens)
- Netlify: [Identity is staying](https://answers.netlify.com/t/netlify-identity-is-staying-feb-2026-reversal-what-changed-whos-affected-and-how-to-proceed/162733), [Identity guide](https://github.com/netlify/context-and-tools/blob/main/skills/netlify-identity/SKILL.md), [Blobs guide](https://github.com/netlify/context-and-tools/blob/main/skills/netlify-blobs/SKILL.md)
- Spotify: [changes of February 2026](https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security), [limits update of July 2026](https://developer.spotify.com/blog/2026-07-23-web-api-quota-updates), [developer policy](https://developer.spotify.com/policy)
