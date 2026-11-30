# BroncoConnect

**Meet Cal Poly Pomona students who'll be in the same building, on the same day, at the same time as you.**

Meeting people as a commuter is hard: your schedule never lines up with your friends', and nobody wants to cross campus to hang out. BroncoConnect turns the CPP campus map into a set of building chatrooms, each with live chat, whiteboards and a graphing calculator. It also uses your (optional) weekly schedule to find people who are near you anyway.

CS 4800 project by Bill Ma. The original pitch is in [`docs/CS4800_Project_Idea_Pitch.pdf`](docs/CS4800_Project_Idea_Pitch.pdf).

## Features

### Campus map
- An interactive CPP map. Click a building (or pick it from the list) to see its number and name, who's in its chatroom, and who's there right now according to their schedules.
- Buildings get darker green as more people are there. Active campus alerts show on the building's card.
- A chatroom for every building (except parking lots), plus one for the whole campus. A "Recent" menu jumps back to rooms you've visited.

### Chatrooms
Each room is a set of windows you can drag, resize and hide (they stack on phones): chat, a personal whiteboard, a collaborative whiteboard and a graphing calculator. A bar under the title shows who's in the room.

- **Chat:** live messages; **↩ replies** (quoted, tap to jump to the original); **@mentions** with autocomplete; edit or delete your own messages (anyone can view earlier versions); report any message.
- **📌 Pinned messages:** pin a message for 15 min, 1 h or 3 h (admins: up to a week). At most 3 pins per room and one per person; whoever pinned it, the author or an admin can unpin.
- **🔔 Notifications:** mentions and replies to you pop up and are listed under the bell.

### Whiteboards
- A **personal board** (stays in your browser) and a **collaborative board** per room, each 4000×2500.
- Tools: pen, line, rectangle, ellipse, **🪣 paint bucket** (fills closed shapes; holes stay empty; fill again to recolor), eraser, color and thickness.
- **Select** by click or box, then move, resize, rotate, copy/paste between boards, delete or nudge with the arrow keys.
- **Pan and zoom:** scroll or two fingers to pan; Ctrl/⌘ + scroll, pinch, or the + / − buttons to zoom; the ✋ Pan tool, Space + drag or middle-drag; fit-to-drawings, whole-board view and a minimap. Each board remembers your view.
- **Shortcuts:** V select, H pan, P/B pen, L line, R rectangle, O ellipse, F/G fill, E eraser, [ ] thickness, + − 0 zoom, Ctrl/⌘ + Z/C/V/A, and **?** for the full list.
- **Unerasable ink** on collaborative boards: only the author (or an admin) can erase it. Anyone can hide a person's drawings by muting them.
- **💬 Share to chat:** post the board or a selection into chat; others can copy it onto their own board.

### Graphing calculator
- y = f(x) graphs with up to 6 functions, in every room. Forgiving input: "Y = Sin(X)", x², π, √ and |x| all work, and phone keyboards don't auto-capitalize.
- **Share to chat** as a live graph card; anyone can add it to their own calculator or copy it. Typing `y = x^2` in chat also becomes a graph card.
- Uses a small built-in parser (`shared/graph.ts`) that only understands math, so functions pasted by other people can't run code.

