# Halftone

A desktop app for customizable AI agents, with themes that change everything about how it looks. It runs on your own computer and uses your own Claude API key.

- Make as many agents as you like, each with its own name, icon, instructions, Claude model and tools
- Start from a template: researcher, writing partner, tutor, coder, storyteller, planner or idea machine
- Attach pictures, PDFs and text files
- Web search, web page reading, running code, notes that last between chats, and files in one folder you choose
- Asks you before it changes any file
- A familiar chat layout: one list of chats, a home page with a message box in the middle, and light and dark that follow your computer
- Arrange the screen: drag the chat list, title bar, conversation, message box, token bar and artifacts anywhere, change their sizes, or start from a ready-made arrangement
- A calm view of the work: a short task list with a spinner on the current step, in place of everything the agent does. Settings, Effects can switch it to one line or every step
- Artifacts: ask for a game, web page, drawing or document, and it opens beside the chat while it's written. Every version is kept, and you can copy or download it
- Choose the model, how hard it thinks and a writing style for each chat
- Give an agent files it always has at hand, and tell every agent your name and what to know about you
- Chats name themselves, and search looks inside them
- 23 themes that change the layout, frames, message shapes, fonts, emblem, background and pointer effects, not only the colors: Space, Ocean, Comic book, Old computer, Spellbook, 8-bit quest and more, each in full color or black and white
- Change any part and save it as your own theme, or tell an agent "make this look like a haunted pirate ship"
- Give each agent its own theme
- Bring in your chats from Claude, Claude Code, ChatGPT or another copy of Halftone and pick up where you left off
- A token bar shows how full a chat is, what you've spent and how long the cache lasts, and cleans up long chats so they cost less
- Talk instead of typing: the microphone button writes down what you say. Pick your microphone, speaker and voice, hold to talk, or have messages sent and answers read aloud by themselves
- Use your MCP servers: bring in the ones you set up in Claude Code or Claude Desktop with one click
- Edit any message (an earlier one continues in a copy of the chat), try an answer again, hear it read aloud, save prompts you reuse (type `/`), and pin, rename and export chats
- Ctrl+K finds any chat, agent, theme or action
- Share agents as files, and add your own tools

## See it

The demo uses scripted replies and throwaway data, so the screenshots contain no real chats or API keys.

