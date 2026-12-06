# Louder growth dashboard: notes for Claude

This repo is a static client dashboard (GitHub Pages, served from `main` root) for Louder (louderla.com).

- All content lives in `data/project.json`. Updating the dashboard = editing that file. No build step.
- Task statuses: todo, doing, input (need something from the client, fill `ask`), review (client approves, fill `ask` + `link`), done.
- When changing a task's status, set `updated` to today. Client responses older than `updated` stop overriding the status.
- `due` may be null. Add new weekly updates to `updates`; the page sorts them newest first.
- KPIs: only real numbers, with source and date in `plain`. `change` is an absolute change since the last check (null = baseline).
- Write `what` / `why` / `ask` in plain English for a non-technical business owner.
- The repo is PUBLIC: never commit passwords, logins, internal notes, client sensitivities or private financials.
- Weekly data comes from the owner's claude.ai project for this client (they paste a JSON update). Merge it, don't overwrite unrelated tasks.
- Test locally with `python3 -m http.server`, and check `python3 -m json.tool data/project.json` before pushing.