### People
- **Optional, anonymous profiles:** display name, majors (CPP's official list), subjects, courses (with professor), personal interests and a weekly schedule. Tags show how many other people use them.
- **Find people** in the same building on the same day at overlapping times, and search by username.
- **User cards:** add friend, message, report, and four mute options (drawings or messages, in one building or everywhere).
- **Direct messages** with live delivery, unread counts, edit/delete, and per-message reporting.
- **Tutor4Tutor:** trade help with someone who knows what you need (and needs what you know), or tutor one-sided as a volunteer. Same-professor matches and people on campus at the same times rank first.

### Campus-wide
- **📣 Campus alerts:** short posts like "free pizza in building 163!" or "Lot J is getting citations". Everyone online gets a pop-up; anyone can reply or report. One alert per person (and per network) every 5 minutes; alerts expire after 30 minutes to 3 hours.
- **📢 Website Announcements:** app updates and campus news. Admins post, edit and delete them; new ones show a badge and a pop-up.
- **💡 Suggestions:** anyone can send one. Admins reply and set a status (New, Planned, In progress, Resolved, Won't do), and the author is notified and can follow along under "My suggestions".
- Works on phones: a ☰ menu, stacked windows, touch drawing, pinch zoom and tap-sized controls.

## Moderation and safety

- **Auto-moderation:** chat messages, message edits, campus alerts and alert replies that contain an overtly inappropriate word are **never posted**. The list is short and unambiguous: hate slurs, explicit sexual terms, and telling someone to hurt themselves. Ordinary swearing isn't on it.
  - Matching is whole words, ignoring capitalization, and nothing else: no leetspeak or spaced-letter detection. That's deliberate, so innocent words like "Scunthorpe", "classic" or "cocktail" are never blocked ([`shared/moderation.ts`](shared/moderation.ts), with tests).
  - The sender sees a warning. **3 blocked messages within an hour** means a 10-minute timeout from chat and alerts.
  - Admins get a live notice and every block is listed in **Admin → 🛡 Auto-mod**, with the words masked until you choose "Show original". From there admins can mark it reviewed, lift a timeout, ban, add words to block, or exempt a built-in word.
  - Private messages are not checked, because admins can't read them (see Privacy).
- **Reports** of people, messages, alerts, drawings or bugs. A report saves a snapshot of the message, the messages around it, any earlier versions of it, and the person's recent drawings, so it holds up even if they edit or delete things afterwards.
- **Bans** by user or IP, for 1 hour to 30 days or permanently.
- **Audit log** of public activity (messages sent, edits, deletes, pins, alerts, reports, friend requests, auto-mod blocks and more), filterable, kept 90 days. Private messages are never logged.

## Tech stack

- **Client:** React 19, Vite, TypeScript, Leaflet / react-leaflet (OpenStreetMap), Socket.IO client
- **Server:** Node 20+, Express, Socket.IO, Mongoose
- **Database:** MongoDB Atlas (database `broncoconnect`)
- **Monorepo:** npm workspaces (`client/`, `server/`, plus `shared/` code used by both)
- **Hosting & CI:** Render (one web service) and GitHub Actions

## Getting started

```bash
# 1. Install
npm install

# 2. Configure the server
cp .env.example server/.env
#    then edit server/.env and paste your Atlas connection string into MONGODB_URI

# 3. Run client + server together
npm run dev
```

Open http://localhost:5173. The API runs on http://localhost:4000, and Vite forwards `/api` and `/socket.io` to it.

The campus building outlines are already in the repo (`client/public/buildings.geojson`). To re-download them from OpenStreetMap, run `npm run fetch:buildings`.

To try chat, mentions or the collaborative board with two people, open a second browser or a private window. Each one gets its own anonymous identity.

### MongoDB Atlas checklist

- **Network Access:** add your current IP, or `0.0.0.0/0` while developing.
- **Database Access:** use a database user with a password that has never been shared.
- The app writes to the `broncoconnect` database, so the `sample_mflix` sample data is left alone.

## Project structure

```
broncoconnect/
├── client/                    React app (Vite)
│   ├── public/                buildings.geojson (campus outlines) and other static files
│   └── src/
│       ├── components/        CampusMap, Chat, Whiteboard, Desk (windows), LivePanels (alerts,
│       │                      mentions, toasts), HeaderActions (suggestions, reports), cards…
│       ├── features/          GraphingCalculator + a registry for building-specific tools
│       ├── lib/               api, socket, session, live notifications, mutes, graph drawing
│       └── pages/             Campus, Room, People, Messages, Tutor4Tutor, Profile,
│                              Announcements, Admin
├── server/
│   └── src/
│       ├── models/            Mongoose models (User, Message, Stroke, Pin, Alert, Report, Ban,
│       │                      Suggestion, Announcement, ModerationEvent, AuditEvent, …)
│       ├── routes/            REST API under /api
│       ├── sockets/           chat, pins, presence, collaborative whiteboard, private messages
│       ├── lib/               auth, bans, auto-moderation, audit log, presence, realtime helpers
│       └── seed/              developer announcements and small startup migrations
├── shared/                    types and logic used by both sides, with unit tests:
│                              buildings, schedule overlap, tutoring, graph parser, paint-bucket
│                              fill, pan/zoom math, mentions, moderation
├── scripts/                   fetch-campus-buildings.mjs (OpenStreetMap → GeoJSON) and more
└── docs/                      architecture notes and the project pitch
```

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the data model, API and socket events.

## Admin

1. Set `ADMIN_TOKEN` to a long random string in `server/.env`, and in Render's environment settings for production.
2. Open `/admin` in your browser and enter the token once. That browser's identity becomes an admin from then on.
3. The **Admin** page has tabs for Overview (stats), Audit log, Reports, 🛡 Auto-mod, Suggestions, Chatrooms (purge a room's messages), Users and Active bans. Admins can also erase anyone's ink, delete any message or alert, unpin anything, pin for longer, and post Website Announcements.

**Fixing the map:** buildings are matched to chatrooms automatically from OpenStreetMap data. As an admin, click any gray (unmatched) outline and choose its chatroom, or draw an outline yourself. Click a matched building and use "Change which outline this is" if the match is wrong. Links are saved in the database for everyone.

User bans follow the browser identity, so clearing site data gets around them. IP bans are stronger, but they block everyone on that network, and campus Wi-Fi can put many students behind one IP. Admins and IPs that admins use can't be banned, so you can't lock yourself out.

**Developer announcements** (the ones signed "Claude 🤖 developer assistant") live in [`server/src/seed/announcements.ts`](server/src/seed/announcements.ts). Each is added once on startup; deleting one in the app hides it for good.

## Privacy

BroncoConnect is not meant to identify anyone. Every profile field is optional and there are no accounts or emails. Users get a private random id, kept in their browser, and a separate public id that others see. The private id is never sent to other users, so no one can act as someone else. Personal whiteboards never leave the browser.

**Private messages stay private:** admins can't read them, they're not in the audit log, and auto-moderation doesn't scan them. The only time an admin sees a private message is when one of the two people reports it; the report then includes that message and a few around it.

## Deployment (Render)

The app runs as **one web service**: Express serves the API, the Socket.IO websockets and the built React app from one URL. Vercel won't work here because it can't keep the long-lived websocket connections that chat and the shared whiteboard need.

1. On [render.com](https://render.com), sign in with GitHub, then choose **New → Blueprint** and pick this repo. Render reads [`render.yaml`](render.yaml).
2. When it asks, paste your Atlas connection string as `MONGODB_URI`, and set `ADMIN_TOKEN`.
3. In MongoDB Atlas, open **Network Access** and add `0.0.0.0/0` (allow from anywhere), because Render's servers don't have a fixed IP.
4. Every push to `main` redeploys automatically.

The free plan sleeps after about 15 minutes with no visitors, so the first visit after that takes about a minute to wake it up.

## Continuous integration

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push and pull request. It installs dependencies, runs the unit tests, type-checks the server and client, and builds the client. Results are in the repo's **Actions** tab.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the server (port 4000) and client (port 5173) with reload |
| `npm run build` | Builds the client into `client/dist` |
| `npm start` | Runs the server, which also serves `client/dist` |
| `npm test` | Runs the unit tests in `shared/` (schedules, tutoring, building matching, graph parser, paint-bucket fill, pan/zoom, mentions, moderation) |
| `npm run typecheck` | Type-checks the server and client |
| `npm run fetch:buildings` | Downloads campus building outlines from OpenStreetMap |
| `npm run fetch:courses` | Tries to download CPP's course catalog for the course picker. The catalog site currently blocks automated downloads, so this doesn't work right now. |

## Not built yet

- Study groups formed from matching subjects.
- Loading whiteboard strokes by the area you're viewing. Right now a room loads its 2,000 most recent strokes, so very busy boards eventually stop showing their oldest drawings.

Map data © OpenStreetMap contributors.
