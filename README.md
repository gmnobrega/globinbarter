# BDO Barter Stock Bot

Dockerized Discord bot for tracking one BDO barter stock per Discord user.

## Setup

1. Copy `.env.example` to `.env`.
2. Fill in `DISCORD_TOKEN` and `DISCORD_CLIENT_ID`.
3. For testing, set `DISCORD_GUILD_ID` so slash commands appear immediately in one server.
4. Run:

```bash
docker compose up --build
```

The bot stores SQLite data in `./data/bdo-barter.sqlite` through the Docker volume mount.

The bot also supports commands in DMs with the bot. DM slash commands are global commands, so they can take longer to appear than guild test commands. As an immediate fallback, the bot also understands private text messages like `/stock show`, `/stock template`, and `/barter`.

Stopping the container does not delete data when running with the provided Compose file, because `./data` is bind-mounted into the container. Cloud deploys must attach persistent storage to `/app/data`; otherwise data can be lost on redeploy.

## Commands

- `/stock new` creates a zeroed stock, with overwrite confirmation.
- `/stock import file:<json>` validates and previews a bot stock JSON before replacing your stock.
- `/stock template` sends an empty import-ready JSON template.
- `/stock set item:<item> quantity:<number>` sets one item to an exact quantity, creating your stock if needed.
- `/stock add item:<item> quantity:<number>` adds or subtracts one item quantity, creating your stock if needed.
- `/stock show tier:<all|1|2|3|4> public:<false|true>` shows stock, private by default.
- `/stock export` sends your stock JSON as a backup file.
- `/barter` starts the guided barter flow with selects, buttons, and modals.

Users can recover their own data by keeping `/stock export` backups and restoring them with `/stock import`. They can also fix single-item mistakes with `/stock set` or `/stock add`.

In a private DM with the bot, the same stock commands can be sent as text. For imports, attach the JSON file and send `/stock import` in the same message.

## Barter Rules

The MVP catalog supports T1 through T4 items from the PT-BR CSV. T1->T2 and T2->T3 barters let you choose an output ratio of `2` or `3`. T3->T4 always outputs `2`. The quantity modal defaults to the expected maximum trade count for the source tier: `10` for T1, T2, and T3. Users can type a custom value.

The rule table also has future defaults for T4+ 1-to-1 barters, but those flows stay disabled until T5-T7 catalog data is added.

## Development

Inside `app/`:

```bash
npm install
npm run build
npm test
```

The app targets Node 24 because it uses Node's built-in SQLite module instead of a native npm SQLite addon.

Regenerate the static catalog from a CSV with:

```bash
npm run catalog:generate -- "../path/to/Barter_Stock_Tracker.csv" > src/catalog-data.ts
```
