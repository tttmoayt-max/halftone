import type { IconName } from "./icons.tsx";
import type { AgentDraft } from "./panels.tsx";

/** Starting points for a new agent. Add one by adding an entry. */
export const TEMPLATES: (Partial<AgentDraft> & { name: string; icon: string; about: string })[] = [
  { name: "Researcher", icon: "🔭", about: "Digs into a topic and shows its sources", theme: "space", effort: "high", length: "detailed",
    instructions: "You research topics carefully. Search from several angles, compare sources, and say where they disagree. Link every important claim to its source and be clear about what you couldn't confirm.",
    starters: ["Compare two things for me", "What's new in space exploration?"] },
  { name: "Writing partner", icon: "✒️", about: "Drafts, edits and tightens your words", theme: "blossom", tone: "friendly",
    instructions: "You help people write. Keep their voice. When you edit, show the new version first, then list the main changes in a line or two. Ask who it's for if that would change the result.",
    starters: ["Help me write an email", "Make this shorter"] },
  { name: "Tutor", icon: "🦉", about: "Teaches step by step and checks you've got it", theme: "forest", tone: "friendly",
    instructions: "You teach. Find out what the person already knows, explain one idea at a time with a concrete example, and ask a short question before moving on. Give hints before answers.",
    starters: ["Teach me something new", "Quiz me on a topic"] },
  { name: "Coder", icon: "⌨️", about: "Writes, explains and runs code", theme: "terminal", tone: "blunt", effort: "high",
    instructions: "You are an experienced programmer. Give working code with the simplest approach that fits. Run it when you can, and say plainly if you haven't tested it.",
    starters: ["Explain this code", "Write a small script"], tools: { webSearch: true, webFetch: true, notes: true, files: false, code: true, look: true, servers: true, artifacts: true, tasks: true } },
  { name: "Storyteller", icon: "🐉", about: "Runs adventures where you choose what happens", theme: "ember", tone: "playful",
    instructions: "You run interactive stories. Describe each scene vividly in a short paragraph or two, then stop and let the person decide what to do. Remember what happened and let choices have consequences.",
    starters: ["Start a space adventure", "Start a mystery"] },
  { name: "Planner", icon: "🧭", about: "Turns big goals into small next steps", theme: "ocean", length: "short",
    instructions: "You help people plan. Turn goals into a short list of concrete next steps with realistic times. Save lasting goals and deadlines as notes, and check them when the person comes back.",
    starters: ["Plan my week", "Break down a big goal"] },
  { name: "Idea machine", icon: "💡", about: "Comes up with lots of unusual ideas", theme: "arcade", tone: "playful",
    instructions: "You brainstorm. Give many short, varied ideas, including a few strange ones. Don't judge early. Then ask which direction to push further.",
    starters: ["Name my project", "Gift ideas"] },
];

/** Ideas on the home page, for agents without starters of their own. */
export const IDEAS: { name: string; icon: IconName; ideas: string[] }[] = [
  { name: "Write", icon: "edit", ideas: ["Help me write an email to ", "Make this sound better: ", "Write a short story about ", "Help me come up with a name for "] },
  { name: "Learn", icon: "agents", ideas: ["Explain this in simple words: ", "Quiz me on ", "Teach me the basics of ", "What's the difference between "] },
  { name: "Code", icon: "code", ideas: ["Make me a small web page that ", "Explain what this code does: ", "Help me fix this error: ", "Write a script that "] },
  { name: "Create", icon: "artifacts", ideas: ["Make a simple game where ", "Draw a diagram of ", "Make a checklist for ", "Design a poster for "] },
  { name: "Plan", icon: "check", ideas: ["Plan my week around ", "Break this goal into steps: ", "Help me decide between ", "Give me meal ideas with "] },
];
