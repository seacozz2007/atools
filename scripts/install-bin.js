const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

function safeMkdir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (_) {
    // ignore
  }
}

function fileExists(p) {
  try {
    fs.accessSync(p, fs.constants.F_OK);
    return true;
  } catch (_) {
    return false;
  }
}

function tryLinkOrCopy({ src, dest }) {
  safeMkdir(path.dirname(dest));

  // Ensure dest doesn't block (best-effort)
  try {
    if (fileExists(dest)) fs.unlinkSync(dest);
  } catch (_) {
    // ignore
  }

  // Prefer symlink for stability
  try {
    fs.symlinkSync(src, dest);
    return true;
  } catch (_) {
    // fallback: copy
  }

  try {
    fs.copyFileSync(src, dest);
    return true;
  } catch (_) {
    return false;
  }
}

function tryTargets(src) {
  const homeBin = path.join(os.homedir(), ".local", "bin", "atools");
  const usrBin = "/usr/local/bin/atools";
  const cwdBin = path.join(process.cwd(), "atools");

  const targets = [homeBin, usrBin, cwdBin];
  for (const dest of targets) {
    if (tryLinkOrCopy({ src, dest })) {
      try {
        fs.chmodSync(dest, 0o755);
      } catch (_) {
        // ignore
      }
      return dest;
    }
  }
  return null;
}

function main() {
  // tools/scripts/install-bin.js -> tools/bin/atools.js
  const src = path.resolve(__dirname, "../bin/atools.js");
  const installed = tryTargets(src);
  if (!installed) {
    // Don't fail install if we can't place a global command.
    // User can still use: `node bin/atools.js ...` or `npx atools ...`
    console.warn("[atools] postinstall: unable to install command to PATH");
  }
}

main();

