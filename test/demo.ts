// Starts Halftone against the stand-in API with throwaway data: node test/demo.ts (key: test-key)
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { demo, startMock } from "./mock-api.ts";

process.env.HALFTONE_API_URL = (await startMock(demo)).url;
process.env.HALFTONE_DATA = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-demo-"));
process.env.PORT ??= "4142";
await import("../server/index.ts");
