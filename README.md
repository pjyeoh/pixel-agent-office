# Pixel Agent Office

See and manage your Claude Code agents as people in a pixel office. It runs on your own PC and shows only your own agents.

## What you get

- **Live office:** the real Pixel Agents office in your browser, without opening VS Code
- **Needs you:** agents waiting for an answer or finished with their work
- **Tasks:** a board where each card can start an agent
- **Usage:** estimated cost per day, project and model, with an optional daily budget
- **Daily summary and History**
- **Review changes:** what each agent added or removed
- **Skills:** see, write, upload and collect skills

## How to start (Windows)

### Before you begin

- Install [Node.js](https://nodejs.org) 20 or newer (choose the LTS version).
- Install Claude Code, sign in with your own account, and use it at least once in your project folder. The office lists only projects where you have already used Claude Code.

### Install (once)

1. On this project's page, choose the branch you want: `master` for the original office, or `peijing/luxury-office` for the large one.
2. Open the **Code** menu and download the ZIP, then extract it into a folder you will keep, such as `Documents`. You can also clone it with Git.
3. Close VS Code if it is open.
4. Double-click `Install.cmd` and wait for **Done**. It downloads about 42 MB.

### Open it (every time)

Double-click `Start Control Center.cmd`. Your browser opens http://127.0.0.1:4777. If it says the page cannot be reached, wait a few seconds and refresh.

Keep the black window open while you work. Closing it stops the page, and also stops agents you started inside the live office.

### Start your first agent

1. Click **New task**, write what you want done, choose a project and click **Save task**.
2. Open **Tasks** and start the agent from your card. Claude Code opens in a new window.
3. Watch it in **Overview**. If it needs an answer, it appears under **Needs you**.
4. When it finishes, the card moves to **Review**. Check the changes, then mark it done.

Agents use your own Claude plan or account, so normal usage limits and costs apply.

### If something goes wrong

| Problem | What to do |
|---|---|
| "node is not recognized" | Install Node.js, then restart your PC. |
| Windows warns about the `.cmd` file | Files from the internet trigger this. Ask your IT team if you are not sure. |
| The download fails in `Install.cmd` | Check your internet or company proxy, then run it again. |
| The page opens but shows no agents | Start Claude Code in any project, then wait a few seconds. |
| "Already running" | It is open already. Go to http://127.0.0.1:4777. |
| You want your old office layout back | In `.pixel-agents` in your user folder, rename `layout.json.backup-...` to `layout.json`. |

## Offices

| Branch | Office |
|---|---|
| `master` | The original Pixel Agents office. If you already have your own layout, it is kept. |
| `peijing/luxury-office` | A large office with a pool, cinema, gym, courts and more. Installing it replaces your layout, and saves the old one beside it. |

## Privacy

- The page and the office accept connections from your own PC only.
- Your history, tasks and settings stay on your PC. `.gitignore` keeps them out of this project.
- Do not share `~/.pixel-agents/standalone-token`. It gives full control of your office.

## Credits

The live office is [Pixel Agents](https://www.npmjs.com/package/pixel-agents) by Pablo De Lucca (MIT licence, see `THIRD-PARTY-LICENSE.txt`). `Install.cmd` downloads version 1.7.0.
