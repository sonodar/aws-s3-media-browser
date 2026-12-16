import { describe, expect, it } from "vitest";
import {
  type Binaries,
  type Command,
  extractFrame,
  type FrameTools,
  parseStartOffset,
} from "./frame";

const INPUT = "/tmp/video";
const OUTPUT = "/tmp/frame.png";
const SAMPLE = `${OUTPUT}.sample.png`;
const BINARIES: Binaries = { ffmpeg: "ffmpeg", ffprobe: "ffprobe" };

/**
 * Stand-in for FFmpeg. Records every command so the order of the steps is
 * visible, and answers the black check and the written size from the options.
 */
function tools({
  startTime = "0.000000",
  black = false,
  sizes = [1024],
  content = [true],
}: {
  startTime?: string;
  black?: boolean;
  sizes?: number[];
  content?: boolean[];
} = {}) {
  const commands: Command[] = [];
  const written = [...sizes];
  const scores = [...content];
  const removed: string[] = [];
  const replaced: [string, string][] = [];
  const injected: FrameTools = {
    binaries: BINARIES,
    run: async (command) => {
      commands.push(command);
      if (command.command === BINARIES.ffprobe) {
        return { stdout: startTime, stderr: "" };
      }
      if (command.args.includes("null")) {
        return { stdout: "", stderr: black ? "[Parsed_blackframe_0] frame:0 pblack:100 " : "" };
      }
      return { stdout: "", stderr: "" };
    },
    sizeOf: async () => written.shift() ?? 0,
    hasContent: async () => scores.shift() ?? false,
    remove: async (path) => {
      removed.push(path);
    },
    replace: async (sample, output) => {
      replaced.push([sample, output]);
    },
  };
  return { tools: injected, commands, removed, replaced };
}

/** Commands that write the first frame or a candidate. */
function extractions(commands: Command[]) {
  return commands.filter(
    ({ command, args }) =>
      command === BINARIES.ffmpeg && (args.includes(OUTPUT) || args.includes(SAMPLE)),
  );
}

function filtersOf(command: Command): string | undefined {
  const at = command.args.indexOf("-vf");
  return at === -1 ? undefined : command.args[at + 1];
}

function offsetOf(command: Command): string {
  return command.args[command.args.indexOf("-ss") + 1];
}

describe("frame selection", () => {
  describe("parseStartOffset", () => {
    it("should take the number out of an output with trailing characters", () => {
      expect(parseStartOffset("1.041667,\n")).toBe("1.041667");
    });

    it("should fall back to the start when the output cannot be read", () => {
      expect(parseStartOffset("N/A")).toBe("0");
      expect(parseStartOffset("")).toBe("0");
    });

    it("should fall back to the start for a negative start time", () => {
      // MOV files with an edit list report this, and FFmpeg refuses it as -ss
      expect(parseStartOffset("-0.033333")).toBe("0");
    });
  });

  describe("extractFrame", () => {
    it("should use the frame at the offset when it is not black", async () => {
      const { tools: injected, commands } = tools({ startTime: "1.5" });

      expect(await extractFrame(injected, { input: INPUT, output: OUTPUT })).toBe("first-frame");

      const written = extractions(commands);
      expect(written).toHaveLength(1);
      expect(offsetOf(written[0])).toBe("1.5");
      expect(filtersOf(written[0])).toBeUndefined();
    });

    it("checks for a black frame after the offset and retains the scene search", async () => {
      const {
        tools: injected,
        commands,
        replaced,
      } = tools({
        startTime: "0.5",
        black: true,
        content: [false, true],
        sizes: [1024, 2048],
      });

      expect(await extractFrame(injected, { input: INPUT, output: OUTPUT })).toBe("scene-change");

      const check = commands.find(({ args }) => args.includes("blackframe=amount=98:threshold=32"));
      expect(check && offsetOf(check)).toBe("0.5");
      const written = extractions(commands);
      expect(written.map(filtersOf)).toEqual([undefined, "select='gt(scene,0.1)'"]);
      expect(replaced).toEqual([[SAMPLE, OUTPUT]]);
    });

    it("samples after a scene change that still has no content", async () => {
      const {
        tools: injected,
        commands,
        removed,
        replaced,
      } = tools({
        black: true,
        startTime: "0.5",
        content: [false, false, false, true],
        sizes: [1024, 2048, 1024, 1024],
      });

      expect(await extractFrame(injected, { input: INPUT, output: OUTPUT })).toBe("sample");
      expect(extractions(commands).map(offsetOf)).toEqual(["0.5", "0.5", "1.000000", "1.500000"]);
      expect(removed).toEqual([SAMPLE, SAMPLE, SAMPLE]);
      expect(replaced).toEqual([[SAMPLE, OUTPUT]]);
    });

    it("keeps the first frame if there is no scene change or sample before EOF", async () => {
      const {
        tools: injected,
        commands,
        replaced,
      } = tools({
        black: true,
        content: [false],
        sizes: [1024, 0, 0],
      });

      expect(await extractFrame(injected, { input: INPUT, output: OUTPUT })).toBe(
        "uniform-fallback",
      );
      expect(extractions(commands).map(offsetOf)).toEqual(["0", "0", "0.500000"]);
      expect(replaced).toEqual([]);
    });

    it("limits additional samples to the first eight seconds", async () => {
      const { tools: injected, commands } = tools({
        content: [false],
        sizes: Array(18).fill(1024),
      });

      expect(await extractFrame(injected, { input: INPUT, output: OUTPUT })).toBe(
        "uniform-fallback",
      );
      const written = extractions(commands);
      expect(written).toHaveLength(17);
      expect(offsetOf(written[16])).toBe("8.000000");
    });

    it("should fail when nothing was written", async () => {
      const { tools: injected } = tools({ sizes: [0] });

      await expect(extractFrame(injected, { input: INPUT, output: OUTPUT })).rejects.toThrow(
        /no frame was written/,
      );
    });

    it("should restrict every command to the downloaded file", async () => {
      // Containers may reference other locations, and uploads reach this
      // function before anything has inspected them
      const { tools: injected, commands } = tools({
        black: true,
        sizes: [1024, 0, 0],
        content: [false],
      });

      await extractFrame(injected, { input: INPUT, output: OUTPUT });

      expect(commands).not.toHaveLength(0);
      for (const { args } of commands) {
        expect(args[args.indexOf("-protocol_whitelist") + 1]).toBe("file");
      }
    });
  });
});
