# Contributing to Halftone

Thanks for helping. Themes, agent templates, bug reports, docs and testing on Mac or Linux are all useful, and several of them need little or no code.

## Set up

You need [Node.js](https://nodejs.org) 22.18 or newer and Git.

1. Fork the repo on GitHub and clone your fork.
2. In that folder, run `npm install`.
3. Run `node test/demo.ts`, open http://localhost:4142 and use `test-key` as the key.

That's the demo. Replies are scripted, nothing is sent to Anthropic, and it uses throwaway data, so you don't need an API key.

| Command | What it does |
|---|---|
| `node test/demo.ts` | Runs the demo |
| `npm run dev` | Runs the real app at http://localhost:4141 and restarts when server files change |
| `npm run desktop` | Opens the desktop app |
| `npm test` | Runs the tests, without using a key |
| `npm run check` | Checks the types |

`npm run dev` and `npm run desktop` use your real Halftone data in `.halftone` in your home folder. Set `HALFTONE_DATA` to another folder to keep your own chats out of it.

## Easy first changes

**Add a theme.** Add a `theme(...)` entry to `THEMES` in `shared/look.ts`: an id, a name, background, text and accent colors, a moving background, and anything that differs from `PLAIN`. The allowed choices are in `SCENES` and `OPTIONS` in the same file. The tests require a contrast of at least 10 for text and 4.5 for the accent, both against the background.

**Add an agent template.** Add an entry to `TEMPLATES` in `web/templates.ts`. Give it a clear job, short instructions and two starter messages.

**Add an example tool.** Copy `tools/roll-dice.ts`. Only set `needsApproval: false` if the tool can't change anything or send anything out.

The README's "Change the app" table shows where everything else lives.

## Send a change

1. For anything big, open an issue first so we can agree on the approach before you spend time on it. Small fixes can go straight to a pull request.
2. Make a branch, and keep each pull request to one change.
3. Run `npm test` and `npm run check`.
4. Add a test when you fix a bug or change how something behaves.
5. In the pull request, say what changed, why, and which system you tried it on. Add a screenshot if it changes how something looks.

Using AI tools is fine. Read and test what you send, and be ready to explain it.

## Things to keep true

- The API key stays on the person's computer and is never sent to the page.
- Agents ask before they change a file.
- Text from web pages, files and MCP servers is untrusted.
- Motion respects the person's reduced motion setting.
- Words in the app are short and plain.
- New dependencies need a good reason.

## Report a bug

Open an issue with your system, your Halftone version, what you did, what you expected and what happened. Remove API keys and private chats from screenshots and logs.

**Found a security problem?** Don't open a public issue. Use **Report a vulnerability** under the repo's Security tab.

## License

Halftone uses the [MIT license](LICENSE). By contributing, you agree that your work is shared under it too.
