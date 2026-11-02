import path from "node:path";
import { app } from "electron";
import { createClientRegistry } from "./finance-clients.mjs";

let registry = null;
function instance() {
  registry ??= createClientRegistry(path.join(app.getPath("userData"), "finance"));
  return registry;
}

export function financeClientRegistry() {
  return instance();
}

export async function financeClientList() {
  return instance().list();
}

export async function financeClientCreate(input) {
  return instance().create(input);
}

export async function financeClientSetActive(id) {
  return instance().setActive(id);
}

export async function financeClientEnv(clientId) {
  const scoped = await instance().env(clientId);
  if (clientId) return scoped;
  const env = {};
  for (const [key, value] of Object.entries(scoped)) {
    env[key] = process.env[key]?.trim() || value;
  }
  return env;
}
