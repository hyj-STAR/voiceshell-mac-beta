const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const binDir = path.join(root, "resources", "bin");
const nodeModules = path.join(root, "node_modules");
require("dotenv").config({ path: path.join(root, ".env"), override: false });

function exists(p) {
  return fs.existsSync(p);
}

function printStatus(label, value) {
  console.log(`${label}: ${value}`);
}

console.log("VoiceShell slim preflight");
console.log("Heavy runtime downloads are disabled on automatic start/dev/build hooks.");
console.log("Run npm run voiceshell:download:minimal-win only when you are ready to fetch binaries.");
console.log("");
const nodeMajor = Number(process.versions.node.split(".")[0]);
printStatus("node", process.versions.node + (nodeMajor >= 24 ? "" : " (OpenWhispr upstream asks for >=24)"));
printStatus("node_modules", exists(nodeModules) ? "present" : "missing");
printStatus("resources/bin", exists(binDir) ? "present" : "missing");
printStatus("VOICESHELL_VOXCPM_ENABLED", process.env.VOICESHELL_VOXCPM_ENABLED || "false");
printStatus("VOICESHELL_VOXCPM_SERVER", process.env.VOICESHELL_VOXCPM_SERVER || "(not set)");
printStatus("VOICESHELL_VOXCPM_PLAY", process.env.VOICESHELL_VOXCPM_PLAY || "false");
printStatus("VOICESHELL_VOXCPM_OUTPUTS", process.env.VOICESHELL_VOXCPM_OUTPUTS || "(default output)");
printStatus("VOICESHELL_ALLOW_RUNTIME_DOWNLOADS", process.env.VOICESHELL_ALLOW_RUNTIME_DOWNLOADS || "false");
