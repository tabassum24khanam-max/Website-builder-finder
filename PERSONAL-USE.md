> **Newer and better:** connect Claude to the live app instead (Owner page →
> "Claude connection"). The setup below is the older local version with its own
> separate database, so it does not show your live leads.

# Using LeadHunter for yourself, with Claude Code as the brain (free)

No AI bill. You talk to Claude Code, and Claude Code drives the app: it runs
the searches, then does the thinking (checking phones, finding Instagram,
scoring, writing your outreach message) and saves it into the app.

## One-time setup (about 15 minutes)

1. **Install Node.js** — go to nodejs.org, download the **LTS** version, install
   it (just click Next). Restart your computer afterwards.
2. **Get the app onto your computer** — on GitHub, open this repo, switch to the
   branch `claude/inspiring-shannon-crcCD`, click **Code → Download ZIP**, and
   unzip it somewhere easy, like your Documents folder.
3. **(Recommended, free) Get a Serper key** — sign up at serper.dev (no card).
   It gives 2,500 free searches and makes results much better.
4. **Open the folder in the Claude Code app** — choose the unzipped folder as
   the project folder.
5. **Let Claude set it up.** Paste this message into Claude Code:

   > Set this project up for personal use: run `npm install`, then create a
   > `.env` file from `.env.example` with OWNER_EMAIL=<your email>,
   > OWNER_PASSWORD=<a password, 10+ characters> and SERPER_API_KEY=<your key>.
   > Leave the AI keys empty.

6. **Restart Claude Code** (close it and open it again on the same folder).
   It will ask whether to allow the **leadhunter** connector from `.mcp.json`.
   Click **Allow / Approve**.

## Every time you use it

Just ask Claude Code in plain words, for example:

> Find 10 nail salons in Astoria, NY with no website. Research each one,
> score them, write me an outreach message for each, and tell me the best 5.

Then open **http://localhost:3000** in your browser and log in with your
OWNER_EMAIL and OWNER_PASSWORD to see the leads, the map, and export to
Excel/PDF. (The website runs while Claude Code is open.)

Other things you can ask:
- "Show me my leads with a score of 7 or more."
- "Mark Joe's Plumbing as contacted."
- "Find 10 more plumbers in Astoria, but skip the ones I already have."

## Good to know
- Without a Serper key it still works, on free map data, but finds fewer
  businesses.
- This is for **you only**. Before selling the app to others, add a real AI API
  key (DEEPSEEK_API_KEY or OPENAI_API_KEY in `.env`) — then the app does the
  thinking on its own for customers, and Claude Code isn't needed.
- Each search uses some of your Claude usage allowance, because Claude is doing
  the research.
