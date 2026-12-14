# Louder: Growth Dashboard

A live project dashboard for **louderla.com** covering SEO, AI Search, Design & CRO, Content and Tracking.
The client opens one link to see progress, approve work, send files and leave comments. No GitHub account and no email threads needed.

## What the client sees

- **Hero:** overall progress ring, current phase, and how many things are waiting on them.
- **Your to-do:** approvals and requests with one-click **Approve**, **Request changes** and **Send it** buttons.
- **Area tabs:** SEO, AI Search, Design & CRO, Content, Tracking & Tech, each as a Board or List.
- **Task details:** a plain-English "What this is" and "Why it matters", the deliverable link, and a comment thread.
- **Results:** KPI cards with trend lines, plus a jargon buster.
- **Updates:** a weekly progress feed and the client's own messages.
- **Message us:** questions, ideas, change requests or files, from anywhere on the page.
- Dotted words show plain-English tooltips. The page works on mobile, and approvals trigger confetti 🎉

## Files

| File | What it's for |
|---|---|
| `data/project.json` | **All the content**: tasks, statuses, updates, KPIs, phases, glossary. Edit this to update the dashboard. |
| `config.js` | The responses link (switches on two-way client responses). |
| `index.html`, `assets/` | The dashboard itself (no build step). |
| `backend/apps-script.gs` | Free Google Sheet backend that stores client responses and files. |

## 1. Publish it (one time)

1. In the repo on GitHub, go to **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **Deploy from a branch**.
3. Set **Branch** to `main` and the folder to `/ (root)`, then click **Save**.
4. After about a minute, the link appears at the top of that page: `https://tapam7.github.io/Louderla.com/`. Share it with the client.

Every push to `main` republishes the site automatically.

> The page tells search engines not to index it (`noindex`). On a public repo, though, anyone with the link, or anyone browsing the repo, can read `data/project.json`. For confidentiality, make the repo private (Pages on private repos needs GitHub Pro).

## 2. Turn on client responses (one time, about 5 minutes)

Until this step is done, the dashboard runs in **preview mode**: clicks only save in the browser they were made in.

1. Open the Google Sheet "Louder Dashboard – Client Responses" in your Drive (already created for this), or create a new one.
2. Open **Extensions → Apps Script**, delete the sample code, and paste in everything from `backend/apps-script.gs`.
3. Optional: put your email in `NOTIFY_EMAIL` to get a short email each time the client responds.
4. Click **Deploy → New deployment**, set the type to **Web app**, set *Execute as* to **Me**, and set *Who has access* to **Anyone**. Then click **Deploy** and allow the permissions.
5. Copy the **Web app URL** and paste it into `config.js`:
   ```js
   responsesEndpoint: "https://script.google.com/macros/s/XXXX/exec",
   ```
6. Commit and push. Approvals, comments and files now go into the Sheet, and uploaded files land in a Drive folder called **Louder Dashboard Uploads**.
   Anything the client saved in preview mode before this is sent automatically the next time they open the page.

The dashboard checks for new responses every 60 seconds while it's open.

## 3. Updating the dashboard (weekly routine)

Edit `data/project.json` on GitHub (pencil icon) or ask Claude to do it, then commit. The site republishes in about a minute.

**Task statuses**

| `status` | Shows as | Use when |
|---|---|---|
| `todo` | Up next | Planned, not started |
| `doing` | In progress | You're working on it |
| `input` | Need from you | You need something from the client (fill in `ask`) |
| `review` | Needs your OK | The client must approve (fill in `ask`, add a `link`) |
| `done` | Done | Finished |

**When the client responds:** an approval automatically moves a `review` task to Done, a change request moves it back to In progress, and a sent item moves an `input` task to In progress. When you change a task's status yourself, update its `updated` date to today. Client actions older than that date no longer override what you set.

**Add a weekly update:** add a new entry at the **top** of `updates` with `date`, `title`, `body` and `tags` (section ids).

**Results:** update `kpis` monthly. Remove `"sample": true` once a number is real.

**Task fields:** `id`, `section` (`seo` · `ai` · `cro` · `content` · `tech`), `title`, `status`, `priority` (`high` · `medium` · `low`), `due`, `updated`, `what`, `why`, optional `ask`, optional `link: { "label", "url" }`, and optional `comments: [{ "by": "agency", "date", "text" }]`.

## Design reviews (la-review/)

`la-review/` shows the 15 new Los Angeles page designs one by one, on desktop and mobile, exactly as in the design file.
The client can pin a comment on any spot, attach a screenshot, reply to comments (on the review page or in the dashboard), edit or delete their own comments, answer the Review notes questions, request changes, and approve each page.
Everyone picks who they are (Lorie or Tapam) in the top bar. Comments and approvals are saved as responses (taskId `LA-01` … `LA-15`, Review notes answers as `NOTES-LA`; edits and deletions are messages with `meta.op`) and show up on the dashboard in the
"15 new Los Angeles pages" card and in "Needs you" (task CRO-9 completes itself when all 15 pages are approved).

- To rebuild the pages from a new version of the design file: `python3 tools/import_la_design.py path/to/design.html`
- If you set up the Apps Script backend before this was added, paste the new `backend/apps-script.gs` and redeploy
  (Deploy → Manage deployments → edit → New version), so comment positions and "done" marks are stored.

## Preview locally

```bash
python3 -m http.server 8000
```
Then open http://localhost:8000.
