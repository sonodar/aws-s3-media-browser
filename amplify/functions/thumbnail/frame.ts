/**
 * Skip the stream delay before examining the actual video frames. Keep the
 * first frame when it has content, or as a fallback for a uniform video.
 * Black intros still use the original scene search. Sampling also catches
 * uniform gray and white intros, including gradual changes.
 */

/** A single command to run. Arguments stay separate because no shell is involved. */
export type Command = { command: string; args: string[] };

export type CommandOutput = { stdout: string; stderr: string };

/** Where the binaries live. In Lambda they come from the FFmpeg layer. */
export type Binaries = { ffmpeg: string; ffprobe: string };

/**
 * Command execution and operations on the extracted frames.
 * `run` must reject when the command exits with a non-zero status.
 */
export type FrameTools = {
  binaries: Binaries;
  run: (command: Command) => Promise<CommandOutput>;
  sizeOf: (path: string) => Promise<number>;
  hasContent: (path: string) => Promise<boolean>;
  remove: (path: string) => Promise<void>;
  replace: (sample: string, output: string) => Promise<void>;
};

/** Which step produced the frame. Only the log can tell these apart later. */
export type FrameSource = "first-frame" | "scene-change" | "sample" | "uniform-fallback";

/**
 * Protocols FFmpeg may open. Only the file that was downloaded, nothing else.
 *
 * Some containers can reference other locations (HLS playlists, for example)
 * and FFmpeg would follow them. Uploads reach this function before anything has
 * inspected them, so no input may reach out of the sandbox.
 */
const ALLOWED_PROTOCOLS = ["-protocol_whitelist", "file"];

/**
 * Treat a frame as black when dark pixels (luma <= 32) cover 98% of the picture.
 * A lower bar would classify merely dim footage as black and force a scene
 * search that decodes the whole video.
 */
const BLACKFRAME_FILTER = "blackframe=amount=98:threshold=32";

/**
 * How much the picture must change to count as leaving the black part.
 * 0.1 is the established lower bound for "the picture switched".
 */
const SCENE_FILTER = "select='gt(scene,0.1)'";

// Sample early intros with at most 16 extra seeks. The synthetic white
// intro still runs at 7 s and its subject is picked up at the 7.5 s sample.
const SAMPLE_INTERVAL_SECONDS = 0.5;
const SAMPLE_WINDOW_SECONDS = 8;

/**
 * Start time of the video stream in seconds, or "0" when it cannot be read.
 *
 * The csv output of ffprobe contains non-numeric characters in some versions
 * ("0.000000,"), so only the number is taken. MOV files with an edit list can
 * report a negative start time, which FFmpeg refuses as an -ss argument.
 */
export function parseStartOffset(probeStdout: string): string {
  const found = /[-+]?[0-9]+(?:\.[0-9]+)?/.exec(probeStdout.trim());
  if (!found) {
    return "0";
  }
  const seconds = Number(found[0]);
  return Number.isFinite(seconds) && seconds > 0 ? found[0] : "0";
}

/**
 * Whether the checked frame is black. The blackframe filter only prints a line
 * containing "pblack" when it detects one, and the stream it prints to differs
 * between versions, so both are inspected.
 */
export function isBlackFrame({ stdout, stderr }: CommandOutput): boolean {
  return `${stdout}${stderr}`.includes("pblack");
}

export function probeCommand({ ffprobe }: Binaries, input: string): Command {
  return {
    command: ffprobe,
    args: [
      "-v",
      "error",
      ...ALLOWED_PROTOCOLS,
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=start_time",
      "-of",
      "csv=p=0",
      input,
    ],
  };
}

/**
 * Check a single frame at the given offset. Nothing is written, so the output
 * goes to the null muxer.
 */
export function blackCheckCommand({ ffmpeg }: Binaries, input: string, offset: string): Command {
  return {
    command: ffmpeg,
    args: [
      "-hide_banner",
      "-nostdin",
      ...ALLOWED_PROTOCOLS,
      "-ss",
      offset,
      "-i",
      input,
      "-frames:v",
      "1",
      "-vf",
      BLACKFRAME_FILTER,
      "-f",
      "null",
      "-",
    ],
  };
}

/**
 * Write one frame. The -ss before -i seeks before decoding, so long videos are
 * not decoded from the start.
 *
 * The recorded orientation is a display matrix which FFmpeg applies by default,
 * so a portrait video does not come out sideways. Resizing is left to Sharp,
 * which already produces the thumbnail dimensions.
 */
function extractCommand(
  { ffmpeg }: Binaries,
  input: string,
  offset: string,
  output: string,
  filters?: string,
): Command {
  return {
    command: ffmpeg,
    args: [
      "-v",
      "error",
      "-nostdin",
      ...ALLOWED_PROTOCOLS,
      "-ss",
      offset,
      "-i",
      input,
      ...(filters ? ["-vf", filters] : []),
      "-frames:v",
      "1",
      // Only one image is written, so treat the output as an overwrite instead
      // of an image sequence
      "-update",
      "1",
      "-y",
      output,
    ],
  };
}

export function firstFrameCommand(
  binaries: Binaries,
  input: string,
  offset: string,
  output: string,
): Command {
  return extractCommand(binaries, input, offset, output);
}

export function sceneChangeCommand(
  binaries: Binaries,
  input: string,
  offset: string,
  output: string,
): Command {
  return extractCommand(binaries, input, offset, output, SCENE_FILTER);
}

/** Write a single frame, or throw when none could be written. */
export async function extractFrame(
  { binaries, run, sizeOf, hasContent, remove, replace }: FrameTools,
  { input, output }: { input: string; output: string },
): Promise<FrameSource> {
  const offset = parseStartOffset((await run(probeCommand(binaries, input))).stdout);

  await run(firstFrameCommand(binaries, input, offset, output));
  if (!(await sizeOf(output))) {
    throw new Error(`FFmpeg succeeded but no frame was written: ${output}`);
  }
  if (await hasContent(output)) return "first-frame";

  // Keep the fallback intact while probing. FFmpeg can exit successfully
  // without writing a frame, so clear the sample before reusing its path.
  const sample = `${output}.sample.png`;
  try {
    if (isBlackFrame(await run(blackCheckCommand(binaries, input, offset)))) {
      await run(sceneChangeCommand(binaries, input, offset, sample));
      if ((await sizeOf(sample)) > 0 && (await hasContent(sample))) {
        await replace(sample, output);
        return "scene-change";
      }
    }

    for (
      let elapsed = SAMPLE_INTERVAL_SECONDS;
      elapsed <= SAMPLE_WINDOW_SECONDS;
      elapsed += SAMPLE_INTERVAL_SECONDS
    ) {
      await remove(sample);
      const time = (Number(offset) + elapsed).toFixed(6);
      await run(firstFrameCommand(binaries, input, time, sample));
      if (!(await sizeOf(sample))) break;
      if (await hasContent(sample)) {
        await replace(sample, output);
        return "sample";
      }
    }

    return "uniform-fallback";
  } finally {
    await remove(sample);
  }
}
