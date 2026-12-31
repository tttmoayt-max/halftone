# Halftone

A desktop app for customizable AI agents, with themes that change everything about how it looks. It runs on your own computer and uses your own Claude API key.

- Make as many agents as you like, each with its own name, icon, instructions, Claude model and tools
- Start from a template: researcher, writing partner, tutor, coder, storyteller, planner or idea machine
- Attach pictures, PDFs and text files
- Web search, web page reading, running code, notes that last between chats, and files in one folder you choose
- Asks you before it changes any file
- 19 themes that change the layout, frames, message shapes, fonts, emblem, background and pointer effects, not only the colors: Space, Ocean, Comic book, Old computer, Spellbook, 8-bit quest and more, each in full color or black and white
- Change any part and save it as your own theme, or tell an agent "make this look like a haunted pirate ship"
- Give each agent its own theme
- Bring in your chats from Claude, ChatGPT or another copy of Halftone and pick up where you left off
- Edit your last message, try an answer again, hear it read aloud, save prompts you reuse (type `/`), and pin, rename and export chats
- Ctrl+K finds any chat, agent, theme or action
- Share agents as files, and add your own tools

## Install

On Windows, download the `Halftone-Setup` file from the [latest release](https://github.com/tttmoayt-max/halftone/releases/latest) and run it. It isn't signed with a paid certificate, so Windows may show "Windows protected your PC" the first time. Choose More info, then Run anyway, if you trust where you got it.

Open Settings, API key, and paste your Claude API key. You can create one in the [Claude Console](https://platform.claude.com/settings/keys).

### Build it yourself, or run it in a browser

Install [Node.js](https://nodejs.org) 22.18 or newer, open a terminal in this folder and run `npm install`. Then:

| Command | What it does |
|---|---|
| `npm run desktop` | Opens the desktop app |
| `npm run dist` | Makes an installer in `release/` for the kind of computer you're on. On Windows, keep this folder's path short, or the installer tool fails. |
| `npm start` | Runs it in your browser at http://localhost:4141 instead |

Only the Windows app has been tested. The settings for Mac and Linux are there but untried. Don't run the desktop and browser versions at the same time, because they share the same saved data.

Anthropic bills what your agents use to your key. The Claude Console is where you add credit and set spending limits.

## Bring in your chats

1. Get your export. In Claude, open Settings, Privacy, Export data (on the web or in the desktop app). In ChatGPT, open Settings, Data controls, Export data. Each sends you a link to a zip file that works for 24 hours.
2. In Halftone, choose Import chats and pick the zip. There's no need to unpack it.
3. Choose which chats to bring in and which agent should continue them.

The file is read on your computer. Nothing is sent to Anthropic until you continue a chat, and then that whole chat is sent, so long chats cost more per message. Words come across, and so does the text of documents when Claude's export includes it. Pictures, other files, projects and memories don't, and neither do the steps an assistant took with its tools.

To back up your chats or move them to another computer, press Ctrl+K and choose Export all chats. That file includes your pictures and files, so keep it private.

## Your data

Your key, agents, notes and chats are saved in a folder called `.halftone` in your home folder. The key is stored there as plain text, so don't share that folder. Messages, and any files or pages the agent reads, are sent to Anthropic to get replies. Exported agents leave out your folder path, notes and chats.

Web pages and files can contain text that tries to trick an AI. File changes always wait for your approval, so read each one before you allow it. Agents can read files in their folder without asking, so don't choose a folder with secrets in it.

## Add a tool

Copy [`tools/roll-dice.ts`](tools/roll-dice.ts), change it, and restart Halftone. In the desktop app, put your tool in the `tools` folder inside `.halftone` in your home folder. Then turn the tool on under Customize. A tool runs with full access to your computer, so only add ones you trust. Halftone asks before each use unless the tool sets `needsApproval: false`.

## Change the app

| Where | What |
|---|---|
| `shared/look.ts` | Themes and every look option. Add a theme by adding a line. |
| `web/looks.css` | Layouts, frames and message shapes |
| `web/emblems.ts`, `web/cursor.ts` | Agent emblems and pointer effects |
| `desktop/` | The desktop window and its build |
| `shared/chats.ts` | Reading chats from other apps |
| `web/scenes.ts` | The moving backgrounds |
| `web/templates.ts` | Starting points for new agents |
| `web/style.css` | Layout and animations |
| `web/` | The interface (Preact) |
| `server/agent.ts` | The conversation with Claude |
| `server/tools.ts` | Built-in tools |
| `server/store.ts` | Saved data and the list of models |

You can also add your own CSS under Settings, Advanced. If it breaks the page, press Ctrl+Shift+U in the desktop app, or open http://localhost:4141/?plain in the browser, to turn it off.

`npm run dev` restarts when server files change. `npm test` runs the tests without using your key, and `npm run check` checks the types.

To try the app without a real key, run `node test/demo.ts`, open http://localhost:4142 and use `test-key` as the key. Replies are scripted, and nothing is sent to Anthropic.

Settings you can pass when starting: `PORT` (default 4141) and `HALFTONE_DATA` (where data is saved).

## License

[MIT](LICENSE)
