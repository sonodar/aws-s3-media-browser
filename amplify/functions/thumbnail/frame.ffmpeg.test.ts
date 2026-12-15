// @vitest-environment node
import { execFile, spawnSync } from "node:child_process";
import { mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Command, extractFrame, sceneChangeCommand } from "./frame";
import { hasFrameContent } from "./frameContent";

const WIDTH = 160;
const HEIGHT = 96;
const FPS = 10;
const exec = promisify(execFile);
const DURATION = 9;
const BINARIES = { ffmpeg: "ffmpeg", ffprobe: "ffprobe" };
const haveFFmpeg = Object.values(BINARIES).every(
  (binary) => spawnSync(binary, ["-version"]).status === 0,
);

async function createVideo(
  output: string,
  colorAt: (time: number, x: number, y: number) => number,
) {
  const frames = Buffer.alloc(DURATION * FPS * WIDTH * HEIGHT * 3);
  let byte = 0;
  for (let frame = 0; frame < DURATION * FPS; frame++) {
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const shade = colorAt(frame / FPS, x, y);
        frames[byte++] = shade;
        frames[byte++] = shade;
        frames[byte++] = shade;
      }
    }
  }

  const raw = `${output}.rgb`;
  await writeFile(raw, frames);
  try {
    await exec(
      BINARIES.ffmpeg,
      [
        "-nostdin",
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-video_size",
        `${WIDTH}x${HEIGHT}`,
        "-framerate",
        String(FPS),
        "-i",
        raw,
        "-c:v",
        "mpeg4",
        "-q:v",
        "2",
        "-pix_fmt",
        "yuv420p",
        output,
      ],
      { timeout: 5000 },
    );
  } finally {
    await rm(raw, { force: true });
  }
}

function subject(x: number, y: number): boolean {
  return x >= 40 && x < 116 && y >= 20 && y < 76;
}

async function run(command: Command) {
  return exec(command.command, command.args, { timeout: 5000 });
}

describe.skipIf(!haveFFmpeg)("thumbnail frame selection with synthetic videos", () => {
  let directory: string;
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "video-frame-test-"));
  });
  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it.each([
    {
      name: "gradual-gray",
      colorAt: (t: number, x: number, y: number) =>
        y >= 28 && y < 68 && x >= 50 && x < 50 + 24 * (t - 3)
          ? 128 + Math.round(Math.min((t - 3) * 30, 70))
          : 128,
      source: "sample",
      at: "4.000000",
    },
    {
      name: "hard-cut-gray",
      colorAt: (t: number, x: number, y: number) => (t >= 5.7 && subject(x, y) ? 225 : 128),
      source: "sample",
      at: "6.000000",
    },
    {
      name: "white",
      colorAt: (t: number, x: number, y: number) => (t >= 7.2 && subject(x, y) ? 64 : 255),
      source: "sample",
      at: "7.500000",
    },
    {
      name: "black",
      colorAt: (t: number, x: number, y: number) => (t < 1.2 ? 0 : subject(x, y) ? 225 : 110),
      source: "scene-change",
      at: "0",
    },
    {
      name: "first-frame",
      colorAt: (_t: number, x: number, y: number) => (subject(x, y) ? 205 : 110),
      source: "first-frame",
      at: "0",
    },
    {
      name: "uniform",
      colorAt: () => 128,
      source: "uniform-fallback",
      at: "8.000000",
    },
    {
      name: "near-uniform",
      colorAt: (_t: number, x: number, y: number) =>
        128 + Math.floor(x / 20) - 4 + ((x * 7 + y * 17) % 5) - 2,
      source: "uniform-fallback",
      at: "8.000000",
    },
    {
      name: "dark-with-content",
      colorAt: (_t: number, x: number, y: number) => (subject(x, y) ? 17 : 2),
      source: "first-frame",
      at: "0",
    },
  ])("$name selects $source", { timeout: 15000 }, async ({ name, colorAt, source, at }) => {
    const input = join(directory, `${name}.mp4`);
    const output = join(directory, `${name}.png`);
    await createVideo(input, colorAt);

    if (name === "gradual-gray") {
      const scene = join(directory, "gradual-scene.png");
      await run(sceneChangeCommand(BINARIES, input, "0", scene));
      await expect(stat(scene)).rejects.toMatchObject({ code: "ENOENT" });
    }

    const seeks: string[] = [];
    const result = await extractFrame(
      {
        binaries: BINARIES,
        run: (command) => {
          const seek = command.args.indexOf("-ss");
          if (seek >= 0) seeks.push(command.args[seek + 1]);
          return run(command);
        },
        sizeOf: async (path) => (await stat(path).catch(() => undefined))?.size ?? 0,
        hasContent: hasFrameContent,
        remove: (path) => rm(path, { force: true }),
        replace: rename,
      },
      { input, output },
    );

    expect(result).toBe(source);
    expect(seeks.at(-1)).toBe(at);
    expect(await hasFrameContent(output)).toBe(source !== "uniform-fallback");
    await expect(stat(`${output}.sample.png`)).rejects.toMatchObject({ code: "ENOENT" });
  });
});
