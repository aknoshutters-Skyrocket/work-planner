# Work Planner

A personal planner for a busy founder: every day gets its own page, with must-do tasks, a time-blocked plan, daily habits, money due and incoming, and a 10 PM review that sets up tomorrow.

It's built to work alongside an AI assistant (Claude). All data lives in a private Google Sheet, so the assistant can read and update the plan from chat, and the app shows the change on the next refresh.

![Day view](docs/day-view.png)

## Features

- **Day page**: must-do list, day plan by time block (with a live "now" marker), habits, money for the day, notes, and quick capture.
- **Quick capture**: `! Call client #Cash @B +₹5000` creates an urgent task in the Cash pillar, puts it in Block B, and logs ₹5,000 incoming.
- **Month view**: colour-coded days (urgent, work, recurring, money) with task previews.
- **Money board**: what's still to pay, what's still to come in, and whether incoming money covers it.
- **Pillars**: progress, next step and upcoming tasks for each big goal, plus a backlog.
- **10 PM review**: carry over unfinished work, tick habits, add new items, preview tomorrow, and copy a summary for the AI assistant.
- **Installable PWA**: works on desktop and phone from the same code.

## How it works

```
 You (app)  ──read/write──►  Google Sheet (private, in your Drive)  ◄──read/write──  Claude (chat)
```

| Layer | What it is |
|---|---|
| `index.html`, `styles.css` | The screens and the look (light, colourful, 8px grid) |
| `app.js` | Signs in with Google, reads each Sheet tab into objects, draws the views, writes changes back row by row |
| `sw.js`, `manifest.webmanifest` | Make it installable and quick to open |
| `sample-data.js` | Made-up demo data, shown until a Sheet is connected |
| Google Sheet | Tabs: `Tasks`, `Money`, `Habits`, `HabitLog`, `Pillars`, `Blocks`, `Notes` |

No server and no database to pay for. The app is static files on GitHub Pages, and the Sheet is the database.

## Sheet format

| Tab | Columns |
|---|---|
| Tasks | id, date (YYYY-MM-DD, empty = backlog), title, priority (urgent/normal/low), pillar, block, status (todo/doing/done/cancelled), notes |
| Money | id, date, type (out/in), party, amount, status (pending/paid/received/verify), notes |
| Habits | id, name, minutes, every_days, start_date, block, active |
| HabitLog | date, habit_id, done |
| Pillars | id, name, color, goal, progress (0-100), next_step |
| Blocks | code, start, end, label |
| Notes | date, text |

## Set it up in 15 minutes

**What you need:** a Google account and a GitHub account. That's all, and it's free.

1. **Copy the code.** Click **Fork** on this page. You get your own copy of the app.
2. **Publish it.** In your copy, go to **Settings → Pages** and choose **Deploy from branch: main / root**. In a minute your app is live at `https://YOUR-NAME.github.io/work-planner/`.
3. **Make your Sheet.** Create a Google Sheet with the tabs listed under **Sheet format** (Tasks, Money, Habits, HabitLog, Pillars, Blocks, Notes) and the column headers in row 1.
4. **Give the app a key (Google Cloud).**
   - Create a project and enable the **Google Sheets API**.
   - Under **Google Auth Platform**, set up the consent screen (External, testing mode) and add yourself as a test user.
   - Create a **Web application** client. Under **Authorised JavaScript origins**, add `https://YOUR-NAME.github.io` and copy the **Client ID**.
5. **Connect.** Open your app and go to **Settings**. Paste the Client ID and your Sheet link, then sign in. When Google says it hasn't verified the app, click **Continue**: it's your own app.

**After setup, daily use is simple:**

- Open the app and tap a date to see that day's must-dos, time blocks, habits and money.
- Type `! Call client #Cash @B` to add an urgent task in a second.
- At night, use **10 PM review** to close the day and plan tomorrow.
- Or just tell your AI assistant *"move X to Friday"*. It edits the Sheet, and the app shows the change on refresh.
- Install it on your phone with **Add to Home screen**.

## Run it yourself

1. Make a copy of a Sheet with the tabs above.
2. In Google Cloud Console, create an OAuth Client ID (Web application) and add your site URL as an authorised JavaScript origin.
3. Open the app, go to **Settings**, then paste the Client ID and your Sheet link.

Your Sheet link and sign-in stay in your own browser. Nothing personal is stored in this repository.

## Roadmap

- Board view (To do, Doing, Done) for content pipelines
- Project templates (e.g. "client video" creates stabilise, edit, deliver, collect payment)
- Client pages linking tasks and money
- Phone notifications for must-do items

## Built with

Plain HTML, CSS and JavaScript · Google Identity Services · Google Sheets API · GitHub Pages. Planned and built with Claude.

## License

MIT
