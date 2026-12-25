# Deployment and GitHub

**Status: PENDING.** Nothing has been deployed or published. These steps need your own accounts.

## 1. GitHub

The rules ask for a fresh public repository created after 21 December 2026.

1. On GitHub, create a new **public** repository, for example `twiggy-genie`. Do not add a README.
2. In the project folder:

```powershell
git init -b main
git add .
git status        # .env must NOT be in this list
git commit -m "Twiggy Genie: commerce API, MCP server, Genie agent and web app"
git remote add origin https://github.com/YOUR_NAME/twiggy-genie.git
git push -u origin main
```

3. Open the repository in a private browser window to confirm it is public.

Keep the history honest: do not backdate commits or split this one to look like weeks of work. Commit your own later changes as you make them, such as live AI results or fixes.

## 2. Database: Neon

Create a project at neon.tech in a region near India and copy the connection string. It ends in `?sslmode=require`.

Avoid Render's free database: it expires 30 days after creation. One made before 1 January 2027 would stop before the 31 January deadline.

## 3. App: Render

1. In Render, choose **New, Blueprint** and select your repository. It reads `render.yaml`.
2. Enter `DATABASE_URL` (from Neon) and `AI_API_KEY`. `JWT_SECRET` is generated for you.
3. Deploy. On first start the server creates the tables and imports the dataset.

**Plan.** A free service sleeps after 15 minutes without traffic and takes about a minute to wake, which could fail an evaluator's first call. `render.yaml` therefore uses the paid Starter plan. Check the current price, and change `plan` to `free` if you accept the risk.

**Railway, Fly.io or your own server** also work with the `Dockerfile`. Set `DATABASE_URL`, `JWT_SECRET`, `AI_API_KEY` and `PUBLIC_URL=https://your-domain`. The Dockerfile has not been built yet, because the development environment had no Docker.

Vercel is not needed. The server delivers the website itself, so the site, `/api/eval/token` and `/mcp` share one address.

## 4. Verify

```powershell
npm run verify:live -- https://your-app.onrender.com
npm run eval -- --url https://your-app.onrender.com --mode live --label live-deployed
```

The first command must end with `16 of 16 checks passed`. The second runs the 40 intents against the deployed AI.

Then do these by hand:
- [ ] Sign up on a phone and complete an order.
- [ ] Try voice in Chrome.
- [ ] Add `https://your-domain/mcp` to Claude as a custom connector and order something.
- [ ] Copy the live results into README.md.

If you use your own domain, set `PUBLIC_URL` to it. Otherwise OAuth will point to the wrong address, and `verify:live` will tell you.

## 5. Until 31 January 2027

- Check `https://your-domain/api/health` every few days, or point a free uptime monitor at `/api/ping`, which does not wake the database.
- Watch your AI usage. If the quota runs out, Genie falls back to rules mode and says so. `/mcp` does not use AI and is unaffected.
- Do not change `JWT_SECRET`. That would cancel every token.
