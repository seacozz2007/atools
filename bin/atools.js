#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * atools CLI
 *
 * Commands:
 *  - atools sendvoice --text "... " --voice "female-shaonv" --channel telegram --target "858..."
 *  - atools sendimg   --text "prompt" --account "account" --channel telegram --target "858..."
 */

const { spawnSync } = require("node:child_process");
const path = require("node:path");
const os = require("node:os");

function exitWithError(message, code = 1) {
  console.error(`[atools] ${message}`);
  process.exit(code);
}

function expandHome(p) {
  if (!p) return p;
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

function parseArgs(argv) {
  // Minimal option parser: supports --key value, --key=value, -k value
  // Returns: { cmd, options: { [key]: value }, positionals: [] }
  const out = { cmd: null, options: {}, positionals: [] };
  if (argv.length === 0) return out;
  out.cmd = argv[0];
  const rest = argv.slice(1);
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i];
    if (t === "--") {
      out.positionals.push(...rest.slice(i + 1));
      break;
    }
    if (t.startsWith("--")) {
      const eqIdx = t.indexOf("=");
      if (eqIdx !== -1) {
        const key = t.slice(2, eqIdx);
        const val = t.slice(eqIdx + 1);
        out.options[key] = val;
        continue;
      }
      const key = t.slice(2);
      const next = rest[i + 1];
      if (next && !next.startsWith("-")) {
        out.options[key] = next;
        i++;
      } else {
        // boolean flag
        out.options[key] = true;
      }
      continue;
    }
    if (t.startsWith("-") && t.length > 1) {
      const key = t.replace(/^-+/, "");
      const next = rest[i + 1];
      if (next && !next.startsWith("-")) {
        out.options[key] = next;
        i++;
      } else {
        out.options[key] = true;
      }
      continue;
    }
    out.positionals.push(t);
  }
  return out;
}

function getDefaultWorkspace() {
  // Prefer OPENCLAW_HOME (if user sets it), otherwise ~/.openclaw
  const openclawHome = process.env.OPENCLAW_HOME || path.join(os.homedir(), ".openclaw");
  return path.join(openclawHome, "workspace");
}

function runCmd(cmd, args, { silent = false, env = {} } = {}) {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  if (!silent) {
    if (res.stdout) process.stdout.write(res.stdout);
    if (res.stderr) process.stderr.write(res.stderr);
  }
  if (res.status !== 0) {
    const stdoutTail = (res.stdout || "").split("\n").slice(-20).join("\n");
    const stderrTail = (res.stderr || "").split("\n").slice(-20).join("\n");
    exitWithError(
      `command failed: ${cmd} ${args.map((a) => JSON.stringify(a)).join(" ")}\nexit_code=${res.status}\nstdout_tail:\n${stdoutTail}\nstderr_tail:\n${stderrTail}`
    );
  }
  return res;
}

function extractLastImagePath(stdout) {
  // comfyui_run.py prints: image_path: <path>
  const lines = (stdout || "").split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(/image_path:\s*(.*)$/);
    if (m && m[1]) return m[1].trim();
  }
  // Fallback: find any /images/ path-looking token
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(/(\/[^ \t"]+\/images\/[^ \t"]+)/);
    if (m && m[1]) return m[1].trim();
  }
  return null;
}

function openclawMessageSend({ account, channel, target, media, message }) {
  // `openclaw message send` only sends if `--account` is provided in your setup.
  // So we add `--account` only when the caller passes it.
  const args = ["message", "send"];
  if (account) {
    args.push("--account", account);
  }
  args.push("--channel", channel, "--target", target, "--media", media, "-m", message);
  return runCmd("openclaw", args);
}

function commandSendVoice(opts) {
  const workspace = getDefaultWorkspace();
  const minimaxTtsPy = expandHome(
    opts["minimax-tts-script"] ||
      path.join(workspace, "skills", "minimax-tts", "scripts", "tts.py")
  );

  const text = opts.text || opts["t"] || opts["message-text"];
  if (!text) exitWithError("sendvoice: missing --text");

  const voice = opts.voice || opts.v || "female-shaonv";
  const account = opts.account;

  const channel = opts.channel || opts.channle; // allow misspelling: channle
  if (!channel) exitWithError("sendvoice: missing --channel");

  const target = opts.target;
  if (!target) exitWithError("sendvoice: missing --target");

  const message = opts.message || "照片|语音";

  const output = expandHome(
    opts.output || path.join(workspace, "audio", "audio.mp3")
  );

  // Generate audio, script prints output file path as last line.
  const genRes = runCmd(
    "python3",
    [minimaxTtsPy, text, "--voice", voice, "--format", opts.format || "mp3", "--output", output],
    { silent: true }
  );

  const stdout = genRes.stdout || "";
  const outputFromScript = stdout.trim().split("\n").slice(-1)[0];
  const finalOutput = outputFromScript && outputFromScript.includes(".") ? outputFromScript.trim() : output;

  openclawMessageSend({
    account,
    channel,
    target,
    media: finalOutput,
    message,
  });
}

function commandSendImg(opts) {
  const workspace = getDefaultWorkspace();
  const comfyuiRunPy = expandHome(
    opts["comfyui-run-script"] ||
      path.join(workspace, "skills", "generate-images", "scripts", "comfyui_run.py")
  );

  const prompt = opts.text || opts.p || opts.prompt;
  if (!prompt) exitWithError("sendimg: missing --text (prompt)");

  const account = opts.account;

  const channel = opts.channel || opts.channle;
  if (!channel) exitWithError("sendimg: missing --channel");

  const target = opts.target;
  if (!target) exitWithError("sendimg: missing --target");

  const message = opts.message || "照片|语音";

  const host = opts.host || "127.0.0.1";
  const port = opts.port || "8188";
  const timeout = opts.timeout ? String(opts.timeout) : "300";

  const res = spawnSync(
    "python3",
    [comfyuiRunPy, prompt, "--host", host, "--port", port, "--timeout", timeout],
    { encoding: "utf8" }
  );

  if (res.status !== 0) {
    const stdoutTail = (res.stdout || "").split("\n").slice(-20).join("\n");
    const stderrTail = (res.stderr || "").split("\n").slice(-20).join("\n");
    exitWithError(
      `sendimg: comfyui_run failed\nexit_code=${res.status}\nstdout_tail:\n${stdoutTail}\nstderr_tail:\n${stderrTail}`
    );
  }

  const imgPath = extractLastImagePath(res.stdout);
  if (!imgPath) exitWithError("sendimg: could not find generated image path in comfyui stdout");

  openclawMessageSend({
    account,
    channel,
    target,
    media: imgPath,
    message,
  });
}

function printHelp() {
  console.log(`Usage:
  atools sendvoice --text <text> --voice <voice> [--account <account>] --channel <channel> --target <target> [--message <msg>] [--output <mp3>]
  atools sendimg   --text <prompt> [--account <account>] --channel <channel> --target <target> [--message <msg>] [--host <host>] [--port <port>]`);
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.cmd) {
    printHelp();
    process.exit(1);
  }

  const opts = parsed.options;

  if (parsed.cmd === "sendvoice") {
    commandSendVoice(opts);
    return;
  }
  if (parsed.cmd === "sendimg") {
    commandSendImg(opts);
    return;
  }

  printHelp();
  exitWithError(`Unknown command: ${parsed.cmd}`);
}

main();

