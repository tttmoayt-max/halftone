// An example of a drop-in tool. Copy this file, change it, and restart Halftone.
import { randomInt } from "node:crypto";
import type { Tool } from "../server/tools.ts";

const tool: Tool = {
  name: "roll_dice",
  description: "Roll one or more dice and return each result.",
  input_schema: {
    type: "object",
    properties: {
      count: { type: "integer", minimum: 1, maximum: 100 },
      sides: { type: "integer", minimum: 2, maximum: 1000 },
    },
    required: ["count", "sides"],
    additionalProperties: false,
  },
  // Safe to run without asking. Leave this out and Halftone asks first.
  needsApproval: false,
  run: ({ count, sides }) => Array.from({ length: count }, () => randomInt(1, sides + 1)).join(", "),
};

export default tool;
