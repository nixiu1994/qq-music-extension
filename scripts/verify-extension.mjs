import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(root, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const errors = [];

function rel(file) {
  return path.relative(root, file);
}

function expectFile(filePath) {
  if (!existsSync(filePath)) errors.push("缺少文件: " + rel(filePath));
}

const permissions = Array.isArray(manifest.permissions) ? manifest.permissions.slice() : [];
const hosts = Array.isArray(manifest.host_permissions) ? manifest.host_permissions.slice() : [];
if (permissions.slice().sort().join(",") !== "commands,cookies,offscreen,storage,tabs") {
  errors.push("permissions 必须且只能是 storage、tabs、commands、cookies、offscreen");
}
const expectedHosts = [
  "https://*.qq.com/*",
  "https://*.y.qq.com/*",
  "https://long.open.weixin.qq.com/*",
  "https://open.weixin.qq.com/*",
  "https://ptlogin2.qq.com/*",
  "https://qq.com/*",
  "https://ssl.ptlogin2.qq.com/*",
  "https://u.y.qq.com/*",
  "https://xui.ptlogin2.qq.com/*",
  "https://y.qq.com/*"
].sort();
if (hosts.slice().sort().join(",") !== expectedHosts.join(",")) {
  errors.push("host_permissions 必须且只能是 y.qq.com、*.y.qq.com、qq.com、*.qq.com");
}

const referenced = new Set();
if (manifest.background && manifest.background.service_worker) {
  referenced.add(manifest.background.service_worker);
}
if (manifest.action && manifest.action.default_popup) referenced.add(manifest.action.default_popup);
for (const group of [manifest.icons, manifest.action && manifest.action.default_icon]) {
  if (!group) continue;
  Object.keys(group).forEach((size) => referenced.add(group[size]));
}
(manifest.content_scripts || []).forEach((script) => {
  (script.js || []).forEach((file) => referenced.add(file));
  (script.css || []).forEach((file) => referenced.add(file));
});

referenced.forEach((file) => expectFile(path.join(root, file)));

const popupHtml = readFileSync(path.join(root, "popup/popup.html"), "utf8");
const popupRefs = popupHtml.match(/(?:src|href)="([^"]+)"/g) || [];
popupRefs.forEach((attr) => {
  const file = attr.replace(/^(?:src|href)="/, "").replace(/"$/, "");
  if (/^(https?:|data:|#)/.test(file)) return;
  expectFile(path.join(root, "popup", file));
});
["16", "48", "128"].forEach((size) => {
  if (!manifest.icons || manifest.icons[size] !== "icons/icon" + size + ".png") {
    errors.push("manifest.icons 缺少 " + size);
  }
});

const jsFiles = ["background.js", "content.js", "selectors.js", "popup/popup.js", "offscreen.js"];
jsFiles.forEach((file) => {
  const result = spawnSync(process.execPath, ["--check", path.join(root, file)], { encoding: "utf8" });
  if (result.status !== 0) {
    errors.push(file + " 语法检查失败\n" + (result.stderr || result.stdout));
  }
});

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}

console.log("manifest 路径、权限和 JS 语法检查通过");
console.log("引用文件: " + Array.from(referenced).sort().join(", "));