![Halftone's main chat screen with the Assistant agent](docs/images/main.png)

Here are a few of the themes included with Halftone.

| Space | Ocean | Comic book |
|---|---|---|
| ![Space theme](docs/images/images-space.png) | ![Ocean theme](docs/images/images-ocean.png) | ![Comic book theme](docs/images/images-comic.png) |

| Old computer | Spellbook | 8-bit quest |
|---|---|---|
| ![Old computer theme](docs/images/images-old-computer.png) | ![Spellbook theme](docs/images/images-spellbook.png) | ![8-bit quest theme](docs/images/images-quest.png) |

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

For Claude Code there's nothing to export. Open Import chats and choose Find Claude Code chats. Halftone reads the chats Claude Code saved on this computer and brings in what you and Claude said, without the tool work.

The file is read on your computer. Nothing is sent to Anthropic until you continue a chat, and then that whole chat is sent, so long chats cost more per message. Words come across, and so does the text of documents when Claude's export includes it. Pictures, other files, projects and memories don't, and neither do the steps an assistant took with its tools.

To back up your chats or move them to another computer, press Ctrl+K and choose Export all chats. That file includes your pictures and files, so keep it private.

## Make it yours

The first start of version 2 puts on the new Tide look. Your look from before is kept under Settings, Theme, Your themes, as "My look before 2.0", and one click puts it back.

Every part is its own choice, so you can mix them: the layout, the frames, the message box (a card, or one line), the buttons under messages (icons or words), the answer font and everything else in Settings. The Home layout works with every theme.

**Arrange the screen** is in the menu under your name, in Settings, Shape, and in Ctrl+K. Drag a piece to move it and drag its edges to change its size. Pieces snap to each other, and whatever you haven't moved makes room. With the keyboard, press Tab to reach a piece, then use the arrow keys, with Shift to change its size. Your arrangement stays when you change themes, and a theme you save remembers its own. Start over puts everything back. In a narrow window the pieces stack up as usual.

Halftone isn't made by Anthropic, and isn't the Claude app. It talks to Claude with your API key.

## Artifacts

An artifact is a page, drawing, document or piece of code that an agent makes beside the chat. Pages can run their own scripts, but they're shut off from the internet, your files, your key and the rest of the app, so things they'd load from a website don't work. Turn artifacts off for an agent under Customize, or with the + button.

## Use fewer tokens

The bar above the message box shows:

- **Quality:** Halftone's own estimate, from A to F. It drops as a chat fills up and old files and tool results pile up in it.
- **Context:** how close the chat is to the point where Claude summarizes it by itself. Choose it to see what fills the chat: messages, files, tool results, instructions, and each tool by name. You can also choose when Claude summarizes, from 50k to 400k tokens. The sizes of instructions and tools come from Anthropic's free token counter, and the split between messages, files and results is an estimate.
- **Cache:** how long Claude keeps the chat ready at a much lower price.
- **5 hours** and **week:** how much of your Claude plan's limits is used, if [Claude Code](https://code.claude.com) is installed and signed in. Halftone runs its `/usage` command every few minutes, which is free, and never touches your login. What you do in Halftone is billed to your API key and doesn't count toward those limits. Without Claude Code, or with this turned off, they show what you've spent in Halftone against budgets you choose. The 2× switch, on to start with, doubles both: $5 and $25 become $10 and $50. The budgets aren't Anthropic's limits.

**Clean up** types `/compact` for you, and you can type it yourself. Add a few words to say what matters, as in `/compact keep the recipe`. Claude sums up the older part of a chat. From then on only the summary and the newest messages are sent. You can still read everything, but Claude no longer sees details the summary left out. It costs about one message. The arrow at the end opens the settings. Dashboard shows this chat, your budgets, the last 7 days and your biggest chats.

## Talk instead of typing

Choose the microphone beside the message box and talk. Your words appear while you talk, and may change a little until you pause. Choose it again to stop, or just send.

The first time, Halftone downloads a speech model (67 MB, [Moonshine base](https://huggingface.co/onnx-community/moonshine-base-ONNX), MIT license) and checks that it's the right one. After that it works offline and your voice never leaves your computer. It understands English.

Settings, Voice has the rest: which microphone and speaker to use, a microphone test, click or hold to talk (Ctrl+M works too), how long a pause ends a phrase, sending by itself, the reading voice and its speed, and reading every answer aloud. Reading aloud through a speaker other than your default only works on Windows.

## Build in Unity

Agents can edit the map, write scripts and build the game in the Unity project you have open. Halftone uses [MCP for Unity](https://github.com/CoplayDev/unity-mcp), a free open source connector (MIT license), with its usage reporting turned off. It needs Unity 2021.3 or newer and [uv](https://docs.astral.sh/uv/).

Open your project from Unity Hub. Halftone notices it and offers to connect, above the message box and in Settings, Connections. Choose Connect, and it's ready in about a minute.

To connect, Halftone puts a small script in `Assets/HalftoneConnect`. Unity runs it, and it adds the connector to your project if it isn't there (this needs [Git](https://git-scm.com)), turns on its direct connection (Stdio), and deletes itself. Unity remembers this, so you only do it once for each project.

Agents can also search, read and edit the project's files, run their own C# in the editor, take pictures to check their work, and fix their own errors.

**Updating.** If your project uses Unity Version Control, ask an agent to "update my project". It brings in the other developers' newest work, keeps yours, and joins files you both changed. If some can't be joined, nothing is changed until you choose. It can also upload your work, and always asks before that.

**Asking first.** Halftone asks before each change unless you choose Never, or Allow all until it's done. Looking around never asks.

**Backups.** Before an agent's first change in each answer, Halftone copies what's new in Assets, Packages and ProjectSettings to its own data folder, and keeps the last 20 backups. The first one copies the whole project, so it needs that much disk space. To go back, open Settings, Connections, Backups. Keep your own backups of important work too.

## Connect your other apps

Open Settings, Connections. Halftone lists the MCP servers it finds in Claude Code and Claude Desktop on this computer, and adds them when you choose Add. It copies their settings, including any passwords in them, to its own data folder.

- By default it asks you before a tool runs, unless the server says that tool only looks at things. You can choose to be asked every time, or never.
- An MCP server is a program that runs on your computer with your access. Only add ones you trust.
- With more than 10 connected tools, Claude looks up the ones it needs, which uses fewer tokens.
- A server's own instructions are sent to Claude with each message, so it uses the tools well.
- Connectors that belong to your Claude account, and servers that need you to sign in through a browser, can't be used here.

## Your data

Your key, agents, notes, chats and connections are saved in a folder called `.halftone` in your home folder. The key and your connections' settings are stored there as plain text, so don't share that folder. Messages, and any files or pages the agent reads, are sent to Anthropic to get replies. Exported agents leave out your folder path, files, notes and chats. New chats are named by Claude Haiku, which costs a tiny fraction of a cent each. You can turn that off in Settings, You.

Web pages and files can contain text that tries to trick an AI. File changes always wait for your approval, so read each one before you allow it. Agents can read files in their folder without asking, so don't choose a folder with secrets in it.

## Add a tool

Copy [`tools/roll-dice.ts`](tools/roll-dice.ts), change it, and restart Halftone. In the desktop app, put your tool in the `tools` folder inside `.halftone` in your home folder. Then turn the tool on under Customize. A tool runs with full access to your computer, so only add ones you trust. Halftone asks before each use unless the tool sets `needsApproval: false`.

## Change the app

| Where | What |
|---|---|
| `shared/look.ts` | Themes and every look option. Add a theme by adding a line. |
| `web/looks.css` | Layouts, frames and message shapes |
| `web/home.css`, `web/side.tsx` | The Home layout, the message card and menus |
| `server/artifacts.ts`, `web/artifacts.tsx` | Artifacts |
| `shared/profile.ts` | Your name, what agents should know, and writing styles |
| `shared/tasks.ts`, `web/tasks.tsx` | The task list |
| `shared/hud.ts`, `web/arrange.tsx` | Moving the pieces of the screen |
| `web/emblems.ts`, `web/cursor.ts` | Agent emblems and pointer effects |
| `desktop/` | The desktop window and its build |
| `shared/chats.ts` | Reading chats from other apps |
| `server/voice.ts`, `web/voice.tsx` | Talking instead of typing |
| `shared/talk.ts`, `web/talk.tsx`, `server/speak.ts` | Voice settings and reading aloud |
| `server/mcp.ts`, `web/servers.tsx` | MCP servers |
| `server/unity.ts`, `server/unity-project.ts` | Unity: connecting, project files, backups and version control |
| `server/context.ts`, `web/context.tsx` | What fills a chat |
| `server/plan.ts` | Your Claude plan's limits |
| `server/saver.ts`, `web/saver.tsx` | The token bar, budgets and dashboard |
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
