#!/usr/bin/env node
import { readFileSync } from "node:fs";

const registry = JSON.parse(readFileSync(new URL("../yoraito-packs.json", import.meta.url), "utf8"));
if (registry.schemaVersion !== 1) throw new Error("schemaVersion must be 1");
const ids = new Set();
const desktopIds = new Set();
const commands = new Set();
for (const pack of registry.packs) {
  if (!pack.id || !/^[a-z][a-z0-9-]*$/.test(pack.id)) throw new Error(`bad id: ${pack.id}`);
  if (ids.has(pack.id)) throw new Error(`duplicate id: ${pack.id}`);
  ids.add(pack.id);
  if (!pack.name) throw new Error(`${pack.id}: missing name`);
  if (!pack.desktopId) throw new Error(`${pack.id}: missing desktopId`);
  if (desktopIds.has(pack.desktopId)) throw new Error(`duplicate desktopId: ${pack.desktopId}`);
  desktopIds.add(pack.desktopId);
  if (!pack.version) throw new Error(`${pack.id}: missing version`);
  if (!pack.minWorkVersion) throw new Error(`${pack.id}: missing minWorkVersion`);
  if (typeof pack.mcpAvailable !== "boolean") throw new Error(`${pack.id}: mcpAvailable must be true or false`);
  if (pack.mcp) {
    if (pack.mcp.transport !== "stdio") throw new Error(`${pack.id}: only stdio packs are supported here`);
    if (!pack.mcp.command) throw new Error(`${pack.id}: missing MCP command`);
    if (commands.has(pack.mcp.command)) throw new Error(`duplicate command: ${pack.mcp.command}`);
    commands.add(pack.mcp.command);
  } else if (pack.kind === "mcp") {
    throw new Error(`${pack.id}: kind is mcp but there is no MCP entry`);
  }
  if (pack.mcpAvailable && !pack.mcp) throw new Error(`${pack.id}: mcpAvailable is true but there is no MCP entry`);
  if (pack.mcp && !pack.mcpAvailable && !pack.note) {
    throw new Error(`${pack.id}: an unavailable MCP pack needs a note saying why`);
  }
}
const available = registry.packs.filter((pack) => pack.mcpAvailable).length;
console.log(`yoraito-packs: ${registry.packs.length} packs, ${available} available over MCP, ${commands.size} MCP commands`);
