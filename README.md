# Crypto Analysis By Nycole

Live website with seven tools: Trending Pools, New Pools, Token Price, Token Info, Wallet Scanner, Price Alerts and Help. Data comes from the CoinGecko API through a small server that keeps your key private.

## Run it

1. Install Node.js (LTS version) from https://nodejs.org
2. Open a terminal in this folder.
3. Run: `npm install`
4. Run: `npm start`
5. Open http://localhost:3000

Windows shortcut: double-click `start.bat` instead of steps 2 to 4.

## Your key

The key is already in the file `.env` (it may be hidden in your file explorer). Keep this file private. Never share it, upload it to GitHub or put it in website code.
If CoinGecko rejects the key, open `.env` and change COINGECKO_BASE to `https://api.coingecko.com/api/v3`.

## Files

- `server.js`: the API server. It also serves the website.
- `public/index.html`: the website.
- `.env`: your settings and key.
- `.env.example`: a safe template without the key.

## Put it online

Upload this folder (without `node_modules`) to a Node host such as Render or Railway. Add COINGECKO_API_KEY as a setting there and set the start command to `npm start`.

## Notes

- Alerts are kept in memory and reset when the server restarts.
- Set your Telegram bot link at the top of the script in `public/index.html` (BOT_URL).
- Data is cached for about 30 seconds to protect your request limit.
