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

## Set up (Windows)

You need [Node.js](https://nodejs.org) 20 or newer, and Claude Code already signed in.

1. Download or clone this project into a folder you will keep.
2. Close Pixel Agents and VS Code if they are open.
3. Double-click `Install.cmd`.
4. Double-click `Start Control Center.cmd`. The page opens at http://127.0.0.1:4777.

If the page says "Not connected", wait a few seconds and refresh. Closing the black window stops the page, and also stops agents you started inside the live office.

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
